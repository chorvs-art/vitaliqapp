"""Nightly worker against a disposable PostgreSQL with migrations 0001-0014, as vitaliq_worker.

Readings here are test fixtures in a throwaway database only."""

from __future__ import annotations

import secrets
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from app.processing import explain as ex
from app.repositories.processing import list_schedule, process_user
from app.worker import one_pass, release_pass_lock, run_pass, try_pass_lock
from tests.conftest import USER_A, USER_B

WORKER_LOGIN = "vitaliq_worker_test"
RUN = date(2026, 11, 20)
MANILA = ZoneInfo("Asia/Manila")
DERIVED = ("notifications", "findings", "daily_stream_metrics", "baselines", "data_gaps", "processing_runs")


@pytest.fixture(scope="session")
def pg_worker_url(pg_admin_url: str) -> str:
    password = secrets.token_urlsafe(24)
    with psycopg.connect(pg_admin_url, autocommit=True) as conn:
        if not conn.execute("select 1 from pg_roles where rolname = %s", (WORKER_LOGIN,)).fetchone():
            conn.execute(f"create role {WORKER_LOGIN} login noinherit nobypassrls")
        conn.execute(
            sql.SQL("alter role {} password {}").format(sql.Identifier(WORKER_LOGIN), sql.Literal(password))
        )
        # The same memberships as the deployed worker login (deploy/staging/02_roles.sql): processing,
        # push delivery and receipts, vendor pulls (token access + storing the pulled readings).
        for role in ("vitaliq_worker", "vitaliq_notifier", "vitaliq_vendor", "vitaliq_ingest"):
            conn.execute(f"grant {role} to {WORKER_LOGIN}")
        conn.execute(
            f"grant connect on database {conninfo_to_dict(pg_admin_url)['dbname']} to {WORKER_LOGIN}"
        )
    return make_conninfo(pg_admin_url, user=WORKER_LOGIN, password=password)


@pytest.fixture(autouse=True)
def _wipe_derived(pg_admin_url: str) -> Iterator[None]:
    def wipe() -> None:
        with psycopg.connect(pg_admin_url, autocommit=True) as conn:
            for table in DERIVED:
                conn.execute(
                    sql.SQL("delete from public.{} where user_id = any(%s)").format(sql.Identifier(table)),
                    ([USER_A, USER_B],),
                )

    wipe()
    yield
    wipe()


@pytest.fixture
def worker(pg_worker_url: str) -> Iterator[psycopg.Connection[Any]]:
    with psycopg.connect(pg_worker_url, autocommit=True, prepare_threshold=None) as conn:
        yield conn


def _series(metric: str, unit: str, stable: tuple[float, float], recent: float) -> list[tuple[Any, ...]]:
    rows = []
    for k in range(0, 45):
        day = RUN - timedelta(days=k)
        value = recent if k < 3 else (stable[0] if k % 2 else stable[1])
        # 07:00 local (+08:00) on that day.
        at = datetime(day.year, day.month, day.day, 7, 0, tzinfo=UTC) - timedelta(hours=8)
        rows.append((metric, value, unit, at, f"{metric}|health_connect|wearable|com.example.watch|1/Ex/W|-"))
    return rows


def _insert(admin: psycopg.Connection[Any], owner: Any, rows: list[tuple[Any, ...]]) -> None:
    with admin.cursor() as cur:
        cur.executemany(
            "insert into public.readings (user_id, metric, value, unit, measured_at, started_at, source,"
            " provenance, quality, stream_key, zone_offset_seconds, fingerprint)"
            " values (%s, %s::public.metric_key, %s, %s, %s, %s, 'health_connect', 'wearable', 'unassessed',"
            " %s, 28800, extensions.gen_random_bytes(32))",
            [(owner, m, v, u, at, at, sk) for (m, v, u, at, sk) in rows],
        )


def _pattern_data(admin: psycopg.Connection[Any], owner: Any) -> None:
    _insert(
        admin,
        owner,
        _series("restingHeartRate", "bpm", (60, 62), 72)
        + _series("hrvRmssd", "ms RMSSD", (50, 54), 30)
        + _series("respiratoryRate", "breaths/min", (14, 15), 19),
    )


def test_run_writes_pattern_explanation_and_one_notification(
    admin: psycopg.Connection[Any], worker: psycopg.Connection[Any]
) -> None:
    _pattern_data(admin, USER_A)
    start = datetime(2026, 11, 20, 19, 5, tzinfo=UTC)
    summary = process_user(worker, USER_A, MANILA, RUN, start)
    assert (summary.findings, summary.new_findings, summary.gaps) == (1, 1, 0)

    row = admin.execute(
        "select f.kind, f.metrics::text[], f.engine, e.gate_verdict, e.text from public.findings f"
        " join public.explanations e on e.finding_id = f.id where f.user_id = %s",
        (USER_A,),
    ).fetchall()
    assert len(row) == 1
    kind, metrics, engine, verdict, text = row[0]
    assert kind == "co_occurrence" and sorted(metrics) == ["hrvRmssd", "respiratoryRate", "restingHeartRate"]
    assert engine == "server_mean_sd_42d" and verdict == "passed"
    assert ex.BOUNDARY in text

    notes = admin.execute(
        "select kind, delivery from public.notifications where user_id = %s", (USER_A,)
    ).fetchall()
    assert notes == [("health_change", "pending")]
    baselines = admin.execute(
        "select count(*) from public.baselines where user_id = %s and method = 'server_mean_sd_42d'"
        " and status = 'baseline_ready'",
        (USER_A,),
    ).fetchone()
    assert baselines == (3,)
    daily = admin.execute("select count(*) from public.daily_stream_metrics where user_id = %s", (USER_A,))
    assert daily.fetchone() == (135,)

    # Re-running the same day is idempotent and does not notify again.
    again = process_user(worker, USER_A, MANILA, RUN, start)
    assert again.new_findings == 0
    assert admin.execute(
        "select count(*) from public.notifications where user_id = %s", (USER_A,)
    ).fetchone() == (1,)
    assert admin.execute("select count(*) from public.findings where user_id = %s", (USER_A,)).fetchone() == (
        1,
    )


def test_worker_is_confined_to_the_pinned_owner(
    admin: psycopg.Connection[Any], worker: psycopg.Connection[Any]
) -> None:
    _pattern_data(admin, USER_B)
    summary = process_user(worker, USER_A, MANILA, RUN, datetime.now(UTC))
    assert summary.findings == 0  # B's readings are invisible to a run for A
    assert admin.execute("select count(*) from public.findings where user_id = %s", (USER_B,)).fetchone() == (
        0,
    )

    with worker.transaction(force_rollback=True):
        worker.execute("set local role vitaliq_worker")
        # No owner pinned: no readings visible at all.
        assert worker.execute("select count(*) from public.readings").fetchone() == (0,)
        worker.execute("select set_config('vitaliq.owner_id', %s, true)", (str(USER_A),))
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            worker.execute(
                "insert into public.findings (user_id, kind, first_seen, last_seen)"
                " values (%s, 'persistence', current_date, current_date)",
                (USER_B,),
            )


def test_worker_cannot_delete_or_touch_sharing(worker: psycopg.Connection[Any]) -> None:
    for statement in (
        "delete from public.readings",
        "delete from public.findings",
        "select * from public.shares",
        "select * from public.push_tokens",
        "select email from public.profiles",
    ):
        with worker.transaction(force_rollback=True):
            worker.execute("set local role vitaliq_worker")
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                worker.execute(statement)


WORKER_EXPECTED = {
    "profiles": {"SELECT"},  # column-level: id and timezone only
    "readings": {"SELECT"},
    "daily_stream_metrics": {"SELECT", "INSERT", "UPDATE"},
    "baselines": {"SELECT", "INSERT", "UPDATE"},
    "findings": {"SELECT", "INSERT", "UPDATE"},
    "explanations": {"SELECT", "INSERT", "UPDATE"},
    "notifications": {"SELECT", "INSERT"},
    "processing_runs": {"SELECT", "INSERT", "UPDATE"},
    "data_gaps": {"SELECT", "INSERT"},
    "source_consents": {"SELECT"},  # 0017, column-level: user_id and withdrawn_at only
    "vendor_tokens": {"SELECT"},  # 0020, column-level: user_id, provider, last_pull_at only
}


def test_worker_exact_privileges(admin: psycopg.Connection[Any]) -> None:
    rows = admin.execute(
        """
        select c.relname, p.priv
        from pg_class c
        cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER',
                                'MAINTAIN']) p(priv)
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
          and (has_table_privilege('vitaliq_worker', c.oid, p.priv)
               or (p.priv = 'SELECT' and has_any_column_privilege('vitaliq_worker', c.oid, 'SELECT')))
        """
    ).fetchall()
    actual: dict[str, set[str]] = {}
    for rel, priv in rows:
        actual.setdefault(rel, set()).add(priv)
    assert actual == WORKER_EXPECTED
    assert admin.execute(
        "select has_column_privilege('vitaliq_worker', 'public.profiles', 'email', 'SELECT')"
    ).fetchone() == (False,)
    for column in ("access_token_enc", "refresh_token_enc"):
        assert admin.execute(
            "select has_column_privilege('vitaliq_worker', 'public.vendor_tokens', %s, 'SELECT')", (column,)
        ).fetchone() == (False,)


def test_scheduler_runs_due_users_once(
    admin: psycopg.Connection[Any], worker: psycopg.Connection[Any]
) -> None:
    _pattern_data(admin, USER_A)
    at = datetime(2026, 11, 20, 19, 5, tzinfo=UTC)  # 03:05 on the 21st in Manila
    first = run_pass(worker, now=lambda: at)
    assert RUN in {s.run_day for s in first if s.user_id == USER_A}
    assert any(u.user_id == USER_A and u.last_run_day == RUN for u in list_schedule(worker))
    second = run_pass(worker, now=lambda: at)
    assert all(s.user_id != USER_A for s in second)


def test_gap_is_recorded_not_filled(admin: psycopg.Connection[Any], worker: psycopg.Connection[Any]) -> None:
    rows = [
        r for r in _series("restingHeartRate", "bpm", (60, 62), 61) if r[3].date() != RUN - timedelta(days=1)
    ]
    rows = [r for r in rows if (r[3] + timedelta(hours=8)).date() != RUN]
    _insert(admin, USER_A, rows)
    summary = process_user(worker, USER_A, MANILA, RUN, datetime.now(UTC))
    assert summary.gaps == 1
    assert admin.execute(
        "select count(*) from public.daily_stream_metrics where user_id = %s and day = %s", (USER_A, RUN)
    ).fetchone() == (0,)
    assert admin.execute(
        "select count(*) from public.data_gaps where user_id = %s and day = %s", (USER_A, RUN)
    ).fetchone() == (1,)


# ------------------------------------------------------------------ alerts and lifecycle (0023)


def _next_day_reading(metric: str, unit: str, value: float) -> tuple[Any, ...]:
    day = RUN + timedelta(days=1)
    at = datetime(day.year, day.month, day.day, 7, 0, tzinfo=UTC) - timedelta(hours=8)
    return (metric, value, unit, at, f"{metric}|health_connect|wearable|com.example.watch|1/Ex/W|-")


def test_single_metric_change_is_a_note_not_an_alert(
    admin: psycopg.Connection[Any], worker: psycopg.Connection[Any]
) -> None:
    # System Map: fewer than three metrics -> "Single-metric note on that metric's page. No alert."
    _insert(admin, USER_A, _series("restingHeartRate", "bpm", (60, 62), 72))
    summary = process_user(worker, USER_A, MANILA, RUN, datetime.now(UTC))
    assert (summary.findings, summary.new_findings) == (1, 1)
    kind = admin.execute("select kind from public.findings where user_id = %s", (USER_A,)).fetchone()
    assert kind == ("persistence",)
    explained = admin.execute(
        "select count(*) from public.explanations where user_id = %s and gate_verdict = 'passed'", (USER_A,)
    ).fetchone()
    assert explained == (1,)
    assert admin.execute(
        "select count(*) from public.notifications where user_id = %s", (USER_A,)
    ).fetchone() == (0,)


def test_finding_ends_when_readings_return_to_the_band(
    admin: psycopg.Connection[Any], worker: psycopg.Connection[Any]
) -> None:
    _pattern_data(admin, USER_A)
    process_user(worker, USER_A, MANILA, RUN, datetime.now(UTC))
    assert admin.execute("select ended_on from public.findings where user_id = %s", (USER_A,)).fetchone() == (
        None,
    )

    _insert(
        admin,
        USER_A,
        [
            _next_day_reading("restingHeartRate", "bpm", 61),
            _next_day_reading("hrvRmssd", "ms RMSSD", 52),
            _next_day_reading("respiratoryRate", "breaths/min", 14.5),
        ],
    )
    nxt = RUN + timedelta(days=1)
    summary = process_user(worker, USER_A, MANILA, nxt, datetime.now(UTC))
    assert (summary.findings, summary.new_findings) == (0, 0)
    assert admin.execute(
        "select last_seen, ended_on from public.findings where user_id = %s", (USER_A,)
    ).fetchone() == (RUN, nxt)
    # Ending a finding never notifies.
    assert admin.execute(
        "select count(*) from public.notifications where user_id = %s", (USER_A,)
    ).fetchone() == (1,)


def test_a_missing_day_ends_the_finding_and_is_a_gap(
    admin: psycopg.Connection[Any], worker: psycopg.Connection[Any]
) -> None:
    _pattern_data(admin, USER_A)
    process_user(worker, USER_A, MANILA, RUN, datetime.now(UTC))
    nxt = RUN + timedelta(days=1)
    summary = process_user(worker, USER_A, MANILA, nxt, datetime.now(UTC))
    assert summary.gaps == 3
    assert admin.execute("select ended_on from public.findings where user_id = %s", (USER_A,)).fetchone() == (
        nxt,
    )


def test_mobile_findings_are_never_ended_by_the_server(
    admin: psycopg.Connection[Any], worker: psycopg.Connection[Any]
) -> None:
    admin.execute(
        "insert into public.findings (user_id, kind, first_seen, last_seen, engine)"
        " values (%s, 'persistence', %s, %s, 'mobile_median_mad')",
        (USER_A, RUN - timedelta(days=10), RUN - timedelta(days=5)),
    )
    process_user(worker, USER_A, MANILA, RUN, datetime.now(UTC))
    assert admin.execute(
        "select ended_on from public.findings where user_id = %s and engine = 'mobile_median_mad'", (USER_A,)
    ).fetchone() == (None,)


# ------------------------------------------------------------------ overlapping passes


class _NoSend:
    def __call__(self, messages: Any) -> list[dict[str, Any]]:
        raise AssertionError("a skipped pass must not send anything")


def test_two_workers_never_run_a_pass_at_once(
    admin: psycopg.Connection[Any], worker: psycopg.Connection[Any], pg_worker_url: str
) -> None:
    _pattern_data(admin, USER_A)
    at = datetime(2026, 11, 20, 19, 5, tzinfo=UTC)
    with psycopg.connect(pg_worker_url, autocommit=True, prepare_threshold=None) as other:
        assert try_pass_lock(other)  # another worker is mid-pass
        try:
            skipped = one_pass(worker, _NoSend(), lambda ids: {}, None, now=lambda: at)
            assert skipped is None
            assert admin.execute(
                "select count(*) from public.findings where user_id = %s", (USER_A,)
            ).fetchone() == (0,)
        finally:
            release_pass_lock(other)
    report = one_pass(worker, lambda msgs: [], lambda ids: {}, None, now=lambda: at)
    assert report is not None and report.new_findings >= 1
    # The lock is released after a pass, so the next one can run.
    assert try_pass_lock(worker)
    release_pass_lock(worker)
