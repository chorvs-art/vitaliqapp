"""Nightly worker: ``python -m app.worker [--once]``.

Every tick it lists users, and runs the deterministic engine for each user whose local time has
passed 03:00 and whose previous local day has not been processed yet. A failure for one user is
recorded and does not stop the others (NFR-3). With ``--once`` it makes one pass and exits, which
suits an external scheduler (cron, a platform job); without it, it ticks every
``--interval`` seconds.

Connects with ``VITALIQ_WORKER_DATABASE_URL`` (a login granted ``vitaliq_worker``, migration
0014, and ``vitaliq_notifier``, migration 0016). After each pass, pending notifications are
sent through the Expo push service, and receipts of earlier sends are checked once they are
15 minutes old (0023). The connection string is never logged.
"""

from __future__ import annotations

import argparse
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg

from app.core.config import Settings
from app.processing.push_delivery import (
    DeliverySummary,
    ReceiptFetcher,
    ReceiptSummary,
    Sender,
    check_receipts,
    deliver_pending,
    expo_receipt_fetcher,
    expo_sender,
)
from app.processing.schedule import is_due, run_day, user_zone
from app.repositories.postgres import Database
from app.repositories.processing import RunSummary, list_schedule, process_user
from app.repositories.readings import StorageError
from app.services.vendors import VendorFlowError, VendorService
from app.vendors.base import VendorError, urllib_transport
from app.vendors.crypto import TokenCryptoError

logger = logging.getLogger("vitaliq.worker")


def run_pass(
    conn: psycopg.Connection[Any], now: Callable[[], datetime] = lambda: datetime.now(UTC)
) -> list[RunSummary]:
    done: list[RunSummary] = []
    for user in list_schedule(conn):
        tz = user_zone(user.timezone)
        at = now()
        if not is_due(at, tz, user.last_run_day):
            continue
        try:
            done.append(process_user(conn, user.user_id, tz, run_day(at, tz), at))
        except psycopg.Error:
            continue  # recorded as failed; the next tick retries
    return done


#: A connected vendor account is pulled at most this often (System Map: nightly, plus on demand).
VENDOR_PULL_EVERY = timedelta(hours=12)


def pull_vendors(
    conn: psycopg.Connection[Any],
    service: VendorService,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> tuple[int, int]:
    """Pull every connected vendor account that is due. One account failing (expired consent,
    vendor outage, revoked token) is recorded on its row and does not stop the others (NFR-3,
    NFR-18). Returns (pulled, failed)."""
    with conn.transaction():
        conn.execute("set local role vitaliq_worker")
        rows = conn.execute(
            "select t.user_id, t.provider, t.last_pull_at, p.timezone"
            " from public.vendor_tokens t join public.profiles p on p.id = t.user_id"
            " where t.link_state = 'linked'"
        ).fetchall()
    pulled = failed = 0
    for user_id, provider, last_pull, tz in rows:
        if last_pull is not None and now() - last_pull < VENDOR_PULL_EVERY:
            continue
        try:
            service.pull(user_id, provider, user_zone(tz))
            pulled += 1
        except (VendorError, VendorFlowError, StorageError, TokenCryptoError, psycopg.Error):
            failed += 1
    return pulled, failed


#: Session advisory lock held for a whole pass, so two worker instances (or an overrunning pass
#: and the next tick) never run at once. Without it two passes could both pick up the same pending
#: notification and push it twice. Needs a session-mode connection (direct or session pooler):
#: a transaction-mode pooler does not keep a session lock.
PASS_LOCK_KEY = 0x5649_5441_4C49_5131  # "VITALIQ1"


def try_pass_lock(conn: psycopg.Connection[Any]) -> bool:
    row = conn.execute("select pg_try_advisory_lock(%s)", (PASS_LOCK_KEY,)).fetchone()
    return bool(row and row[0])


def release_pass_lock(conn: psycopg.Connection[Any]) -> None:
    conn.execute("select pg_advisory_unlock(%s)", (PASS_LOCK_KEY,))


@dataclass(frozen=True)
class PassReport:
    users: int
    new_findings: int
    delivery: DeliverySummary
    receipts: ReceiptSummary
    vendor_pulls: tuple[int, int] | None


def one_pass(
    conn: psycopg.Connection[Any],
    sender: Sender,
    receipts: ReceiptFetcher,
    vendors: VendorService | None,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> PassReport | None:
    """Processing, vendor pulls, push delivery and receipts, under the pass lock. None when another
    worker holds the lock (this pass is skipped; nothing is touched)."""
    if not try_pass_lock(conn):
        return None
    try:
        summaries = run_pass(conn, now=now)
        pulls = pull_vendors(conn, vendors, now=now) if vendors is not None else None
        delivery = deliver_pending(conn, sender)
        checked = check_receipts(conn, receipts, now=now)
    finally:
        release_pass_lock(conn)
    return PassReport(len(summaries), sum(s.new_findings for s in summaries), delivery, checked, pulls)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="VITALIQ nightly processing worker")
    parser.add_argument("--once", action="store_true", help="make one pass and exit")
    parser.add_argument("--interval", type=int, default=300, help="seconds between passes")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

    settings = Settings()
    if settings.worker_database_url is None or not settings.worker_database_url.get_secret_value():
        logger.error("VITALIQ_WORKER_DATABASE_URL is not set")
        return 2
    conninfo = settings.worker_database_url.get_secret_value()
    token = settings.expo_push_access_token
    sender = expo_sender(token.get_secret_value() if token else None)
    receipts = expo_receipt_fetcher(token.get_secret_value() if token else None)
    # Vendor pulls run only when a vendor key is configured; tokens are decrypted only here.
    vendors = None
    if settings.vendor_token_key is not None:
        pool = Database(
            conninfo,
            max_size=2,
            timeout_seconds=settings.database_connect_timeout_seconds,
            application_name="vitaliq-worker-vendor",
        )
        pool.open()
        vendors = VendorService(pool, settings, urllib_transport())
    while True:
        try:
            with psycopg.connect(
                conninfo, autocommit=True, prepare_threshold=None, application_name="vitaliq-worker"
            ) as conn:
                report = one_pass(conn, sender, receipts, vendors)
            if report is None:
                logger.info("pass skipped: another worker holds the pass lock")
            else:
                if report.vendor_pulls is not None:
                    logger.info("vendor pulls: %d done, %d failed", *report.vendor_pulls)
                logger.info(
                    "pass complete: %d users processed, %d new findings; push sent %d, skipped %d, failed %d",
                    report.users,
                    report.new_findings,
                    report.delivery.sent,
                    report.delivery.skipped,
                    report.delivery.failed,
                )
                logger.info(
                    "push receipts: %d checked, %d with errors, %d expired, %d tokens pruned",
                    report.receipts.checked,
                    report.receipts.errors,
                    report.receipts.expired,
                    report.receipts.pruned_tokens,
                )
        except psycopg.Error as exc:
            logger.warning("pass failed (sqlstate=%s)", exc.sqlstate)
        if args.once:
            return 0
        time.sleep(args.interval)


if __name__ == "__main__":
    raise SystemExit(main())
