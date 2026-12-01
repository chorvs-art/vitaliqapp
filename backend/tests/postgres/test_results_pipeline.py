"""The whole non-AI server path on a disposable PostgreSQL, with the real services at every step.

Readings go in through ``POST /v1/health/readings/batch`` (the real API, owner from the JWT), the
nightly worker (``run_pass``, as the ``vitaliq_worker`` login) aggregates, scores and stores, and
the results come back out through ``GET /v1/me/findings`` / ``/v1/me/notifications`` (the API as
``vitaliq_results``, migration 0024). Nothing is mocked except the clock and the JWKS key.
Every reading is a TEST-ONLY synthetic fixture; nothing here touches a hosted database.
"""

from __future__ import annotations

import json
import statistics
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.conninfo import conninfo_to_dict

from app.core.config import Settings
from app.main import create_app
from app.processing.engine import ENGINE, ENGINE_VERSION
from app.repositories.postgres import Database
from app.repositories.readings import StorageError
from app.repositories.results import ResultsRepository
from app.worker import run_pass
from tests.conftest import FIXTURE_ORIGIN, USER_A, USER_B, TokenFactory, auth, fixture_batch, fixture_reading
from tests.postgres.test_postgres_api import INGEST, api  # noqa: F401 - fixture reuse
from tests.postgres.test_worker import pg_worker_url, worker  # noqa: F401 - fixture reuse

FINDINGS = "/v1/me/findings"
NOTIFICATIONS = "/v1/me/notifications"
RUN = date(2026, 11, 20)
CONTRACT = json.loads(
    (Path(__file__).parent.parent / "fixtures" / "results-contract.json").read_text("utf-8")
)
DERIVED = ("notifications", "findings", "daily_stream_metrics", "baselines", "data_gaps", "processing_runs")


def nightly_at(day: date) -> Callable[[], datetime]:
    """03:05 Manila on the morning after ``day``: the worker evaluates ``day``."""
    at = datetime(day.year, day.month, day.day, 19, 5, tzinfo=UTC)
    return lambda: at


@pytest.fixture(autouse=True)
def _wipe_derived(pg_admin_url: str) -> Iterator[None]:
    def wipe() -> None:
        with psycopg.connect(pg_admin_url, autocommit=True) as conn:
            for table in DERIVED:
                conn.execute(f"delete from public.{table} where user_id = any(%s)", ([USER_A, USER_B],))  # noqa: S608

    wipe()
    yield
    wipe()


#: metric -> (unit, two alternating stable values, value on the last three days, detail)
SHAPE: dict[str, tuple[str, tuple[float, float], float, dict[str, Any] | None]] = {
    "restingHeartRate": ("bpm", (60.0, 62.0), 72.0, None),
    "hrvRmssd": ("ms RMSSD", (50.0, 54.0), 30.0, {"method": "RMSSD"}),
    "respiratoryRate": ("breaths/min", (14.0, 15.0), 19.0, None),
}


def _reading(metric: str, day: date, value: float) -> dict[str, Any]:
    unit, _, _, detail = SHAPE[metric]
    # 07:00 local (+08:00) on that day.
    at = (datetime(day.year, day.month, day.day, 7, 0, tzinfo=UTC) - timedelta(hours=8)).isoformat()
    extra: dict[str, Any] = {"detail": detail} if detail else {}
    return fixture_reading(metric=metric, unit=unit, value=value, start=at, end=at, **extra)


def history(metrics: tuple[str, ...], days: int, *, deviate: bool, last: date = RUN) -> list[dict[str, Any]]:
    out = []
    for metric in metrics:
        _, (a, b), recent, _ = SHAPE[metric]
        for k in range(days):
            value = recent if (deviate and k < 3) else (a if k % 2 else b)
            out.append(_reading(metric, last - timedelta(days=k), value))
    return out


def ingest(api: TestClient, token: str, readings: list[dict[str, Any]]) -> None:  # noqa: F811
    for i in range(0, len(readings), 500):
        response = api.post(INGEST, json=fixture_batch(*readings[i : i + 500]), headers=auth(token))
        assert response.status_code == 201, response.text


def run(worker: psycopg.Connection[Any], day: date, owner: uuid.UUID) -> list[Any]:  # noqa: F811
    """One real worker pass (every due user); the summaries for ``owner``."""
    return [s for s in run_pass(worker, now=nightly_at(day)) if s.user_id == owner]


def count(admin: psycopg.Connection[Any], table: str, owner: uuid.UUID) -> int:
    row = admin.execute(f"select count(*) from public.{table} where user_id = %s", (owner,)).fetchone()  # noqa: S608
    assert row is not None
    return int(row[0])


# ------------------------------------------------------------------ the full path


def test_pattern_flows_from_ingestion_to_the_api_and_ends_without_a_second_alert(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    worker: psycopg.Connection[Any],  # noqa: F811
    make_token: TokenFactory,
) -> None:
    token_a = make_token(USER_A)
    readings = history(tuple(SHAPE), 45, deviate=True)
    ingest(api, token_a, readings)

    # 1. Nightly run: baselines persisted with the values the rules imply.
    (summary,) = run(worker, RUN, USER_A)
    assert (summary.run_day, summary.findings, summary.new_findings) == (RUN, 1, 1)
    rows = admin.execute(
        "select metric::text, status, mean, sd, valid_days, required_days, window_start, window_end"
        " from public.baselines where user_id = %s and method = %s order by metric",
        (USER_A, ENGINE),
    ).fetchall()
    assert [r[0] for r in rows] == sorted(SHAPE)
    for metric, status, mean, sd, valid, required, start, end in rows:
        # The baseline for RUN is the 42 days before it: days 1..42 back, three of them deviating.
        window = [r["value"] for r in readings if r["metric"] == metric][1:43]
        assert status == "baseline_ready" and valid == 42 and required == 14
        assert (start, end) == (RUN - timedelta(days=42), RUN - timedelta(days=1))
        assert mean == pytest.approx(statistics.fmean(window))
        assert sd == pytest.approx(statistics.stdev(window))

    # 2. One multi-metric pattern, explained, one alert.
    finding = admin.execute(
        "select id, kind, metrics::text[], first_seen, last_seen, ended_on, payload -> 'parameters'"
        " from public.findings where user_id = %s",
        (USER_A,),
    ).fetchall()
    assert len(finding) == 1
    fid, kind, metrics, first_seen, last_seen, ended_on, params = finding[0]
    assert kind == "co_occurrence" and sorted(metrics) == sorted(SHAPE)
    assert (first_seen, last_seen, ended_on) == (RUN - timedelta(days=2), RUN, None)
    assert params["engine_version"] == ENGINE_VERSION and params["band_z"] == 2.0
    assert count(admin, "explanations", USER_A) == 1
    assert count(admin, "notifications", USER_A) == 1

    # 3. Running again changes nothing: no duplicate finding, explanation or notification.
    assert run(worker, RUN, USER_A) == []  # not due again for the same day
    assert (count(admin, "findings", USER_A), count(admin, "notifications", USER_A)) == (1, 1)

    # 4. The API returns exactly what was stored, for the owner.
    body = api.get(FINDINGS, headers=auth(token_a)).json()
    (f,) = body["findings"]
    assert f["id"] == str(fid) and f["status"] == "active" and f["alert"] is True
    assert f["explanation"]["gate_verdict"] == "passed" and f["explanation"]["engine"] == "deterministic"
    assert "not a medical assessment" in f["explanation"]["text"]
    assert f["rules"]["band_z"] == 2.0 and f["rules"]["engine_version"] == ENGINE_VERSION
    assert f["rules"]["band_z_status"] == "provisional_not_clinically_validated"
    assert body["last_run"]["run_day"] == RUN.isoformat()
    # The live response has exactly the keys of the shared contract example the app is tested on.
    assert set(body) == set(CONTRACT["findings"])
    assert set(f) == set(CONTRACT["findings"]["findings"][0])
    assert set(f["explanation"]) == set(CONTRACT["findings"]["findings"][0]["explanation"])
    assert set(f["rules"]) == set(CONTRACT["findings"]["findings"][0]["rules"])
    assert set(body["last_run"]) == set(CONTRACT["findings"]["last_run"])
    notes = api.get(NOTIFICATIONS, headers=auth(token_a)).json()
    assert set(notes) == set(CONTRACT["notifications"])
    assert set(notes["notifications"][0]) == set(CONTRACT["notifications"]["notifications"][0])
    (n,) = notes["notifications"]
    assert n["finding_id"] == str(fid) and n["read_at"] is None and n["kind"] == "health_change"
    assert "push_tickets" not in n and "delivery" not in n

    # 5. The next day the readings are back inside the band: the finding ends, nothing new alerts.
    nxt = RUN + timedelta(days=1)
    ingest(api, token_a, [_reading(m, nxt, SHAPE[m][1][0]) for m in SHAPE])
    (summary2,) = run(worker, nxt, USER_A)
    assert (summary2.findings, summary2.new_findings) == (0, 0)
    assert admin.execute(
        "select last_seen, ended_on from public.findings where id = %s", (fid,)
    ).fetchone() == (RUN, nxt)
    assert count(admin, "notifications", USER_A) == 1
    ended = api.get(FINDINGS, headers=auth(token_a)).json()["findings"][0]
    assert (ended["status"], ended["ended_on"]) == ("ended", nxt.isoformat())

    # 6. Mark read through the API.
    assert api.post(f"{NOTIFICATIONS}/{n['id']}/read", headers=auth(token_a)).status_code == 204
    assert api.get(NOTIFICATIONS, headers=auth(token_a)).json()["notifications"][0]["read_at"] is not None


def test_another_account_sees_nothing_and_cannot_act_by_id(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    worker: psycopg.Connection[Any],  # noqa: F811
    make_token: TokenFactory,
) -> None:
    ingest(api, make_token(USER_A), history(tuple(SHAPE), 45, deviate=True))
    run(worker, RUN, USER_A)
    a_notification = admin.execute(
        "select id from public.notifications where user_id = %s", (USER_A,)
    ).fetchone()
    assert a_notification is not None

    token_b = make_token(USER_B)
    b_view = api.get(FINDINGS, headers=auth(token_b)).json()
    assert b_view["findings"] == []  # B's own (empty) nightly run may show in last_run; A's data never
    assert api.get(NOTIFICATIONS, headers=auth(token_b)).json() == {"notifications": []}
    # B cannot mark A's notification by guessing its id; it looks like an unknown id.
    assert api.post(f"{NOTIFICATIONS}/{a_notification[0]}/read", headers=auth(token_b)).status_code == 404
    assert api.post(f"{NOTIFICATIONS}/{uuid.uuid4()}/read", headers=auth(token_b)).status_code == 404
    assert admin.execute(
        "select read_at from public.notifications where id = %s", (a_notification[0],)
    ).fetchone() == (None,)
    # No token, no data.
    assert api.get(FINDINGS).status_code == 401
    assert api.get(NOTIFICATIONS).status_code == 401
    assert api.post(f"{NOTIFICATIONS}/{a_notification[0]}/read").status_code == 401


def test_single_metric_change_is_a_note_through_the_whole_path(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    worker: psycopg.Connection[Any],  # noqa: F811
    make_token: TokenFactory,
) -> None:
    token = make_token(USER_B)
    ingest(api, token, history(("restingHeartRate",), 45, deviate=True))
    (summary,) = run(worker, RUN, USER_B)
    assert (summary.findings, summary.new_findings) == (1, 1)
    assert count(admin, "notifications", USER_B) == 0
    (f,) = api.get(FINDINGS, headers=auth(token)).json()["findings"]
    assert f["kind"] == "persistence" and f["alert"] is False and f["metrics"] == ["restingHeartRate"]
    assert f["explanation"]["gate_verdict"] == "passed"
    assert api.get(NOTIFICATIONS, headers=auth(token)).json() == {"notifications": []}


def test_insufficient_history_stores_no_baseline_values_and_no_finding(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    worker: psycopg.Connection[Any],  # noqa: F811
    make_token: TokenFactory,
) -> None:
    token = make_token(USER_B)
    # Ten days, the last three far outside anything seen: still not judged (needs 14 valid days).
    ingest(api, token, history(tuple(SHAPE), 10, deviate=True))
    (summary,) = run(worker, RUN, USER_B)
    assert summary.findings == 0
    rows = admin.execute(
        "select status, mean, sd, valid_days from public.baselines where user_id = %s", (USER_B,)
    ).fetchall()
    assert rows and all(r == ("insufficient_data", None, None, 9) for r in rows)
    assert count(admin, "findings", USER_B) == 0
    assert count(admin, "notifications", USER_B) == 0
    assert api.get(FINDINGS, headers=auth(token)).json()["findings"] == []


def test_synthetic_and_manual_readings_never_reach_the_engine(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    token = make_token(USER_B)
    toolbox = fixture_reading(origin="androidx.health.connect.client.devtool")
    manual = fixture_reading(provenance="manual", recording_method=3)
    for reading in (toolbox, manual):
        response = api.post(INGEST, json=fixture_batch(reading), headers=auth(token))
        assert response.status_code == 422
    assert count(admin, "readings", USER_B) == 0
    assert FIXTURE_ORIGIN.startswith("test-fixture.")


def test_results_role_reads_results_only(pg_api_url: str) -> None:
    """0024: the API's results role sees owner rows of results tables and can only set read_at."""
    with psycopg.connect(pg_api_url, autocommit=True) as conn:
        for statement in (
            "select * from public.readings",
            "select * from public.daily_stream_metrics",
            "select push_tickets from public.notifications",
            "select delivery_error from public.notifications",
            "select * from public.push_tokens",
            "select * from public.shares",
            "update public.notifications set body = 'x'",
            "update public.findings set ended_on = null",
            "delete from public.notifications",
            "insert into public.findings (user_id, kind, first_seen, last_seen)"
            " values (gen_random_uuid(), 'persistence', current_date, current_date)",
        ):
            with conn.transaction(force_rollback=True):
                conn.execute("set local role vitaliq_results")
                conn.execute("select set_config('vitaliq.owner_id', %s, true)", (str(USER_A),))
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    conn.execute(statement)
        # No owner pinned: nothing is visible.
        with conn.transaction(force_rollback=True):
            conn.execute("set local role vitaliq_results")
            assert conn.execute("select count(*) from public.findings").fetchone() == (0,)


def test_pooled_connections_never_keep_a_role_or_owner(pg_api_url: str) -> None:
    """A role switch and owner pin live only inside the transaction, even when it fails, so a
    pooled connection handed to the next request is the bare API login with no owner."""
    database = Database(pg_api_url, max_size=1, timeout_seconds=2)
    database.open()
    try:
        repo = ResultsRepository(database)
        repo.findings_sync(USER_A)
        with pytest.raises(StorageError):
            repo._run(USER_A, lambda cur: cur.execute("select * from public.readings"))
        with database.pool.connection() as conn:
            row = conn.execute("select current_user, current_setting('vitaliq.owner_id', true)").fetchone()
        assert row is not None
        login = conninfo_to_dict(pg_api_url)["user"]
        assert row[0] == login and not row[1]
    finally:
        database.close()


def test_production_api_does_not_publish_its_schema(pg_api_url: str) -> None:
    settings = Settings(
        _env_file=None, environment="production", auth_mode="jwks", supabase_url="https://example.supabase.co"
    )
    with TestClient(create_app(settings, verifier=None)) as client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            assert client.get(path).status_code == 404
        assert client.get("/healthz").status_code == 200


# ------------------------------------------------------------------ daily history (GET /v1/me/history, 0025)

HISTORY = "/v1/me/history"
ROW_KEYS = {"series_id", "stream_key", "metric", "basis", "day", "value", "unit"}


def _stored(
    admin: psycopg.Connection[Any], owner: uuid.UUID, first: date, last: date
) -> list[dict[str, Any]]:
    """What the app used to read directly (same columns and order), for comparison."""
    rows = admin.execute(
        "select series_id, stream_key, metric::text, basis, day, value, unit from public.daily_stream_metrics"
        " where user_id = %s and day between %s and %s order by day, series_id",
        (owner, first, last),
    ).fetchall()
    names = ("series_id", "stream_key", "metric", "basis", "day", "value", "unit")
    return [{**dict(zip(names, r, strict=True)), "day": r[4].isoformat()} for r in rows]


@pytest.fixture
def stored_history(
    api: TestClient,  # noqa: F811
    worker: psycopg.Connection[Any],  # noqa: F811
    make_token: TokenFactory,
) -> date:
    """45 days of readings for A ending yesterday (UTC), processed by the real worker."""
    today = datetime.now(UTC).date()
    yesterday = today - timedelta(days=1)
    ingest(api, make_token(USER_A), history(tuple(SHAPE), 45, deviate=False, last=yesterday))
    (summary,) = run(worker, yesterday, USER_A)
    assert summary.run_day == yesterday
    return today


@pytest.mark.parametrize("days,expected_days", [(7, 6), (30, 29), (90, 45)])
def test_history_returns_the_stored_daily_values_for_the_window(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
    stored_history: date,
    days: int,
    expected_days: int,
) -> None:
    today = stored_history
    response = api.get(
        HISTORY, params={"days": days, "end": today.isoformat()}, headers=auth(make_token(USER_A))
    )
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    first = today - timedelta(days=days - 1)
    assert (body["days"], body["from"], body["to"], body["metric"], body["truncated"]) == (
        days,
        first.isoformat(),
        today.isoformat(),
        None,
        False,
    )
    assert set(body) == set(CONTRACT["history"])
    assert all(set(r) == ROW_KEYS for r in body["rows"])
    # Exactly what the app used to read directly: same rows, same order, same values.
    assert body["rows"] == _stored(admin, USER_A, first, today)
    # Today has no value yet (the worker evaluates complete days): a gap, not a row.
    assert len({r["day"] for r in body["rows"]}) == expected_days
    assert today.isoformat() not in {r["day"] for r in body["rows"]}
    assert len(body["rows"]) == expected_days * len(SHAPE)


def test_history_filters_by_metric(
    api: TestClient,  # noqa: F811
    make_token: TokenFactory,
    stored_history: date,
) -> None:
    params = {"days": 7, "end": stored_history.isoformat(), "metric": "hrvRmssd"}
    rows = api.get(HISTORY, params=params, headers=auth(make_token(USER_A))).json()["rows"]
    assert rows and {r["metric"] for r in rows} == {"hrvRmssd"}
    assert {r["unit"] for r in rows} == {"ms RMSSD"}


def test_history_is_empty_for_another_account_and_ignores_a_supplied_account(
    api: TestClient,  # noqa: F811
    make_token: TokenFactory,
    stored_history: date,
) -> None:
    token_b = make_token(USER_B)
    params: dict[str, Any] = {"days": 90, "end": stored_history.isoformat()}
    assert api.get(HISTORY, params=params, headers=auth(token_b)).json()["rows"] == []
    # A client-supplied account id is not an authority: it is ignored, B still sees only B.
    for extra in ({"user_id": str(USER_A)}, {"owner": str(USER_A)}, {"userId": str(USER_A)}):
        body = api.get(HISTORY, params={**params, **extra}, headers=auth(token_b)).json()
        assert body["rows"] == []


def test_history_needs_a_valid_token_and_a_supported_window(
    api: TestClient,  # noqa: F811
    make_token: TokenFactory,
) -> None:
    today = datetime.now(UTC).date()
    assert api.get(HISTORY, params={"days": 7}).status_code == 401
    assert api.get(HISTORY, params={"days": 7}, headers=auth("not-a-jwt")).status_code == 401
    token = make_token(USER_A)
    assert api.get(HISTORY, params={"days": 7}, headers=auth(token)).json()["to"] == today.isoformat()
    for bad in (
        {"days": 14},
        {"days": 0},
        {"days": "week"},
        {"days": 7, "metric": "bloodPressure"},
        {"days": 7, "end": (today - timedelta(days=5)).isoformat()},
        {"days": 7, "end": (today + timedelta(days=3)).isoformat()},
        {"days": 7, "end": "yesterday"},
    ):
        assert api.get(HISTORY, params=bad, headers=auth(token)).status_code == 422, bad
    # A phone east or west of UTC may be a day ahead or behind.
    for near in (today - timedelta(days=1), today + timedelta(days=1)):
        assert (
            api.get(HISTORY, params={"days": 7, "end": near.isoformat()}, headers=auth(token)).status_code
            == 200
        )


def test_results_role_reads_only_the_chart_columns_of_daily_values(pg_api_url: str) -> None:
    """0025: chart columns of the owner's daily values, nothing else from that table."""
    with psycopg.connect(pg_api_url, autocommit=True) as conn:
        for statement in (
            "select sample_count from public.daily_stream_metrics",
            "select computed_at from public.daily_stream_metrics",
            "select * from public.daily_stream_metrics",
            "update public.daily_stream_metrics set value = 0",
            "delete from public.daily_stream_metrics",
            "select * from public.baselines",
            "select * from public.data_gaps",
            "select * from public.readings",
        ):
            with conn.transaction(force_rollback=True):
                conn.execute("set local role vitaliq_results")
                conn.execute("select set_config('vitaliq.owner_id', %s, true)", (str(USER_A),))
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    conn.execute(statement)
        with conn.transaction(force_rollback=True):
            conn.execute("set local role vitaliq_results")
            # No owner pinned: no rows at all.
            assert conn.execute("select count(series_id) from public.daily_stream_metrics").fetchone() == (0,)
