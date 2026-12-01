"""Stream-aware 90-day retention (0015) on a disposable PostgreSQL. Test fixtures only."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg
import pytest

from tests.conftest import USER_A

OLD = (datetime.now(UTC) - timedelta(days=100)).replace(minute=0, second=0, microsecond=0)
RECENT = (datetime.now(UTC) - timedelta(days=10)).replace(minute=0, second=0, microsecond=0)
WATCH = "steps|health_connect|wearable|com.example.watch|1/Ex/W|-"
RING = "steps|health_connect|wearable|com.example.ring|7/Ex/R|-"


@pytest.fixture(autouse=True)
def _partitions(admin: psycopg.Connection[Any]) -> Iterator[None]:
    with admin.transaction():
        admin.execute("set local role postgres")
        for at in (OLD, RECENT):
            admin.execute("select public.ensure_readings_partition(%s)", (at.date().replace(day=1),))
    yield


def insert(
    admin: psycopg.Connection[Any],
    metric: str,
    stream: str | None,
    at: datetime,
    value: float | None,
    *,
    quality: str = "unassessed",
    detail: str | None = None,
) -> None:
    admin.execute(
        "insert into public.readings (user_id, metric, value, unit, measured_at, started_at, source,"
        " provenance, quality, stream_key, origin, device_type, zone_offset_seconds, detail, fingerprint)"
        " values (%s, %s::public.metric_key, %s, 'u', %s, %s, 'health_connect', 'wearable', %s, %s,"
        " 'com.example', 1, 28800, %s::jsonb, case when %s::text is null then null"
        " else extensions.gen_random_bytes(32) end)",
        (USER_A, metric, value, at, at, quality, stream, detail, stream),
    )


def rows(admin: psycopg.Connection[Any], where: str = "true") -> list[tuple[Any, ...]]:
    return admin.execute(
        "select metric::text, stream_key, value, quality, detail from public.readings"  # noqa: S608
        f" where user_id = %s and ({where}) order by metric, stream_key, measured_at",
        (USER_A,),
    ).fetchall()


def downsample(admin: psycopg.Connection[Any]) -> int:
    with admin.transaction():
        admin.execute("set local role postgres")
        row = admin.execute("select public.downsample_old_readings()").fetchone()
    assert row is not None
    return int(row[0])


def test_streams_stay_separate_and_steps_are_summed(admin: psycopg.Connection[Any]) -> None:
    for m in (5, 20, 40):
        insert(admin, "steps", WATCH, OLD + timedelta(minutes=m), 100)
        insert(admin, "steps", RING, OLD + timedelta(minutes=m), 7)
    assert downsample(admin) == 2
    out = rows(admin, "metric = 'steps'")
    assert [(r[1], r[2]) for r in out] == sorted([(RING, 21.0), (WATCH, 300.0)])
    for r in out:
        assert r[4]["downsampled"] is True and r[4]["aggregate"] == "sum" and r[4]["sample_count"] == 3


def test_means_keep_missing_values_missing(admin: psycopg.Connection[Any]) -> None:
    stream = "hrvRmssd|health_connect|wearable|com.example.watch|1/Ex/W|-"
    insert(admin, "hrvRmssd", stream, OLD + timedelta(minutes=1), 40)
    insert(admin, "hrvRmssd", stream, OLD + timedelta(minutes=2), 50)
    insert(admin, "hrvRmssd", stream, OLD + timedelta(minutes=3), None)
    assert downsample(admin) == 1
    [(metric, _, value, _, detail)] = rows(admin)
    assert metric == "hrvRmssd" and value == 45.0
    assert detail["aggregate"] == "mean" and detail["sample_count"] == 3 and detail["value_count"] == 2


def test_untouched_cases(admin: psycopg.Connection[Any]) -> None:
    sleep = "sleepSession|health_connect|wearable|com.example.watch|1/Ex/W|-"
    hr = "heartRate|health_connect|wearable|com.example.watch|1/Ex/W|-"
    for m in (1, 2):
        insert(admin, "sleepSession", sleep, OLD + timedelta(minutes=m), 400)  # not intraday
        insert(admin, "heartRate", hr, OLD + timedelta(minutes=m), None)  # series record
        insert(admin, "steps", WATCH, RECENT + timedelta(minutes=m), 10)  # younger than 90 days
        insert(admin, "steps", None, OLD + timedelta(minutes=m), 10)  # legacy: no stream identity
    insert(admin, "steps", WATCH, OLD + timedelta(hours=3), 10)  # single reading in its hour
    insert(admin, "steps", WATCH, OLD + timedelta(minutes=1), 10, quality="ok")  # other quality...
    insert(admin, "steps", WATCH, OLD + timedelta(minutes=2), 10, quality="off_wrist")  # ...never merged
    before = rows(admin)
    assert downsample(admin) == 0
    assert rows(admin) == before


def test_rerun_is_idempotent(admin: psycopg.Connection[Any]) -> None:
    for m in (1, 2, 3):
        insert(admin, "steps", WATCH, OLD + timedelta(minutes=m), 5)
    assert downsample(admin) == 1
    after = rows(admin)
    assert downsample(admin) == 0
    assert rows(admin) == after


def test_clients_cannot_call_it(admin: psycopg.Connection[Any]) -> None:
    for role in ("anon", "authenticated", "vitaliq_ingest", "vitaliq_worker"):
        allowed = admin.execute(
            "select has_function_privilege(%s, 'public.downsample_old_readings()', 'EXECUTE')", (role,)
        ).fetchone()
        assert allowed == (False,), role
