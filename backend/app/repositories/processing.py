"""PostgreSQL side of the nightly worker (migration 0014).

Every per-user transaction runs as ``vitaliq_worker`` with the owner pinned, exactly like the
ingestion adapter, so RLS confines it to that user. One user's run is one transaction: either
every daily value, baseline, finding, explanation, notification, gap and the run row are written,
or none are.

Only readings written through the ingestion API (``stream_key is not null``) are processed. Legacy
rows have no stream identity and could merge devices, so they are never used.

Nothing here logs SQL values or row data; failures are reported by SQLSTATE.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg
from psycopg.types.json import Jsonb

from app.processing import explain as ex
from app.processing.daily import DailyValue, RawReading, aggregate_daily
from app.processing.engine import (
    BASELINE_DAYS,
    ENGINE,
    ENGINE_VERSION,
    MAX_RUN_LOOKBACK_DAYS,
    MIN_VALID_DAYS,
    PERSISTENCE_DAYS,
    EngineResult,
    Finding,
    SeriesResult,
    evaluate,
)

logger = logging.getLogger("vitaliq.worker")

_SCOPE_ROLE = "set local role vitaliq_worker"
_SCOPE_OWNER = "select set_config('vitaliq.owner_id', %s, true)"

#: Days of readings needed to judge the run day: the run-start lookback, each looked-back day's
#: own 42-day baseline, the persistence window, and one day of time-zone slack on each side.
READ_DAYS = MAX_RUN_LOOKBACK_DAYS + BASELINE_DAYS + PERSISTENCE_DAYS + 2


@dataclass(frozen=True)
class ScheduledUser:
    user_id: UUID
    timezone: str | None
    last_run_day: date | None


@dataclass(frozen=True)
class RunSummary:
    user_id: UUID
    run_day: date
    findings: int
    new_findings: int
    gaps: int


def list_schedule(conn: psycopg.Connection[Any]) -> list[ScheduledUser]:
    with conn.transaction():
        conn.execute(_SCOPE_ROLE)
        rows = conn.execute(
            """
            select p.id, p.timezone,
                   (select max(r.run_day) from public.processing_runs r
                     where r.user_id = p.id and r.status = 'succeeded')
            from public.profiles p
            -- Only people with an active consent are processed (0017).
            where exists (select 1 from public.source_consents c
                          where c.user_id = p.id and c.withdrawn_at is null)
            order by p.id
            """
        ).fetchall()
    return [ScheduledUser(r[0], r[1], r[2]) for r in rows]


def _load_readings(conn: psycopg.Connection[Any], run_day: date) -> list[RawReading]:
    since = run_day - timedelta(days=READ_DAYS)
    rows = conn.execute(
        """
        select stream_key, metric::text, value, coalesce(started_at, measured_at), measured_at,
               zone_offset_seconds, provenance, quality, coalesce(detail, '{}'::jsonb)
        from public.readings
        where user_id = public.ingest_owner_id()
          and stream_key is not null
          and measured_at >= %s and measured_at < %s
        """,
        (since, run_day + timedelta(days=2)),
    ).fetchall()
    return [RawReading(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]) for r in rows]


def _series_payload(r: SeriesResult) -> dict[str, Any]:
    b = r.baseline
    return {
        "series_id": r.series.series_id,
        "stream_key": r.series.stream_key,
        "metric": r.series.metric,
        "basis": r.series.basis,
        "unit": r.series.unit,
        "direction": r.persistent,
        "run_start": r.run_start.isoformat() if r.run_start else None,
        "baseline": {
            "mean": b.mean,
            "sd": b.sd,
            "valid_days": b.valid_days,
            "window_start": b.window_start.isoformat(),
            "window_end": b.window_end.isoformat(),
        },
        "days": [
            {"day": s.day.isoformat(), "value": s.value, "z": s.z, "status": s.status} for s in r.recent
        ],
    }


def _finding_payload(f: Finding) -> dict[str, Any]:
    return {"parameters": f.parameters, "evidence": [_series_payload(r) for r in f.evidence]}


def _write(
    conn: psycopg.Connection[Any], owner: str, result: EngineResult, daily: list[DailyValue]
) -> tuple[int, int]:
    with conn.cursor() as cur:
        cur.executemany(
            """
            insert into public.daily_stream_metrics
              (user_id, series_id, stream_key, metric, basis, day, value, unit, sample_count, computed_at)
            values (%s, %s, %s, %s::public.metric_key, %s, %s, %s, %s, %s, now())
            on conflict (user_id, series_id, day) do update
              set value = excluded.value, sample_count = excluded.sample_count,
                  unit = excluded.unit, computed_at = now()
            """,
            [
                (owner, d.series_id, d.stream_key, d.metric, d.basis, d.day, d.value, d.unit, d.sample_count)
                for d in daily
            ],
        )
        cur.executemany(
            """
            insert into public.baselines
              (user_id, stream_id, metric, basis, unit, status, mean, sd, median, mad, valid_days,
               required_days, window_start, window_end, reason, method, computed_at)
            values (%s, %s, %s::public.metric_key, %s, %s, %s, %s, %s, null, null,
                    %s, %s, %s, %s, null, %s, now())
            on conflict (user_id, stream_id) do update
              set status = excluded.status, mean = excluded.mean, sd = excluded.sd,
                  median = null, mad = null, valid_days = excluded.valid_days,
                  required_days = excluded.required_days, window_start = excluded.window_start,
                  window_end = excluded.window_end, method = excluded.method, computed_at = now()
            """,
            [
                (
                    owner,
                    s.series.series_id,
                    s.series.metric,
                    s.series.basis,
                    s.series.unit,
                    s.baseline.status,
                    s.baseline.mean,
                    s.baseline.sd,
                    s.baseline.valid_days,
                    MIN_VALID_DAYS,
                    s.baseline.window_start,
                    s.baseline.window_end,
                    ENGINE,
                )
                for s in result.series
            ],
        )
        cur.executemany(
            """
            insert into public.data_gaps (user_id, series_id, metric, day)
            values (%s, %s, %s::public.metric_key, %s) on conflict do nothing
            """,
            [(owner, g.series.series_id, g.series.metric, result.run_day) for g in result.gaps],
        )

    new_findings = 0
    for f in result.findings:
        row = conn.execute(
            """
            insert into public.findings
              (user_id, kind, metrics, direction, magnitude, first_seen, last_seen, persistence,
               payload, engine)
            values (%s, %s, %s::public.metric_key[], %s, %s, %s, %s, 'persistent', %s, %s)
            on conflict (user_id, kind, metrics, first_seen) do update
              set last_seen = excluded.last_seen, direction = excluded.direction,
                  magnitude = excluded.magnitude, payload = excluded.payload, engine = excluded.engine,
                  ended_on = null
            returning id, (xmax = 0)
            """,
            (
                owner,
                f.kind,
                list(f.metrics),
                f.direction,
                f.magnitude,
                f.first_seen,
                f.last_seen,
                Jsonb(_finding_payload(f)),
                ENGINE,
            ),
        ).fetchone()
        if row is None:
            raise RuntimeError("finding_upsert_returned_nothing")
        finding_id, inserted = row
        e = ex.explain(f)
        conn.execute(
            """
            insert into public.explanations
              (finding_id, user_id, text, engine, engine_version, prompt_version, gate_verdict, reference_ids)
            values (%s, %s, %s, %s, %s, null, %s, '{}')
            on conflict (finding_id) do update
              set text = excluded.text, engine_version = excluded.engine_version,
                  gate_verdict = excluded.gate_verdict
            """,
            (finding_id, owner, e.text, e.engine, e.engine_version, e.gate_verdict),
        )
        if inserted:
            new_findings += 1
        # System Map: a single-metric change is a note on that metric's page, "No alert". Only a
        # multi-metric pattern notifies, once, when it is first found.
        if inserted and f.kind == "co_occurrence":
            title, body = ex.notification_for(f)
            conn.execute(
                """
                insert into public.notifications (user_id, finding_id, kind, title, body)
                values (%s, %s, 'health_change', %s, %s)
                """,
                (owner, finding_id, title, body),
            )
    # Open server findings that were not seen on this day have ended: the run broke, the reading
    # returned inside the band, or the metric was folded into a pattern (0023).
    conn.execute(
        """
        update public.findings set ended_on = %s
         where user_id = %s and engine = %s and ended_on is null and last_seen < %s
        """,
        (result.run_day, owner, ENGINE, result.run_day),
    )
    return len(result.findings), new_findings


def process_user(
    conn: psycopg.Connection[Any], user_id: UUID, tz: ZoneInfo, run_day: date, started_at: datetime
) -> RunSummary:
    """Run the engine for one user and one complete local day, in one transaction."""
    owner = str(user_id)
    try:
        with conn.transaction():
            conn.execute(_SCOPE_ROLE)
            conn.execute(_SCOPE_OWNER, (owner,))
            readings = _load_readings(conn, run_day)
            daily, _excluded = aggregate_daily(readings, tz)
            daily = [d for d in daily if d.day <= run_day]
            result = evaluate(daily, run_day)
            total, new = _write(conn, owner, result, daily)
            conn.execute(
                """
                insert into public.processing_runs
                  (user_id, run_day, status, engine_version, findings_count, gaps_count, started_at)
                values (%s, %s, 'succeeded', %s, %s, %s, %s)
                on conflict (user_id, run_day) do update
                  set status = 'succeeded', engine_version = excluded.engine_version,
                      findings_count = excluded.findings_count, gaps_count = excluded.gaps_count,
                      error_code = null, started_at = excluded.started_at, finished_at = now()
                """,
                (owner, run_day, ENGINE_VERSION, total, len(result.gaps), started_at),
            )
    except psycopg.Error as exc:
        logger.warning("run failed (sqlstate=%s)", exc.sqlstate)
        _record_failure(conn, owner, run_day, started_at, f"sqlstate:{exc.sqlstate}")
        raise
    return RunSummary(user_id, run_day, total, new, len(result.gaps))


def _record_failure(
    conn: psycopg.Connection[Any], owner: str, run_day: date, started_at: datetime, code: str
) -> None:
    try:
        with conn.transaction():
            conn.execute(_SCOPE_ROLE)
            conn.execute(_SCOPE_OWNER, (owner,))
            conn.execute(
                """
                insert into public.processing_runs
                  (user_id, run_day, status, engine_version, started_at, error_code)
                values (%s, %s, 'failed', %s, %s, %s)
                on conflict (user_id, run_day) do update
                  set status = 'failed', error_code = excluded.error_code, finished_at = now()
                  where public.processing_runs.status <> 'succeeded'
                """,
                (owner, run_day, ENGINE_VERSION, started_at, code),
            )
    except psycopg.Error as exc:
        logger.warning("could not record failed run (sqlstate=%s)", exc.sqlstate)
