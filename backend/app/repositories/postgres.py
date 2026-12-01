"""PostgreSQL storage for ingested readings (psycopg 3, synchronous pool).

Requires supabase/migrations/0001-0008. The adapter is synchronous and runs in a worker thread
(``asyncio.to_thread``): psycopg's async mode cannot use the Proactor event loop that uvicorn and
the test client use on Windows, and a thread-safe sync pool behaves the same on every platform.

Every transaction starts with::

    set local role vitaliq_ingest;
    select set_config('vitaliq.owner_id', <owner>, true);

so the database role has only INSERT/SELECT on ``readings`` and ``ingest_batches`` and its RLS
policies (0008) confine the transaction to that owner. Both settings are transaction-local and
cannot leak to the next user of a pooled connection.

Nothing in this module logs or raises SQL values, row data, the connection string or the
server's error message (which can contain key values). Failures are reported as a SQLSTATE.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool, PoolTimeout

from app.domain.readings import device_key
from app.repositories.readings import IngestBatch, IngestReading, StorageError, StoreResult

logger = logging.getLogger("vitaliq.storage")

#: Database role the adapter switches to in every transaction (created by 0008).
INGEST_ROLE = "vitaliq_ingest"

#: readings.quality for API-written rows. The API does not assess quality; later processing does.
QUALITY_UNASSESSED = "unassessed"

_SCOPE_ROLE = f"set local role {INGEST_ROLE}"
_SCOPE_OWNER = "select set_config('vitaliq.owner_id', %s, true)"

_INSERT_BATCH = """
insert into public.ingest_batches
  (user_id, batch_id, schema_version, content_sha256, reading_count, received_at)
values (%s, %s, %s, %s, %s, %s)
on conflict (user_id, batch_id) do nothing
returning batch_id
"""

_ACTIVE_CONSENTS = """
select count(distinct provider)
from public.source_consents
where user_id = public.ingest_owner_id() and withdrawn_at is null and provider = any(%s)
"""

_TOUCH_CONNECTION = """
insert into public.connections (user_id, provider, status, last_sync_at)
values (%s, %s, 'connected', now())
on conflict (user_id, provider) do update
  set status = 'connected', last_sync_at = now(), last_error = null
"""

_SELECT_BATCH = """
select content_sha256, reading_count
from public.ingest_batches
where user_id = %s and batch_id = %s
"""

_INSERT_READING = """
insert into public.readings (
  user_id, metric, value, unit, measured_at, started_at, source, device, provenance, quality,
  external_id, origin, device_type, device_manufacturer, device_model, recording_method,
  zone_offset_seconds, measurement_location, detail, stream_key, fingerprint, batch_id,
  ingest_schema
) values (
  %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
  %s, %s, %s, %s, %s, %s,
  %s, %s, %s, %s, %s, %s,
  %s
)
on conflict (user_id, fingerprint, measured_at) do nothing
"""


class Database:
    """Owns the connection pool. Opening never blocks or fails when PostgreSQL is down, so the
    process can start and report liveness while readiness stays unhealthy."""

    def __init__(
        self, conninfo: str, *, max_size: int, timeout_seconds: int, application_name: str = "vitaliq-api"
    ) -> None:
        self._timeout = timeout_seconds
        self.pool = ConnectionPool(
            conninfo,
            min_size=0,
            max_size=max_size,
            open=False,
            timeout=timeout_seconds,
            name="vitaliq-db",
            # Discard connections that died while idle (database restart, network drop).
            check=ConnectionPool.check_connection,
            kwargs={
                "connect_timeout": timeout_seconds,
                "application_name": application_name,
                # Server-side prepared statements break behind transaction-mode poolers
                # (Supabase Supavisor / PgBouncer). Never prepare.
                "prepare_threshold": None,
                # Transactions are explicit (conn.transaction()), never implicit.
                "autocommit": True,
            },
        )

    def open(self) -> None:
        self.pool.open(wait=False)

    def close(self) -> None:
        self.pool.close()

    def ping(self) -> str | None:
        """None when the database answers and the ingestion schema/role are usable, else a short code."""
        try:
            with self.pool.connection(timeout=self._timeout) as conn, conn.transaction(force_rollback=True):
                conn.execute("select 1")
                try:
                    conn.execute(_SCOPE_ROLE)
                    conn.execute("select 1 from public.ingest_batches limit 0")
                except psycopg.Error as exc:
                    logger.warning("readiness: ingestion schema or role unusable (sqlstate=%s)", exc.sqlstate)
                    return "database_not_migrated_or_role_missing"
        except PoolTimeout:
            return "database_unreachable"
        except psycopg.Error as exc:
            logger.warning("readiness: database error (sqlstate=%s)", exc.sqlstate)
            return "database_unreachable"
        return None

    async def aping(self) -> str | None:
        return await asyncio.to_thread(self.ping)


def _reading_row(owner: str, batch: IngestBatch, r: IngestReading) -> tuple[Any, ...]:
    has_device = any(v is not None for v in (r.device_type, r.device_manufacturer, r.device_model))
    location = r.detail.get("measurement_location")
    return (
        owner,
        r.metric,
        r.value,
        r.unit,
        r.end,  # measured_at: readings are dated by their end instant (0002).
        r.start,
        r.source,
        device_key(r.device_type, r.device_manufacturer, r.device_model, present=True)
        if has_device
        else None,
        r.provenance,
        QUALITY_UNASSESSED,
        r.external_id,
        r.origin,
        r.device_type,
        r.device_manufacturer,
        r.device_model,
        r.recording_method,
        r.zone_offset_seconds,
        location if isinstance(location, str) else None,
        Jsonb(r.detail),
        r.stream_key,
        bytes.fromhex(r.fingerprint),
        batch.batch_id,
        batch.schema_version,
    )


class PostgresReadingRepository:
    """``ReadingRepository`` backed by PostgreSQL. Idempotency lives in the database:
    the ``(user_id, batch_id)`` primary key of ``ingest_batches`` plus one transaction per batch."""

    def __init__(self, database: Database) -> None:
        self._db = database

    async def store_batch(self, batch: IngestBatch) -> StoreResult:
        return await asyncio.to_thread(self.store_batch_sync, batch)

    def store_batch_sync(self, batch: IngestBatch) -> StoreResult:
        owner = str(batch.owner_id)
        try:
            with self._db.pool.connection() as conn, conn.transaction():
                conn.execute(_SCOPE_ROLE)
                conn.execute(_SCOPE_OWNER, (owner,))
                # Consent first (0017): every source in the batch needs an active grant.
                sources = sorted({r.source for r in batch.readings})
                consented = conn.execute(_ACTIVE_CONSENTS, (sources,)).fetchone()
                if consented is None or int(consented[0]) != len(sources):
                    return StoreResult("consent_required", 0)
                # The batch row is written first. A concurrent request with the same key blocks on
                # the primary key until this transaction ends, then sees the committed row.
                created = conn.execute(
                    _INSERT_BATCH,
                    (
                        owner,
                        batch.batch_id,
                        batch.schema_version,
                        batch.content_sha256,
                        len(batch.readings),
                        batch.received_at,
                    ),
                ).fetchone()
                if created is None:
                    existing = conn.execute(_SELECT_BATCH, (owner, batch.batch_id)).fetchone()
                    if existing is None:  # Not visible to this owner: cannot happen under the PK.
                        raise StorageError("batch_lookup_failed")
                    stored_hash, stored_count = existing
                    if stored_hash == batch.content_sha256:
                        return StoreResult("replayed", int(stored_count))
                    return StoreResult("conflict", 0)

                # Insert in fingerprint order so two overlapping batches always take row locks in
                # the same order and cannot deadlock each other.
                rows = [
                    _reading_row(owner, batch, r) for r in sorted(batch.readings, key=lambda r: r.fingerprint)
                ]
                with conn.cursor() as cur:
                    cur.executemany(_INSERT_READING, rows)
                    # FR-23: when each source last synced.
                    cur.executemany(_TOUCH_CONNECTION, [(owner, s) for s in sources])
                return StoreResult("created", len(batch.readings))
        except PoolTimeout:
            logger.warning("storage unavailable: no database connection")
            raise StorageError("database_unreachable") from None
        except psycopg.Error as exc:
            # The message and detail can contain row values; only the SQLSTATE is reported.
            logger.warning("storage failure (sqlstate=%s, %s)", exc.sqlstate, type(exc).__name__)
            raise StorageError(f"database_error:{exc.sqlstate}") from None


#: A database refusal raised on purpose by a VITALIQ function (``raise exception '<code>' using
#: errcode = 'P0001'``). Its message is a fixed code, never row data, so it may be returned.
REFUSAL_SQLSTATE = "P0001"


class OperationRefused(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def run_as_owner(database: Database, role: str, owner_id: Any, work: Any, *, log: logging.Logger) -> Any:
    """One transaction as capability ``role`` with the owner pinned from the verified JWT. Both
    settings are transaction-local, so the pooled connection is returned bare. A deliberate
    refusal (SQLSTATE P0001) becomes ``OperationRefused``; any other failure ``StorageError`` with
    only the SQLSTATE (messages can contain row values)."""
    try:
        with database.pool.connection() as conn, conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
            cur.execute(f"set local role {role}")
            cur.execute("select set_config('vitaliq.owner_id', %s, true)", (str(owner_id),))
            return work(cur)
    except PoolTimeout:
        raise StorageError("database_unreachable") from None
    except psycopg.Error as exc:
        if exc.sqlstate == REFUSAL_SQLSTATE and exc.diag.message_primary:
            raise OperationRefused(exc.diag.message_primary) from None
        log.warning("%s query failed (sqlstate=%s)", role, exc.sqlstate)
        raise StorageError(f"database_error:{exc.sqlstate}") from None
