"""Push delivery (0016) on a disposable PostgreSQL, with a fake Expo sender. No network."""

from __future__ import annotations

import secrets
from collections.abc import Callable, Iterator, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from app.processing.push_delivery import PushServiceError, check_receipts, deliver_pending
from tests.conftest import USER_A, USER_B

LOGIN = "vitaliq_notifier_test"
TOKEN_A1 = "ExponentPushToken[test-a1]"
TOKEN_A2 = "ExponentPushToken[test-a2]"


@pytest.fixture(scope="session")
def pg_notifier_url(pg_admin_url: str) -> str:
    password = secrets.token_urlsafe(24)
    with psycopg.connect(pg_admin_url, autocommit=True) as conn:
        if not conn.execute("select 1 from pg_roles where rolname = %s", (LOGIN,)).fetchone():
            conn.execute(f"create role {LOGIN} login noinherit nobypassrls")
        conn.execute(
            sql.SQL("alter role {} password {}").format(sql.Identifier(LOGIN), sql.Literal(password))
        )
        conn.execute(f"grant vitaliq_notifier to {LOGIN}")
        conn.execute(f"grant connect on database {conninfo_to_dict(pg_admin_url)['dbname']} to {LOGIN}")
    return make_conninfo(pg_admin_url, user=LOGIN, password=password)


@pytest.fixture(autouse=True)
def _wipe(pg_admin_url: str) -> Iterator[None]:
    def wipe() -> None:
        with psycopg.connect(pg_admin_url, autocommit=True) as conn:
            conn.execute("delete from public.notifications where user_id = any(%s)", ([USER_A, USER_B],))
            conn.execute("delete from public.push_tokens where user_id = any(%s)", ([USER_A, USER_B],))

    wipe()
    yield
    wipe()


@pytest.fixture
def notifier(pg_notifier_url: str) -> Iterator[psycopg.Connection[Any]]:
    with psycopg.connect(pg_notifier_url, autocommit=True, prepare_threshold=None) as conn:
        yield conn


def notify(admin: psycopg.Connection[Any], owner: Any) -> Any:
    row = admin.execute(
        "insert into public.notifications (user_id, kind, title, body) values (%s, 'health_change',"
        " 'A change in your readings', 'Open VITALIQ to see what changed.') returning id",
        (owner,),
    ).fetchone()
    assert row is not None
    return row[0]


def token(admin: psycopg.Connection[Any], owner: Any, value: str) -> None:
    admin.execute(
        "insert into public.push_tokens (user_id, token, platform) values (%s, %s, 'android')", (owner, value)
    )


def state(admin: psycopg.Connection[Any], nid: Any) -> tuple[Any, ...]:
    row = admin.execute(
        "select delivery, delivery_error, sent_at is not null from public.notifications where id = %s", (nid,)
    ).fetchone()
    assert row is not None
    return tuple(row)


class FakeSender:
    def __init__(self, tickets: dict[str, dict[str, Any]] | None = None, fail: str | None = None) -> None:
        self.tickets = tickets or {}
        self.fail = fail
        self.calls: list[list[dict[str, Any]]] = []

    def __call__(self, messages: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
        self.calls.append(list(messages))
        if self.fail:
            raise PushServiceError(self.fail)
        return [self.tickets.get(m["to"], {"status": "ok", "id": "t"}) for m in messages]


def test_sends_to_every_device_and_marks_sent(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    token(admin, USER_A, TOKEN_A1)
    token(admin, USER_A, TOKEN_A2)
    nid = notify(admin, USER_A)
    sender = FakeSender()
    summary = deliver_pending(notifier, sender)
    assert (summary.sent, summary.skipped, summary.failed) == (1, 0, 0)
    assert sorted(m["to"] for m in sender.calls[0]) == [TOKEN_A1, TOKEN_A2]
    assert sender.calls[0][0]["data"] == {"notification_id": str(nid)}
    assert state(admin, nid) == ("sent", None, True)
    # Sent once: a second pass sends nothing.
    assert deliver_pending(notifier, FakeSender()).sent == 0


def test_no_device_is_skipped_but_kept(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    nid = notify(admin, USER_B)
    assert deliver_pending(notifier, FakeSender()).skipped == 1
    assert state(admin, nid) == ("skipped", "no_device", False)


def test_unregistered_token_is_pruned(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    token(admin, USER_A, TOKEN_A1)
    nid = notify(admin, USER_A)
    dead = {TOKEN_A1: {"status": "error", "details": {"error": "DeviceNotRegistered"}}}
    summary = deliver_pending(notifier, FakeSender(dead))
    assert (summary.failed, summary.pruned_tokens) == (1, 1)
    assert state(admin, nid) == ("failed", "DeviceNotRegistered", False)
    assert admin.execute(
        "select count(*) from public.push_tokens where user_id = %s", (USER_A,)
    ).fetchone() == (0,)


def test_service_outage_is_retried(admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]) -> None:
    token(admin, USER_A, TOKEN_A1)
    nid = notify(admin, USER_A)
    assert deliver_pending(notifier, FakeSender(fail="unreachable")).failed == 1
    assert state(admin, nid) == ("failed", "unreachable", False)
    assert deliver_pending(notifier, FakeSender()).sent == 1
    assert state(admin, nid) == ("sent", None, True)


def test_notifier_cannot_read_health_data_or_rewrite_text(notifier: psycopg.Connection[Any]) -> None:
    for statement in (
        "select * from public.readings",
        "select * from public.findings",
        "select * from public.daily_stream_metrics",
        "select * from public.shares",
        "select email from public.profiles",
        "update public.notifications set body = 'x'",
        "update public.notifications set read_at = now()",
        "insert into public.push_tokens (user_id, token, platform) values (gen_random_uuid(), 'x', 'ios')",
    ):
        with notifier.transaction(force_rollback=True):
            notifier.execute("set local role vitaliq_notifier")
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                notifier.execute(statement)


# ------------------------------------------------------------------ receipts (0023)


class FakeReceipts:
    """Fake Expo getReceipts: answers from a fixed map; ids not in the map have no receipt."""

    def __init__(self, receipts: dict[str, dict[str, Any]] | None = None, fail: str | None = None) -> None:
        self.receipts = receipts or {}
        self.fail = fail
        self.calls: list[list[str]] = []

    def __call__(self, ids: Sequence[str]) -> dict[str, dict[str, Any]]:
        self.calls.append(list(ids))
        if self.fail:
            raise PushServiceError(self.fail)
        return {i: self.receipts[i] for i in ids if i in self.receipts}


def later(minutes: float) -> Callable[[], datetime]:
    at = datetime.now(UTC) + timedelta(minutes=minutes)
    return lambda: at


def receipt_state(admin: psycopg.Connection[Any], nid: Any) -> tuple[Any, ...]:
    row = admin.execute(
        "select receipts_checked_at is not null, receipt_error from public.notifications where id = %s",
        (nid,),
    ).fetchone()
    assert row is not None
    return tuple(row)


def _send_two(admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]) -> Any:
    token(admin, USER_A, TOKEN_A1)
    token(admin, USER_A, TOKEN_A2)
    nid = notify(admin, USER_A)
    tickets = {TOKEN_A1: {"status": "ok", "id": "ticket-a1"}, TOKEN_A2: {"status": "ok", "id": "ticket-a2"}}
    assert deliver_pending(notifier, FakeSender(tickets)).sent == 1
    return nid


def test_accepted_ticket_ids_are_stored_with_their_token(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    nid = _send_two(admin, notifier)
    row = admin.execute(
        "select n.push_tickets, array_agg(t.token order by t.token) from public.notifications n"
        " join public.push_tokens t on t.user_id = n.user_id where n.id = %s group by n.push_tickets",
        (nid,),
    ).fetchone()
    assert row is not None
    assert sorted(t["id"] for t in row[0]) == ["ticket-a1", "ticket-a2"]
    assert all(t["token_id"] for t in row[0])


def test_receipts_wait_fifteen_minutes(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    nid = _send_two(admin, notifier)
    fetch = FakeReceipts()
    assert check_receipts(notifier, fetch, now=later(5)).checked == 0
    assert fetch.calls == []
    assert receipt_state(admin, nid) == (False, None)


def test_ok_receipts_close_the_notification_without_error(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    nid = _send_two(admin, notifier)
    fetch = FakeReceipts({"ticket-a1": {"status": "ok"}, "ticket-a2": {"status": "ok"}})
    summary = check_receipts(notifier, fetch, now=later(16))
    assert (summary.checked, summary.errors) == (1, 0)
    assert sorted(fetch.calls[0]) == ["ticket-a1", "ticket-a2"]
    assert receipt_state(admin, nid) == (True, None)
    # Checked once only.
    assert check_receipts(notifier, FakeReceipts(), now=later(30)).checked == 0


def test_unregistered_receipt_prunes_only_that_token(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    nid = _send_two(admin, notifier)
    fetch = FakeReceipts(
        {
            "ticket-a1": {"status": "error", "details": {"error": "DeviceNotRegistered"}},
            "ticket-a2": {"status": "ok"},
        }
    )
    summary = check_receipts(notifier, fetch, now=later(16))
    assert (summary.errors, summary.pruned_tokens) == (1, 1)
    assert receipt_state(admin, nid) == (True, "DeviceNotRegistered")
    left = admin.execute("select token from public.push_tokens where user_id = %s", (USER_A,)).fetchall()
    assert left == [(TOKEN_A2,)]


def test_missing_receipt_is_recorded(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    nid = _send_two(admin, notifier)
    check_receipts(notifier, FakeReceipts({"ticket-a2": {"status": "ok"}}), now=later(16))
    assert receipt_state(admin, nid) == (True, "receipt_missing")


def test_receipt_service_outage_is_retried(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    nid = _send_two(admin, notifier)
    assert check_receipts(notifier, FakeReceipts(fail="unreachable"), now=later(16)).checked == 0
    assert receipt_state(admin, nid) == (False, None)
    ok = FakeReceipts({"ticket-a1": {"status": "ok"}, "ticket-a2": {"status": "ok"}})
    assert check_receipts(notifier, ok, now=later(20)).checked == 1


def test_receipts_older_than_a_day_are_closed_without_a_request(
    admin: psycopg.Connection[Any], notifier: psycopg.Connection[Any]
) -> None:
    nid = _send_two(admin, notifier)
    fetch = FakeReceipts()
    assert check_receipts(notifier, fetch, now=later(25 * 60)).expired == 1
    assert fetch.calls == []
    assert receipt_state(admin, nid) == (True, "receipt_expired")


def test_notifier_cannot_touch_ticket_columns_of_health_tables(notifier: psycopg.Connection[Any]) -> None:
    with notifier.transaction(force_rollback=True):
        notifier.execute("set local role vitaliq_notifier")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            notifier.execute("update public.findings set ended_on = current_date")
