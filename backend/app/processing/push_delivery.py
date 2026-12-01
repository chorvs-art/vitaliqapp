"""Delivery of pending notifications through the Expo push service (FR-14).

Runs as ``vitaliq_notifier`` (migration 0016). For each pending notification it sends one
message per registered device, then records the outcome on the notification:

* ``sent``    - the push service accepted at least one message (``sent_at`` set);
* ``skipped`` - the person has no registered device (``delivery_error = 'no_device'``); the
  notification is still in their in-app list;
* ``failed``  - every message was refused, or the service could not be reached; the error code
  is kept and the row is retried on the next pass while it is younger than ``RETRY_HOURS``.

A token the service reports as ``DeviceNotRegistered`` is deleted. Health-change notifications
are never filtered by preference or plan here (FR-14, NFR-29). Tokens, titles and bodies are
never logged.

Receipts (``check_receipts``, migration 0023). An "ok" ticket only means Expo accepted the
message. Each accepted ticket id is stored with the token it went to; ``RECEIPT_DELAY`` later
(Expo recommends 15 minutes) the receipts are fetched from ``getReceipts`` in batches of at most
``MAX_RECEIPTS_PER_REQUEST``. The first receipt error is recorded on the notification, a ticket
with no receipt is recorded as ``receipt_missing``, and a token whose receipt says
``DeviceNotRegistered`` is deleted. Expo keeps receipts for 24 hours, so an older unchecked
notification is closed as ``receipt_expired`` without a request.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

logger = logging.getLogger("vitaliq.push")

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts"
MAX_MESSAGES_PER_REQUEST = 100
MAX_RECEIPTS_PER_REQUEST = 1000
RECEIPT_DELAY = timedelta(minutes=15)
RECEIPT_RETENTION = timedelta(hours=24)
RETRY_HOURS = 24
_SCOPE = "set local role vitaliq_notifier"

#: Sends a list of Expo messages and returns one ticket per message, in order.
Sender = Callable[[Sequence[dict[str, Any]]], list[dict[str, Any]]]


#: Fetches receipts for ticket ids; returns ``{ticket_id: receipt}``. A missing id has no receipt.
ReceiptFetcher = Callable[[Sequence[str]], dict[str, dict[str, Any]]]


class PushServiceError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _post_json(url: str, body: Any, access_token: str | None, timeout: float) -> Any:
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if access_token:
        headers["Authorization"] = f"Bearer {access_token}"
    data = json.dumps(body).encode("utf-8")
    # Only the two fixed https Expo endpoints above are ever passed as url.
    request = urllib.request.Request(url, data=data, headers=headers, method="POST")  # noqa: S310
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise PushServiceError(f"http_{exc.code}") from None
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise PushServiceError("unreachable") from None


def expo_sender(access_token: str | None = None, timeout: float = 15.0) -> Sender:
    """A sender for the real Expo push service. ``access_token`` is only needed when the Expo
    project enforces push security; it is sent as a header and never logged."""

    def send(messages: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
        payload = _post_json(EXPO_PUSH_URL, list(messages), access_token, timeout)
        tickets = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(tickets, list) or len(tickets) != len(messages):
            raise PushServiceError("bad_response")
        return [t if isinstance(t, dict) else {"status": "error"} for t in tickets]

    return send


def expo_receipt_fetcher(access_token: str | None = None, timeout: float = 15.0) -> ReceiptFetcher:
    """Receipts from the real Expo push service: ``POST getReceipts`` with ``{"ids": [...]}``,
    answered with ``{"data": {ticket_id: {"status": "ok" | "error", "details": {...}}}}``."""

    def fetch(ids: Sequence[str]) -> dict[str, dict[str, Any]]:
        payload = _post_json(EXPO_RECEIPTS_URL, {"ids": list(ids)}, access_token, timeout)
        data = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(data, dict):
            raise PushServiceError("bad_response")
        return {str(k): v for k, v in data.items() if isinstance(v, dict)}

    return fetch


@dataclass(frozen=True)
class DeliverySummary:
    sent: int
    skipped: int
    failed: int
    pruned_tokens: int


def deliver_pending(conn: psycopg.Connection[Any], sender: Sender, limit: int = 500) -> DeliverySummary:
    with conn.transaction():
        conn.execute(_SCOPE)
        pending = conn.execute(
            """
            select id, user_id, title, body from public.notifications
            where (delivery = 'pending'
                   or (delivery = 'failed' and created_at > now() - make_interval(hours => %s)))
              and sent_at is null
            order by created_at
            limit %s
            """,
            (RETRY_HOURS, limit),
        ).fetchall()
        users = sorted({row[1] for row in pending})
        tokens: dict[UUID, list[tuple[UUID, str]]] = {}
        if users:
            for token_id, user_id, token in conn.execute(
                "select id, user_id, token from public.push_tokens where user_id = any(%s) order by id",
                (users,),
            ).fetchall():
                tokens.setdefault(user_id, []).append((token_id, token))

    sent = skipped = failed = 0
    dead: set[UUID] = set()
    outcomes: list[tuple[str, str | None, UUID, list[dict[str, str]]]] = []
    for notification_id, user_id, title, body in pending:
        devices = [d for d in tokens.get(user_id, []) if d[0] not in dead]
        if not devices:
            outcomes.append(("skipped", "no_device", notification_id, []))
            skipped += 1
            continue
        messages = [
            {
                "to": token,
                "title": title,
                "body": body,
                "sound": "default",
                "channelId": "health-changes",  # src/notify/notify.ts CHANNEL_ID
                "data": {"notification_id": str(notification_id)},
            }
            for _, token in devices
        ]
        try:
            tickets: list[dict[str, Any]] = []
            for i in range(0, len(messages), MAX_MESSAGES_PER_REQUEST):
                tickets.extend(sender(messages[i : i + MAX_MESSAGES_PER_REQUEST]))
        except PushServiceError as exc:
            logger.warning("push service error (%s)", exc.code)
            outcomes.append(("failed", exc.code, notification_id, []))
            failed += 1
            continue
        ok = False
        error_code: str | None = None
        accepted: list[dict[str, str]] = []
        for (token_id, _), ticket in zip(devices, tickets, strict=True):
            if ticket.get("status") == "ok":
                ok = True
                if isinstance(ticket.get("id"), str):
                    accepted.append({"id": ticket["id"], "token_id": str(token_id)})
                continue
            details = ticket.get("details")
            error_code = str(details.get("error")) if isinstance(details, dict) else "error"
            if error_code == "DeviceNotRegistered":
                dead.add(token_id)
        if ok:
            outcomes.append(("sent", None, notification_id, accepted))
            sent += 1
        else:
            outcomes.append(("failed", error_code or "error", notification_id, []))
            failed += 1

    with conn.transaction():
        conn.execute(_SCOPE)
        with conn.cursor() as cur:
            cur.executemany(
                """
                update public.notifications
                   set delivery = %s, delivery_error = %s,
                       sent_at = case when %s::text = 'sent' then now() else sent_at end,
                       push_tickets = %s
                 where id = %s
                """,
                [(status, err, status, Jsonb(tickets), nid) for status, err, nid, tickets in outcomes],
            )
        if dead:
            conn.execute("delete from public.push_tokens where id = any(%s)", (sorted(dead),))
    return DeliverySummary(sent, skipped, failed, len(dead))


@dataclass(frozen=True)
class ReceiptSummary:
    checked: int
    errors: int
    expired: int
    pruned_tokens: int


def _receipt_error(receipt: dict[str, Any] | None) -> str | None:
    if receipt is None:
        return "receipt_missing"
    if receipt.get("status") == "ok":
        return None
    details = receipt.get("details")
    if isinstance(details, dict) and details.get("error"):
        return str(details["error"])
    return "error"


def check_receipts(
    conn: psycopg.Connection[Any],
    fetch: ReceiptFetcher,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
    limit: int = 500,
) -> ReceiptSummary:
    """Check the receipts of sent notifications once they are ``RECEIPT_DELAY`` old."""
    at = now()
    with conn.transaction():
        conn.execute(_SCOPE)
        rows = conn.execute(
            """
            select id, sent_at, push_tickets from public.notifications
            where delivery = 'sent' and receipts_checked_at is null and sent_at <= %s
            order by sent_at
            limit %s
            """,
            (at - RECEIPT_DELAY, limit),
        ).fetchall()

    expired = [nid for nid, sent_at, _ in rows if sent_at <= at - RECEIPT_RETENTION]
    live = [(nid, tickets) for nid, sent_at, tickets in rows if sent_at > at - RECEIPT_RETENTION]
    ids = [t["id"] for _, tickets in live for t in tickets if isinstance(t, dict) and "id" in t]

    receipts: dict[str, dict[str, Any]] = {}
    try:
        for i in range(0, len(ids), MAX_RECEIPTS_PER_REQUEST):
            receipts.update(fetch(ids[i : i + MAX_RECEIPTS_PER_REQUEST]))
    except PushServiceError as exc:
        # Nothing live is marked checked; the next pass retries while Expo still keeps the receipts.
        logger.warning("push receipt service error (%s)", exc.code)
        live = []

    results: list[tuple[str | None, UUID]] = [("receipt_expired", nid) for nid in expired]
    dead: set[str] = set()
    errors = 0
    for nid, tickets in live:
        first_error: str | None = None
        for t in tickets:
            code = _receipt_error(receipts.get(str(t.get("id", ""))))
            if code == "DeviceNotRegistered" and t.get("token_id"):
                dead.add(str(t["token_id"]))
            first_error = first_error or code
        errors += first_error is not None
        results.append((first_error, nid))

    with conn.transaction():
        conn.execute(_SCOPE)
        with conn.cursor() as cur:
            cur.executemany(
                "update public.notifications set receipts_checked_at = now(), receipt_error = %s"
                " where id = %s",
                results,
            )
        if dead:
            conn.execute("delete from public.push_tokens where id = any(%s::uuid[])", (sorted(dead),))
    return ReceiptSummary(len(live), errors, len(expired), len(dead))
