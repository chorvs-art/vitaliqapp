"""NFR-3 timing evidence: one nightly pass over a synthetic cohort, on a disposable PostgreSQL.

Opt-in: runs only when ``VITALIQ_PERF_USERS`` is set (for example 200). Every user and reading is a
TEST-ONLY synthetic fixture created here and deleted afterwards; nothing touches a hosted database.

Each user gets READ_DAYS days of readings shaped like a real Health Connect account: resting heart
rate, respiratory rate, skin temperature and sleep once a day, HRV five times a day and steps in
96 fifteen-minute records a day (the phone counter writes about once a minute; Health Connect
batches). The pass is timed end to end and the per-user cost is reported, so the 2-hour window
(NFR-3) can be checked against the expected cohort size. Run with ``-s`` to see the numbers.
"""

from __future__ import annotations

import os
import time
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import psycopg
import pytest

from app.repositories.processing import READ_DAYS
from app.worker import run_pass
from tests.postgres.test_worker import pg_worker_url, worker  # noqa: F401 - fixtures

USERS = int(os.environ.get("VITALIQ_PERF_USERS", "0"))
RUN = date(2026, 11, 20)
#: 03:05 on the 21st in Manila: every user is due for the 20th.
AT = datetime(2026, 11, 20, 19, 5, tzinfo=UTC)
WINDOW_SECONDS = 2 * 60 * 60

pytestmark = pytest.mark.skipif(USERS <= 0, reason="set VITALIQ_PERF_USERS to run the NFR-3 benchmark")

#: metric, unit, readings per day, base value, day-to-day swing
SHAPE: tuple[tuple[str, str, int, float, float], ...] = (
    ("restingHeartRate", "bpm", 1, 60.0, 3.0),
    ("hrvRmssd", "ms RMSSD", 5, 50.0, 8.0),
    ("respiratoryRate", "breaths/min", 1, 14.5, 0.8),
    ("skinTemperature", "°C change from device baseline", 1, 0.0, 0.3),
    ("sleepSession", "min", 1, 420.0, 40.0),
    ("steps", "steps", 96, 80.0, 60.0),
)


@pytest.fixture
def cohort(admin: psycopg.Connection[Any]) -> Iterator[list[uuid.UUID]]:
    users = [uuid.uuid4() for _ in range(USERS)]
    start = RUN - timedelta(days=READ_DAYS)
    month = date(start.year, start.month, 1)
    while month <= RUN:
        admin.execute("select public.ensure_readings_partition(%s)", (month,))
        month = date(month.year + (month.month == 12), month.month % 12 + 1, 1)
    with admin.cursor() as cur:
        cur.executemany(
            "insert into auth.users (id, email) values (%s, %s)",
            [(u, f"perf-{u}@test.invalid") for u in users],
        )
        cur.executemany(
            "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
            " values (%s, 'health_connect', array['restingHeartRate']::public.metric_key[], 'test')",
            [(u,) for u in users],
        )
    for metric, unit, per_day, base, swing in SHAPE:
        stream = f"{metric}|health_connect|wearable|test-fixture.vitaliq.perf|1/Ex/W|-"
        admin.execute(
            """
            insert into public.readings
              (user_id, metric, value, unit, measured_at, started_at, source, provenance, quality,
               stream_key, zone_offset_seconds, fingerprint)
            select u, %s::public.metric_key, %s + %s * sin(d * 1.7 + k), %s,
                   t, t, 'health_connect', 'wearable', 'unassessed', %s, 28800,
                   extensions.gen_random_bytes(32)
            from unnest(%s::uuid[]) u
            cross join generate_series(0, %s) d
            cross join generate_series(0, %s - 1) k
            cross join lateral (
              select (%s::date - d) + make_interval(mins => (k * 1440 / %s)) - interval '8 hours' as t
            ) x
            """,
            (metric, base, swing, unit, stream, users, READ_DAYS, per_day, RUN, per_day),
        )
    yield users
    admin.execute("delete from public.readings where user_id = any(%s)", (users,))
    admin.execute("delete from auth.users where id = any(%s)", (users,))


def test_nightly_pass_fits_the_two_hour_window(
    admin: psycopg.Connection[Any],
    worker: psycopg.Connection[Any],  # noqa: F811
    cohort: list[uuid.UUID],
) -> None:
    rows = admin.execute("select count(*) from public.readings where user_id = any(%s)", (cohort,)).fetchone()
    assert rows is not None
    started = time.perf_counter()
    done = run_pass(worker, now=lambda: AT)
    elapsed = time.perf_counter() - started

    processed = [s for s in done if s.user_id in set(cohort)]
    assert len(processed) == len(cohort)
    assert all(s.run_day == RUN for s in processed)
    per_user = elapsed / len(cohort)
    capacity = int(WINDOW_SECONDS / per_user)
    print(
        f"\nNFR-3: {len(cohort)} users, {rows[0]} readings, pass {elapsed:.1f} s, "
        f"{per_user * 1000:.0f} ms/user, ~{capacity} users per 2-hour window (single worker)"
    )
    # A single sequential worker must leave room for at least this cohort many times over.
    assert elapsed < WINDOW_SECONDS
