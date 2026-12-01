"""Export of everything the server holds about one person (FR-19, NFR-13, migration 0018).

One read-only transaction as ``vitaliq_export`` with the owner pinned: RLS limits every query to
that owner's rows, whatever the SQL says. ``begin_export()`` is called first; it records the export
in the audit log and enforces the per-account limit. Values are returned as stored: nothing is
recomputed, relabelled or merged. Device push tokens are listed without the token itself.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date, datetime
from typing import Any
from uuid import UUID

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import PoolTimeout

from app.repositories.postgres import Database
from app.repositories.readings import StorageError

logger = logging.getLogger("vitaliq.export")

EXPORT_FORMAT = "vitaliq.account-export.v1"

#: Section name -> query. Every query also passes through the owner-pinned RLS policies of 0018.
_SECTIONS: dict[str, str] = {
    "profile": "select id, email, timezone, created_at from public.profiles",
    "preferences": "select * from public.preferences",
    "consents": "select provider, metrics::text[] as metrics, purpose_version, granted_at, withdrawn_at"
    " from public.source_consents order by granted_at",
    "connections": "select provider, status, last_sync_at, created_at from public.connections",
    "devices": "select platform, created_at, last_seen from public.push_tokens",
    "upload_batches": "select batch_id, schema_version, reading_count, received_at"
    " from public.ingest_batches order by received_at",
    "readings": "select metric::text as metric, value, unit, started_at, measured_at, zone_offset_seconds,"
    " source, provenance, quality, origin, device_type, device_manufacturer, device_model,"
    " recording_method, measurement_location, detail, stream_key, batch_id"
    " from public.readings order by measured_at",
    "daily_values": "select series_id, stream_key, metric::text as metric, basis, day, value, unit,"
    " sample_count from public.daily_stream_metrics order by day, series_id",
    "baselines": "select stream_id, metric::text as metric, basis, unit, status, method, mean, sd,"
    " median, mad, valid_days, required_days, window_start, window_end, computed_at"
    " from public.baselines",
    "findings": "select f.id, f.kind, f.metrics::text[] as metrics, f.direction, f.magnitude,"
    " f.first_seen, f.last_seen, f.engine, f.payload, e.text as explanation, e.gate_verdict"
    " from public.findings f left join public.explanations e on e.finding_id = f.id"
    " order by f.first_seen",
    "notifications": "select kind, title, body, created_at, sent_at, read_at, delivery"
    " from public.notifications order by created_at",
    "processing_runs": "select run_day, status, engine_version, findings_count, gaps_count"
    " from public.processing_runs order by run_day",
    "data_gaps": "select series_id, metric::text as metric, day from public.data_gaps order by day",
    "sharing": "select owner_id, viewer_id, metrics::text[] as metrics, granted_at, revoked_at"
    " from public.shares order by granted_at",
    "invites": "select metrics::text[] as metrics, created_at, expires_at, used_at, revoked_at"
    " from public.invites order by created_at",
    "deletion_request": "select requested_at, purge_after, cancelled_at from public.deletion_requests",
    "audit_log": "select action, at, (actor_id = public.ingest_owner_id()) as by_you"
    " from public.audit_log order by at",
}


def _plain(value: Any) -> Any:
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_plain(v) for v in value]
    return value


class ExportRepository:
    def __init__(self, database: Database) -> None:
        self._db = database

    async def export(self, owner_id: UUID) -> dict[str, Any] | None:
        return await asyncio.to_thread(self.export_sync, owner_id)

    def export_sync(self, owner_id: UUID) -> dict[str, Any] | None:
        """The export, or None when the per-account limit is reached (nothing is read)."""
        owner = str(owner_id)
        try:
            with (
                self._db.pool.connection() as conn,
                conn.transaction(),
                conn.cursor(row_factory=dict_row) as cur,
            ):
                cur.execute("set local role vitaliq_export")
                cur.execute("select set_config('vitaliq.owner_id', %s, true)", (owner,))
                cur.execute("select public.begin_export() as allowed")
                allowed = cur.fetchone()
                if not allowed or not allowed["allowed"]:
                    return None
                cur.execute("select now() as at")
                at = cur.fetchone()
                out: dict[str, Any] = {
                    "format": EXPORT_FORMAT,
                    "exported_at": _plain(at["at"]) if at else None,
                    "note": "Everything the VITALIQ server holds about your account. Values are as "
                    "stored. Readings older than 90 days are kept as hourly values.",
                }
                for name, query in _SECTIONS.items():
                    cur.execute(query)
                    out[name] = [_plain(row) for row in cur.fetchall()]
                return out
        except PoolTimeout:
            raise StorageError("database_unreachable") from None
        except psycopg.Error as exc:
            logger.warning("export failed (sqlstate=%s)", exc.sqlstate)
            raise StorageError(f"database_error:{exc.sqlstate}") from None
