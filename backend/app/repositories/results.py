"""Server results for the authenticated person: findings, explanations, notifications, last run,
and per-stream daily history for the charts (0025).

Every call is one transaction as ``vitaliq_results`` (migration 0024) with the owner pinned from
the verified JWT, so RLS limits every row to that person whatever the SQL says. Nothing here
computes or relabels anything: it returns what the nightly worker stored.

A finding is ``alert: true`` only for a multi-metric pattern (``co_occurrence``); a single-metric
``persistence`` finding is an informational note on that metric's page and never an alert
(System Map). ``rules`` echoes the engine parameters stored with the finding (rule version and
the provisional band) so a client can show exactly what the finding was judged against.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date, datetime
from typing import Any
from uuid import UUID

import psycopg

from app.processing.engine import ENGINE
from app.repositories.postgres import Database, run_as_owner

logger = logging.getLogger("vitaliq.results")

MAX_FINDINGS = 50
MAX_NOTIFICATIONS = 50
#: Same cap the app used when it read the table directly (90 days x many streams).
MAX_HISTORY_ROWS = 5000

#: The stored engine parameters a client may see (no evidence values; those stay in the export).
_RULE_KEYS = (
    "engine",
    "engine_version",
    "band_z",
    "band_rule",
    "sd_method",
    "baseline_days",
    "min_valid_days",
    "persistence_days",
    "pattern_min_metrics",
    "band_z_status",
)

_FINDINGS_SQL = """
select f.id, f.kind, f.metrics::text[] as metrics, f.direction, f.magnitude, f.first_seen,
       f.last_seen, f.ended_on, f.payload -> 'parameters' as parameters,
       e.text as explanation, e.gate_verdict, e.engine as explanation_engine
  from public.findings f
  left join public.explanations e on e.finding_id = f.id
 where f.engine = %s
 order by (f.ended_on is null) desc, f.last_seen desc, f.first_seen desc
 limit %s
"""

_LAST_RUN_SQL = """
select run_day, finished_at, engine_version from public.processing_runs
 where status = 'succeeded' order by run_day desc limit 1
"""

_NOTIFICATIONS_SQL = """
select id, kind, title, body, created_at, read_at, finding_id from public.notifications
 order by created_at desc limit %s
"""


def _iso(v: Any) -> Any:
    return v.isoformat() if isinstance(v, datetime | date) else v


class ResultsRepository:
    def __init__(self, database: Database) -> None:
        self._db = database

    def _run(self, owner_id: UUID, work: Any) -> Any:
        return run_as_owner(self._db, "vitaliq_results", owner_id, work, log=logger)

    # ------------------------------------------------------------------ findings

    def findings_sync(self, owner_id: UUID) -> dict[str, Any]:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> dict[str, Any]:
            cur.execute(_FINDINGS_SQL, (ENGINE, MAX_FINDINGS))
            rows = cur.fetchall()
            cur.execute(_LAST_RUN_SQL)
            run = cur.fetchone()
            return {
                "findings": [self._finding(r) for r in rows],
                "last_run": None
                if run is None
                else {
                    "run_day": _iso(run["run_day"]),
                    "finished_at": _iso(run["finished_at"]),
                    "engine_version": run["engine_version"],
                },
            }

        result: dict[str, Any] = self._run(owner_id, work)
        return result

    @staticmethod
    def _finding(r: dict[str, Any]) -> dict[str, Any]:
        params = r["parameters"] if isinstance(r["parameters"], dict) else {}
        verdict = r["gate_verdict"]
        return {
            "id": str(r["id"]),
            "kind": r["kind"],
            "alert": r["kind"] == "co_occurrence",
            "metrics": list(r["metrics"] or []),
            "direction": r["direction"],
            "magnitude": r["magnitude"],
            "first_seen": _iso(r["first_seen"]),
            "last_seen": _iso(r["last_seen"]),
            "ended_on": _iso(r["ended_on"]),
            "status": "ended" if r["ended_on"] is not None else "active",
            # Withheld text is replaced by the gate's fixed safe text, which is what is stored.
            "explanation": None
            if verdict is None
            else {"text": r["explanation"], "gate_verdict": verdict, "engine": r["explanation_engine"]},
            "rules": {k: params[k] for k in _RULE_KEYS if k in params},
        }

    async def findings(self, owner_id: UUID) -> dict[str, Any]:
        return await asyncio.to_thread(self.findings_sync, owner_id)

    # ------------------------------------------------------------------ notifications

    def notifications_sync(self, owner_id: UUID) -> list[dict[str, Any]]:
        def work(cur: psycopg.Cursor[dict[str, Any]]) -> list[dict[str, Any]]:
            cur.execute(_NOTIFICATIONS_SQL, (MAX_NOTIFICATIONS,))
            return [
                {
                    "id": str(r["id"]),
                    "kind": r["kind"],
                    "title": r["title"],
                    "body": r["body"],
                    "created_at": _iso(r["created_at"]),
                    "read_at": _iso(r["read_at"]),
                    "finding_id": str(r["finding_id"]) if r["finding_id"] else None,
                }
                for r in cur.fetchall()
            ]

        result: list[dict[str, Any]] = self._run(owner_id, work)
        return result

    async def notifications(self, owner_id: UUID) -> list[dict[str, Any]]:
        return await asyncio.to_thread(self.notifications_sync, owner_id)

    def mark_read_sync(self, owner_id: UUID, notification_id: UUID) -> bool:
        """True when the caller owns the notification (already-read counts). Another person's id
        is indistinguishable from an unknown id."""

        def work(cur: psycopg.Cursor[dict[str, Any]]) -> bool:
            cur.execute(
                "update public.notifications set read_at = coalesce(read_at, now())"
                " where id = %s returning id",
                (notification_id,),
            )
            return cur.fetchone() is not None

        result: bool = self._run(owner_id, work)
        return result

    async def mark_read(self, owner_id: UUID, notification_id: UUID) -> bool:
        return await asyncio.to_thread(self.mark_read_sync, owner_id, notification_id)

    # ------------------------------------------------------------------ daily history (0025)

    def history_sync(self, owner_id: UUID, start: date, end: date, metric: str | None) -> dict[str, Any]:
        """Per-stream daily values with ``start <= day <= end``, oldest first, in exactly the row
        shape the app's chart grouping (``groupStreamHistory``) has always consumed. Days without a
        value are simply absent; the client lays rows onto the window and leaves gaps empty."""

        def work(cur: psycopg.Cursor[dict[str, Any]]) -> dict[str, Any]:
            cur.execute(
                """
                select series_id, stream_key, metric::text as metric, basis, day, value, unit
                  from public.daily_stream_metrics
                 where day between %s and %s and (%s::text is null or metric::text = %s::text)
                 order by day, series_id
                 limit %s
                """,
                (start, end, metric, metric, MAX_HISTORY_ROWS + 1),
            )
            rows = cur.fetchall()
            return {
                "from": start.isoformat(),
                "to": end.isoformat(),
                "metric": metric,
                "truncated": len(rows) > MAX_HISTORY_ROWS,
                "rows": [{**r, "day": r["day"].isoformat()} for r in rows[:MAX_HISTORY_ROWS]],
            }

        result: dict[str, Any] = self._run(owner_id, work)
        return result

    async def history(self, owner_id: UUID, start: date, end: date, metric: str | None) -> dict[str, Any]:
        return await asyncio.to_thread(self.history_sync, owner_id, start, end, metric)
