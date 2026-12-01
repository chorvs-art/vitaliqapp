"""PostgresReadingRepository against a real, disposable PostgreSQL. TEST-ONLY synthetic fixtures.

Holds the adapter to the same contract as tests/test_repository_contract.py (the in-memory fake),
plus what only a database can show: persisted columns, constraints, rollback, concurrency, RLS.
"""

from __future__ import annotations

import threading
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import psycopg
import pytest

from app.repositories.postgres import PostgresReadingRepository
from app.repositories.readings import IngestBatch, StorageError, StoreResult
from app.schemas.ingestion import ReadingBatchV1
from app.services.ingestion import IngestionService
from tests.conftest import USER_A, USER_B, fixture_batch, fixture_reading
from tests.postgres.conftest import LEGACY_ROWS, LEGACY_USER, UNPROVISIONED_USER

NOW = datetime(2026, 11, 30, tzinfo=UTC)
SERVICE = IngestionService(None, environment="test", clock=lambda: NOW)

RING = {"type": 4, "manufacturer": "TestFixtureCo", "model": "Fixture Ring"}
SKIN = {"metric": "skinTemperature", "value": 0.1, "unit": "°C change from device baseline"}


def prepared(owner: uuid.UUID, *readings: dict[str, Any], batch_id: uuid.UUID | None = None) -> IngestBatch:
    body = fixture_batch(*readings, batch_id=batch_id or uuid.uuid4())
    return SERVICE.prepare(owner, ReadingBatchV1.model_validate(body))


def count(admin: psycopg.Connection, table: str, owner: uuid.UUID, batch_id: uuid.UUID | None = None) -> int:
    query = f"select count(*) from public.{table} where user_id = %s"  # noqa: S608 - fixed table names
    params: tuple[Any, ...] = (owner,)
    if batch_id is not None:
        query += " and batch_id = %s"
        params += (batch_id,)
    row = admin.execute(query, params).fetchone()
    assert row is not None
    return int(row[0])


# ------------------------------------------------------------------ contract


def test_contract_created_replayed_conflict_other_owner(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    batch_id = uuid.uuid4()
    store = pg_repository.store_batch_sync

    assert store(prepared(USER_A, fixture_reading(), batch_id=batch_id)) == StoreResult("created", 1)
    assert store(prepared(USER_A, fixture_reading(), batch_id=batch_id)) == StoreResult("replayed", 1)
    assert store(prepared(USER_A, fixture_reading(value=99.0), batch_id=batch_id)).outcome == "conflict"
    assert store(prepared(USER_B, fixture_reading(value=70.0), batch_id=batch_id)) == StoreResult(
        "created", 1
    )

    assert count(admin, "readings", USER_A) == 1
    assert count(admin, "readings", USER_B) == 1
    value = admin.execute("select value from public.readings where user_id = %s", (USER_A,)).fetchone()
    assert value == (61.0,)  # the conflicting batch changed nothing


def test_async_entry_point(pg_repository: PostgresReadingRepository) -> None:
    import asyncio

    result = asyncio.run(pg_repository.store_batch(prepared(USER_A, fixture_reading())))
    assert result.outcome == "created"


# ------------------------------------------------------------------ persisted shape


def test_persists_every_contract_field(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    batch = prepared(
        USER_A,
        fixture_reading(
            **SKIN,
            start="2026-11-20T06:30:00+08:00",
            end="2026-11-20T06:30:00+08:00",
            provenance="unknown",
            external_id="hc-record-1",
            detail={"representation": "delta", "baseline_celsius": 33.1, "measurement_location": "Wrist"},
        ),
        fixture_reading(value=None),
    )
    assert pg_repository.store_batch_sync(batch).outcome == "created"
    rows = admin.execute(
        """select metric, value, unit, measured_at, started_at, source, device, provenance, quality,
                  external_id, origin, device_type, device_manufacturer, device_model, recording_method,
                  zone_offset_seconds, measurement_location, detail, stream_key, fingerprint, batch_id,
                  ingest_schema, user_id
           from public.readings where user_id = %s order by metric""",
        (USER_A,),
    ).fetchall()
    assert len(rows) == 2
    rhr, skin = rows
    assert rhr[1] is None  # missing stays NULL, never 0
    (metric, value, unit, measured_at, started_at, source, device, provenance, quality, external_id, origin,
     device_type, manufacturer, model, method, offset, location, detail, stream_key, fingerprint, batch_id,
     schema, owner) = skin  # fmt: skip
    expected = next(r for r in batch.readings if r.metric == "skinTemperature")
    assert (metric, value, unit) == ("skinTemperature", 0.1, "°C change from device baseline")
    assert measured_at == datetime(2026, 11, 19, 22, 30, tzinfo=UTC) == started_at
    assert (source, provenance, quality) == ("health_connect", "unknown", "unassessed")
    assert device == "1/TestFixtureCo/Fixture Watch"
    assert (external_id, origin) == ("hc-record-1", "test-fixture.vitaliq.wearable")
    assert (device_type, manufacturer, model, method, offset) == (
        1,
        "TestFixtureCo",
        "Fixture Watch",
        2,
        28800,
    )
    assert location == "Wrist"
    assert detail == {"representation": "delta", "baseline_celsius": 33.1, "measurement_location": "Wrist"}
    assert stream_key == expected.stream_key and stream_key.endswith(
        "|unknown|test-fixture.vitaliq.wearable|1/TestFixtureCo/Fixture Watch|Wrist"
    )
    assert bytes(fingerprint).hex() == expected.fingerprint
    assert (batch_id, schema, owner) == (batch.batch_id, "vitaliq.health-readings.v1", USER_A)

    stored_batch = admin.execute(
        "select schema_version, content_sha256, reading_count from public.ingest_batches where user_id = %s",
        (USER_A,),
    ).fetchone()
    assert stored_batch == ("vitaliq.health-readings.v1", batch.content_sha256, 2)


def test_distinct_streams_at_the_same_instant_are_all_kept(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    # Under 0002's readings_dedup_idx (user, metric, source, measured_at) these would collapse.
    batch = prepared(
        USER_A,
        fixture_reading(),
        fixture_reading(device=RING),
        fixture_reading(origin="test-fixture.vitaliq.other-app"),
        fixture_reading(provenance="unknown"),
        fixture_reading(**SKIN, detail={"representation": "delta", "measurement_location": "Wrist"}),
        fixture_reading(**SKIN, detail={"representation": "delta", "measurement_location": "Finger"}),
    )
    assert pg_repository.store_batch_sync(batch).outcome == "created"
    keys = admin.execute("select stream_key from public.readings where user_id = %s", (USER_A,)).fetchall()
    assert len({k for (k,) in keys}) == 6


# ------------------------------------------------------------------ duplicates and identity


def test_overlapping_batches_do_not_duplicate_readings(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    first = prepared(USER_A, fixture_reading())
    later = prepared(
        USER_A, fixture_reading(), fixture_reading(start="2026-11-21T06:30:00Z", end="2026-11-21T06:30:00Z")
    )
    assert pg_repository.store_batch_sync(first).outcome == "created"
    assert pg_repository.store_batch_sync(later) == StoreResult("created", 2)
    assert count(admin, "readings", USER_A) == 2
    assert count(admin, "readings", USER_A, first.batch_id) == 1  # the shared reading keeps its first batch


def test_duplicate_readings_inside_one_batch_are_stored_once(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    # The service rejects this; the database must still not duplicate if it were bypassed.
    batch = prepared(USER_A, fixture_reading())
    doubled = replace(batch, readings=batch.readings * 2)
    assert pg_repository.store_batch_sync(doubled).outcome == "created"
    assert count(admin, "readings", USER_A) == 1


def test_same_reading_for_two_users_is_two_rows(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    pg_repository.store_batch_sync(prepared(USER_A, fixture_reading()))
    pg_repository.store_batch_sync(prepared(USER_B, fixture_reading()))
    assert count(admin, "readings", USER_A) == count(admin, "readings", USER_B) == 1


# ------------------------------------------------------------------ atomicity


def test_failed_insert_leaves_no_partial_batch(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    batch = prepared(
        USER_A, fixture_reading(), fixture_reading(start="2026-11-21T06:30:00Z", end="2026-11-21T06:30:00Z")
    )
    # 1990 has no readings partition, so the second insert fails after the batch row and the
    # first reading were written inside the transaction.
    ancient = datetime(1990, 1, 1, tzinfo=UTC)
    broken = replace(
        batch, readings=(batch.readings[0], replace(batch.readings[1], start=ancient, end=ancient))
    )
    with pytest.raises(StorageError) as info:
        pg_repository.store_batch_sync(broken)
    assert str(info.value) == "database_error:23514"
    assert count(admin, "ingest_batches", USER_A) == 0
    assert count(admin, "readings", USER_A) == 0
    # The same batch id is still free afterwards.
    assert pg_repository.store_batch_sync(batch).outcome == "created"


def test_owner_without_profile_stores_nothing(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    # Without a profile there can be no consent (0017), so the batch is refused before the
    # foreign key is reached. Either way nothing is written.
    result = pg_repository.store_batch_sync(prepared(UNPROVISIONED_USER, fixture_reading()))
    assert result.outcome == "consent_required"
    assert count(admin, "ingest_batches", UNPROVISIONED_USER) == 0


# ------------------------------------------------------------------ concurrency


def _concurrently(n: int, fn: Callable[[int], StoreResult]) -> list[StoreResult]:
    barrier = threading.Barrier(n)

    def run(i: int) -> StoreResult:
        barrier.wait()
        return fn(i)

    with ThreadPoolExecutor(max_workers=n) as pool:
        return list(pool.map(run, range(n)))


def test_concurrent_replays_store_exactly_once(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    batch_id = uuid.uuid4()
    readings = [fixture_reading(start=f"2026-11-{d:02d}T06:30:00Z", end=f"2026-11-{d:02d}T06:30:00Z") for d in
                range(1, 21)]  # fmt: skip
    batch = prepared(USER_A, *readings, batch_id=batch_id)
    results = _concurrently(10, lambda _: pg_repository.store_batch_sync(batch))
    outcomes = sorted(r.outcome for r in results)
    assert outcomes == ["created"] + ["replayed"] * 9
    assert all(r.stored_count == 20 for r in results)
    assert count(admin, "readings", USER_A) == 20
    assert count(admin, "ingest_batches", USER_A) == 1


def test_concurrent_conflicting_content_has_one_winner(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    batch_id = uuid.uuid4()
    variants = [prepared(USER_A, fixture_reading(value=60.0 + i), batch_id=batch_id) for i in range(8)]
    results = _concurrently(8, lambda i: pg_repository.store_batch_sync(variants[i]))
    assert sorted(r.outcome for r in results) == ["conflict"] * 7 + ["created"]
    assert count(admin, "readings", USER_A) == 1


def test_concurrent_overlapping_batches_do_not_deadlock(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    shared = [fixture_reading(start=f"2026-11-{d:02d}T06:30:00Z", end=f"2026-11-{d:02d}T06:30:00Z") for d in
              range(1, 26)]  # fmt: skip
    batches = [prepared(USER_A, *(shared if i % 2 else list(reversed(shared)))) for i in range(6)]
    results = _concurrently(6, lambda i: pg_repository.store_batch_sync(batches[i]))
    assert all(r.outcome == "created" for r in results)
    assert count(admin, "readings", USER_A) == 25


# ------------------------------------------------------------------ database-level isolation


def _as_ingest(conn: psycopg.Connection, owner: uuid.UUID | None) -> None:
    conn.execute("set local role vitaliq_ingest")
    if owner is not None:
        conn.execute("select set_config('vitaliq.owner_id', %s, true)", (str(owner),))


def test_rls_confines_the_api_role_to_one_owner(
    pg_repository: PostgresReadingRepository, pg_api_url: str
) -> None:
    pg_repository.store_batch_sync(prepared(USER_A, fixture_reading()))
    pg_repository.store_batch_sync(prepared(USER_B, fixture_reading()))
    with psycopg.connect(pg_api_url, autocommit=True) as conn:
        with conn.transaction(force_rollback=True):
            _as_ingest(conn, USER_A)
            seen = conn.execute("select distinct user_id from public.readings").fetchall()
            assert seen == [(USER_A,)]
            batches = conn.execute("select distinct user_id from public.ingest_batches").fetchall()
            assert batches == [(USER_A,)]
        with conn.transaction(force_rollback=True):
            _as_ingest(conn, None)  # no owner named: nothing is visible
            assert conn.execute("select count(*) from public.readings").fetchone() == (0,)
            assert conn.execute("select count(*) from public.ingest_batches").fetchone() == (0,)


def test_rls_blocks_writing_for_another_owner(pg_api_url: str) -> None:
    with (
        psycopg.connect(pg_api_url, autocommit=True) as conn,
        pytest.raises(psycopg.errors.InsufficientPrivilege),
        conn.transaction(),
    ):
        _as_ingest(conn, USER_A)
        conn.execute(
            "insert into public.ingest_batches (user_id, batch_id, schema_version, content_sha256,"
            " reading_count, received_at) values (%s, %s, 'v', %s, 1, now())",
            (USER_B, uuid.uuid4(), "0" * 64),
        )


@pytest.mark.parametrize(
    "statement",
    [
        "update public.readings set value = 0",
        "delete from public.readings",
        "delete from public.ingest_batches",
        "select count(*) from public.profiles",
        "select count(*) from public.findings",
    ],
)
def test_api_role_has_no_other_privileges(pg_api_url: str, statement: str) -> None:
    with (
        psycopg.connect(pg_api_url, autocommit=True) as conn,
        pytest.raises(psycopg.errors.InsufficientPrivilege),
        conn.transaction(),
    ):
        _as_ingest(conn, USER_A)
        conn.execute(statement)


def test_login_role_alone_has_no_table_access(pg_api_url: str) -> None:
    # NOINHERIT: without SET ROLE vitaliq_ingest the login role can touch nothing.
    with (
        psycopg.connect(pg_api_url, autocommit=True) as conn,
        pytest.raises(psycopg.errors.InsufficientPrivilege),
    ):
        conn.execute("select count(*) from public.readings")


# ------------------------------------------------------------------ constraints


def test_api_rows_must_carry_full_identity(admin: psycopg.Connection) -> None:
    batch_id = uuid.uuid4()
    admin.execute(
        "insert into public.ingest_batches (user_id, batch_id, schema_version, content_sha256, reading_count,"
        " received_at) values (%s, %s, 'v', %s, 1, now())",
        (USER_A, batch_id, "0" * 64),
    )
    with pytest.raises(psycopg.errors.CheckViolation):
        admin.execute(
            "insert into public.readings (user_id, metric, value, unit, measured_at, source, provenance,"
            " quality, batch_id, ingest_schema) values (%s, 'restingHeartRate', 60, 'bpm',"
            " '2026-11-20T06:30:00Z', 'health_connect', 'wearable', 'unassessed', %s, 'v1')",
            (USER_A, batch_id),
        )


def test_phone_provenance_is_steps_only_in_the_table(admin: psycopg.Connection) -> None:
    # 0022: the table itself refuses a phone-origin reading on any metric but steps.
    insert = (
        "insert into public.readings (user_id, metric, value, unit, measured_at, source, provenance,"
        " quality) values (%s, %s, %s, %s, '2026-11-20T06:30:00Z', 'health_connect', %s, 'unassessed')"
    )
    admin.execute(insert, (USER_A, "steps", 40, "steps", "phone"))
    for metric, unit in (("restingHeartRate", "bpm"), ("sleepSession", "min")):
        with pytest.raises(psycopg.errors.CheckViolation):
            admin.execute(insert, (USER_A, metric, 60, unit, "phone"))
    with pytest.raises(psycopg.errors.CheckViolation):
        admin.execute(insert, (USER_A, "steps", 40, "steps", "pedometer"))


def test_api_stores_phone_steps_with_their_provenance(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    reading = fixture_reading(
        metric="steps",
        value=40.0,
        unit="steps",
        end="2026-11-20T06:31:00Z",
        origin="android",
        device=None,
        provenance="phone",
    )
    pg_repository.store_batch_sync(prepared(USER_A, reading))
    row = admin.execute(
        "select provenance, stream_key from public.readings where user_id = %s", (USER_A,)
    ).fetchone()
    assert row is not None
    assert row[0] == "phone"
    assert "|phone|android|" in row[1]


def test_batch_hash_and_size_constraints(admin: psycopg.Connection) -> None:
    for sha, n in (("not-a-hash", 1), ("0" * 64, 0), ("0" * 64, 501)):
        with pytest.raises(psycopg.errors.CheckViolation):
            admin.execute(
                "insert into public.ingest_batches (user_id, batch_id, schema_version, content_sha256,"
                " reading_count, received_at) values (%s, %s, 'v', %s, %s, now())",
                (USER_A, uuid.uuid4(), sha, n),
            )


def test_reading_batch_must_belong_to_same_user(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    batch = prepared(USER_A, fixture_reading())
    pg_repository.store_batch_sync(batch)
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        admin.execute(
            "insert into public.readings (user_id, metric, value, unit, measured_at, source, batch_id)"
            " values (%s, 'restingHeartRate', 60, 'bpm', '2026-11-20T06:31:00Z', 'health_connect', %s)",
            (USER_B, batch.batch_id),
        )


# ------------------------------------------------------------------ migration effects


def test_legacy_rows_survive_reconciliation(admin: psycopg.Connection) -> None:
    rows = admin.execute(
        "select metric, value, unit, measured_at, source, device, provenance, quality,"
        " stream_key, fingerprint, batch_id, ingest_schema, origin, detail"
        " from public.readings where user_id = %s order by measured_at",
        (LEGACY_USER,),
    ).fetchall()
    assert [r[:7] for r in rows] == [tuple(r) for r in LEGACY_ROWS]
    assert all(r[7] == "ok" for r in rows)  # quality untouched
    assert all(v is None for r in rows for v in r[8:])  # nothing back-filled or guessed


def test_old_merging_index_is_replaced(admin: psycopg.Connection) -> None:
    names = {
        n
        for (n,) in admin.execute("select indexname from pg_indexes where tablename = 'readings'").fetchall()
    }
    assert "readings_dedup_idx" not in names
    assert {"readings_fingerprint_uidx", "readings_user_stream_idx", "readings_user_batch_idx"} <= names


def test_downsampling_is_suspended(admin: psycopg.Connection) -> None:
    before = admin.execute("select count(*) from public.readings").fetchone()
    assert admin.execute("select public.downsample_old_readings()").fetchone() == (0,)
    assert admin.execute("select count(*) from public.readings").fetchone() == before


def test_ingest_batches_are_not_exposed_to_app_roles(admin: psycopg.Connection) -> None:
    grants = admin.execute(
        "select grantee, privilege_type from information_schema.role_table_grants"
        " where table_schema = 'public' and table_name = 'ingest_batches'"
        " and grantee in ('anon', 'authenticated')"
    ).fetchall()
    assert grants == []
    rls = admin.execute("select relrowsecurity from pg_class where oid = 'public.ingest_batches'::regclass")
    assert rls.fetchone() == (True,)
