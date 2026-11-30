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
never logged. Delivery receipts (the service's second, asynchronous check) are not polled yet.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any
from uuid import UUID

import psycopg

logger = logging.getLogger("vitaliq.push")

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
MAX_MESSAGES_PER_REQUEST = 100
RETRY_HOURS = 24
_SCOPE = "set local role vitaliq_notifier"

#: Sends a list of Expo messages and returns one ticket per message, in order.
Sender = Callable[[Sequence[dict[str, Any]]], list[dict[str, Any]]]


class PushServiceError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def expo_sender(access_token: str | None = None, timeout: float = 15.0) -> Sender:
    """A sender for the real Expo push service. ``access_token`` is only needed when the Expo
    project enforces push security; it is sent as a header and never logged."""

    def send(messages: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        request = urllib.request.Request(
            EXPO_PUSH_URL, data=json.dumps(list(messages)).encode("utf-8"), headers=headers, method="POST"
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310
                payload = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise PushServiceError(f"http_{exc.code}") from None
        except (urllib.error.URLError, TimeoutError, ValueError):
            raise PushServiceError("unreachable") from None
        tickets = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(tickets, list) or len(tickets) != len(messages):
            raise PushServiceError("bad_response")
        return [t if isinstance(t, dict) else {"status": "error"} for t in tickets]

    return send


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
    outcomes: list[tuple[str, str | None, UUID]] = []
    for notification_id, user_id, title, body in pending:
        devices = [d for d in tokens.get(user_id, []) if d[0] not in dead]
        if not devices:
            outcomes.append(("skipped", "no_device", notification_id))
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
            outcomes.append(("failed", exc.code, notification_id))
            failed += 1
            continue
        ok = False
        error_code: str | None = None
        for (token_id, _), ticket in zip(devices, tickets, strict=True):
            if ticket.get("status") == "ok":
                ok = True
                continue
            details = ticket.get("details")
            error_code = str(details.get("error")) if isinstance(details, dict) else "error"
            if error_code == "DeviceNotRegistered":
                dead.add(token_id)
        if ok:
            outcomes.append(("sent", None, notification_id))
            sent += 1
        else:
            outcomes.append(("failed", error_code or "error", notification_id))
            failed += 1

    with conn.transaction():
        conn.execute(_SCOPE)
        with conn.cursor() as cur:
            cur.executemany(
                """
                update public.notifications
                   set delivery = %s, delivery_error = %s,
                       sent_at = case when %s::text = 'sent' then now() else sent_at end
                 where id = %s
                """,
                [(status, err, status, nid) for status, err, nid in outcomes],
            )
        if dead:
            conn.execute("delete from public.push_tokens where id = any(%s)", (sorted(dead),))
    return DeliverySummary(sent, skipped, failed, len(dead))
