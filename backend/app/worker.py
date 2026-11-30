"""Nightly worker: ``python -m app.worker [--once]``.

Every tick it lists users, and runs the deterministic engine for each user whose local time has
passed 03:00 and whose previous local day has not been processed yet. A failure for one user is
recorded and does not stop the others (NFR-3). With ``--once`` it makes one pass and exits, which
suits an external scheduler (cron, a platform job); without it, it ticks every
``--interval`` seconds.

Connects with ``VITALIQ_WORKER_DATABASE_URL`` (a login granted ``vitaliq_worker``, migration
0014, and ``vitaliq_notifier``, migration 0016). After each pass, pending notifications are
sent through the Expo push service. The connection string is never logged.
"""

from __future__ import annotations

import argparse
import logging
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg

from app.core.config import Settings
from app.processing.push_delivery import deliver_pending, expo_sender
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
    # Vendor pulls run only when a vendor key is configured; tokens are decrypted only here.
    vendors = None
    if settings.vendor_token_key is not None:
        pool = Database(conninfo, max_size=2, timeout_seconds=settings.database_connect_timeout_seconds)
        pool.open()
        vendors = VendorService(pool, settings, urllib_transport())
    while True:
        try:
            with psycopg.connect(
                conninfo, autocommit=True, prepare_threshold=None, application_name="vitaliq-worker"
            ) as conn:
                summaries = run_pass(conn)
                if vendors is not None:
                    pulled, pull_failed = pull_vendors(conn, vendors)
                    logger.info("vendor pulls: %d done, %d failed", pulled, pull_failed)
                delivery = deliver_pending(conn, sender)
            logger.info(
                "pass complete: %d users processed, %d new findings; push sent %d, skipped %d, failed %d",
                len(summaries),
                sum(s.new_findings for s in summaries),
                delivery.sent,
                delivery.skipped,
                delivery.failed,
            )
        except psycopg.Error as exc:
            logger.warning("pass failed (sqlstate=%s)", exc.sqlstate)
        if args.once:
            return 0
        time.sleep(args.interval)


if __name__ == "__main__":
    raise SystemExit(main())
