"""Family sharing of per-stream daily values (0019) as real `authenticated` sessions."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest

from tests.conftest import USER_A, USER_B

FN = "select * from public.get_shared_stream_metrics(%s, current_date - 6, current_date)"
WATCH = "restingHeartRate|health_connect|wearable|com.example.watch|1/Ex/Watch|-"
RING = "restingHeartRate|health_connect|unknown|com.example.ring|7/Ex/Ring|-"
STEPS = "steps|health_connect|wearable|com.example.watch|1/Ex/Watch|-"


def as_user(url: str, user: uuid.UUID, query: str, params: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    with psycopg.connect(url, autocommit=True) as conn, conn.transaction():
        conn.execute("set local role authenticated")
        conn.execute(
            "select set_config('request.jwt.claims', %s, true)",
            (json.dumps({"sub": str(user), "role": "authenticated"}),),
        )
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else []


@pytest.fixture
def shared(admin: psycopg.Connection[Any]) -> Iterator[uuid.UUID]:
    """A (owner) shares resting heart rate, not steps, with B; A has two RHR streams and steps."""
    rows = [(WATCH, "restingHeartRate", 60.0), (RING, "restingHeartRate", 80.0), (STEPS, "steps", 9000.0)]
    with admin.transaction():
        for key, metric, value in rows:
            admin.execute(
                "insert into public.daily_stream_metrics (user_id, series_id, stream_key, metric, basis, day,"
                " value, unit, sample_count) values (%s, %s, %s, %s::public.metric_key, %s, current_date - 1,"
                " %s, 'u', 1)",
                (USER_A, f"{key}#{metric}", key, metric, metric, value),
            )
        share = admin.execute(
            "insert into public.shares (owner_id, viewer_id, metrics)"
            " values (%s, %s, array['restingHeartRate']::public.metric_key[]) returning id",
            (USER_A, USER_B),
        ).fetchone()
    assert share is not None
    yield share[0]
    with admin.transaction():
        admin.execute("delete from public.shares where owner_id = %s", (USER_A,))
        admin.execute("delete from public.daily_stream_metrics where user_id = %s", (USER_A,))
        admin.execute("delete from public.audit_log where action = 'shared.stream_metrics.read'")


def audit_count(admin: psycopg.Connection[Any]) -> int:
    row = admin.execute(
        "select count(*) from public.audit_log where action = 'shared.stream_metrics.read'"
        " and actor_id = %s and subject_id = %s",
        (USER_B, USER_A),
    ).fetchone()
    return int(row[0]) if row else 0


def test_viewer_sees_only_granted_metrics_without_device_identity(
    pg_admin_url: str, admin: psycopg.Connection[Any], shared: uuid.UUID
) -> None:
    rows = as_user(pg_admin_url, USER_B, FN, (USER_A,))
    assert {r[0] for r in rows} == {"restingHeartRate"}  # steps not granted
    assert sorted((r[2], r[3], r[5]) for r in rows) == [(1, "unknown", 80.0), (2, "wearable", 60.0)]
    flat = json.dumps([list(map(str, r)) for r in rows])
    assert "com.example" not in flat and "Watch" not in flat  # no app or device identity
    assert audit_count(admin) == 1
    # The owner can see that it happened (NFR-12).
    seen = as_user(
        pg_admin_url,
        USER_A,
        "select action from public.audit_log where action = 'shared.stream_metrics.read'",
    )
    assert seen == [("shared.stream_metrics.read",)]


def test_no_share_or_revoked_share_reads_and_logs_nothing(
    pg_admin_url: str, admin: psycopg.Connection[Any], shared: uuid.UUID
) -> None:
    # A is not a viewer of B.
    with pytest.raises(psycopg.errors.RaiseException):
        as_user(pg_admin_url, USER_A, FN, (USER_B,))
    as_user(pg_admin_url, USER_B, "select public.revoke_share(%s)", (shared,))
    with pytest.raises(psycopg.errors.RaiseException):
        as_user(pg_admin_url, USER_B, FN, (USER_A,))
    assert audit_count(admin) == 0


def test_narrowing_applies_immediately_and_window_is_capped(
    pg_admin_url: str, admin: psycopg.Connection[Any], shared: uuid.UUID
) -> None:
    as_user(
        pg_admin_url,
        USER_A,
        "update public.shares set metrics = array['steps']::public.metric_key[] where id = %s",
        (shared,),
    )
    rows = as_user(pg_admin_url, USER_B, FN, (USER_A,))
    assert {r[0] for r in rows} == {"steps"}
    with pytest.raises(psycopg.errors.RaiseException):
        as_user(
            pg_admin_url,
            USER_B,
            "select * from public.get_shared_stream_metrics(%s, current_date - 200, current_date)",
            (USER_A,),
        )
    with (
        pytest.raises(psycopg.errors.InsufficientPrivilege),
        psycopg.connect(pg_admin_url, autocommit=True) as conn,
        conn.transaction(),
    ):
        conn.execute("set local role anon")
        conn.execute(FN, (USER_A,))
