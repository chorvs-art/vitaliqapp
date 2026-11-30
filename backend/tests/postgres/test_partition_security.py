"""Migrations 0009-0011 against a real, disposable PostgreSQL. TEST-ONLY synthetic fixtures.

Every check runs real statements as the real roles (`anon`, `authenticated` with JWT claims as
PostgREST sets them, `vitaliq_ingest` as the API sets it) so PostgreSQL's own privilege and RLS
machinery decides the outcome. The shim installs Supabase-style default privileges, so client
roles start with full access to every partition - the worst case these migrations must fix.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import psycopg
import pytest
from psycopg import sql

from app.repositories.postgres import PostgresReadingRepository
from app.schemas.ingestion import ReadingBatchV1
from app.services.ingestion import IngestionService
from tests.conftest import USER_A, USER_B, fixture_batch, fixture_reading
from tests.postgres.conftest import EFFECTIVE_PRIVILEGES_SQL, MIGRATIONS, PRIVILEGES_BEFORE

SERVICE = IngestionService(None, environment="test", clock=lambda: datetime(2031, 12, 31, tzinfo=UTC))
MERGING_KEY = "manual review"


def store(repo: PostgresReadingRepository, owner: uuid.UUID, day: str = "2026-11-20") -> str:
    reading = fixture_reading(start=f"{day}T06:30:00Z", end=f"{day}T06:30:00Z")
    batch = SERVICE.prepare(owner, ReadingBatchV1.model_validate(fixture_batch(reading)))
    assert repo.store_batch_sync(batch).outcome == "created"
    return day


def partition_of(admin: psycopg.Connection, owner: uuid.UUID) -> str:
    row = admin.execute(
        "select distinct tableoid::regclass::text from public.readings where user_id = %s", (owner,)
    ).fetchone()
    assert row is not None
    return str(row[0])


@contextmanager
def as_client(conn: psycopg.Connection, role: str, sub: uuid.UUID | None = None) -> Iterator[None]:
    """One rolled-back transaction as `role`, with JWT claims the way PostgREST sets them."""
    with conn.transaction(force_rollback=True):
        conn.execute(sql.SQL("set local role {}").format(sql.Identifier(role)))
        if sub is not None:
            claims = json.dumps({"sub": str(sub), "role": role})
            conn.execute("select set_config('request.jwt.claims', %s, true)", (claims,))
        yield


def denied(conn: psycopg.Connection, role: str, statement: str, sub: uuid.UUID | None = None) -> None:
    with pytest.raises(psycopg.errors.InsufficientPrivilege), as_client(conn, role, sub):
        conn.execute(statement)


def migration_sql(prefix: str) -> str:
    [path] = sorted(Path(MIGRATIONS).glob(f"{prefix}_*.sql"))
    return path.read_text(encoding="utf-8")


def effective(admin: psycopg.Connection, source: str) -> list[tuple[Any, ...]]:
    query = f"select relation, rls, role, priv, allowed from ({source}) s order by 1, 3, 4"  # noqa: S608
    return admin.execute(query).fetchall()


# ------------------------------------------------------------------ before / after


def test_before_0009_clients_could_reach_partitions(admin: psycopg.Connection, db_profile: str) -> None:
    rows = effective(admin, f"select * from {PRIVILEGES_BEFORE}")  # noqa: S608 - fixed name
    partitions = {r[0] for r in rows if r[0] != "readings"}
    assert len(partitions) >= 16
    exposed = {(r[0], r[3]) for r in rows if r[0] != "readings" and r[2] == "authenticated" and r[4]}
    if db_profile == "adversarial":
        # Worst case: full CRUD on every partition through the partition name.
        expected = ("SELECT", "INSERT", "UPDATE", "DELETE")
    else:
        # Hosted Q18 defaults: structural privileges, including TRUNCATE, which RLS never limits.
        expected = ("TRUNCATE", "REFERENCES", "TRIGGER", "MAINTAIN")
    assert {(p, priv) for p in partitions for priv in expected} <= exposed
    assert not any(r[1] for r in rows if r[0] != "readings"), "partitions had RLS before 0009"
    parent = {r[3] for r in rows if r[0] == "readings" and r[2] == "authenticated" and r[4]}
    assert {"SELECT", "INSERT", "DELETE"} <= parent  # 0006's grant


def test_after_no_client_privilege_anywhere(admin: psycopg.Connection) -> None:
    rows = effective(admin, EFFECTIVE_PRIVILEGES_SQL)
    assert rows
    assert [r for r in rows if r[4]] == []  # public, anon, authenticated: nothing, on parent or partition
    assert all(r[1] for r in rows), "every partition and the parent must have RLS enabled"


def test_no_column_privileges_for_clients(admin: psycopg.Connection) -> None:
    rows = admin.execute(
        """select c.oid::regclass::text, r.role
           from pg_class c cross join (values ('public'), ('anon'), ('authenticated')) r(role)
           where (c.oid = 'public.readings'::regclass
                  or c.oid in (select inhrelid from pg_inherits
                               where inhparent = 'public.readings'::regclass))
             and (has_any_column_privilege(r.role, c.oid, 'SELECT')
                  or has_any_column_privilege(r.role, c.oid, 'INSERT')
                  or has_any_column_privilege(r.role, c.oid, 'UPDATE'))"""
    ).fetchall()
    assert rows == []


def test_partitions_have_no_policies_and_parent_policies_are_intact(admin: psycopg.Connection) -> None:
    part_policies = admin.execute(
        "select tablename, policyname from pg_policies"
        " where schemaname = 'public' and tablename like 'readings\\_%'"
    ).fetchall()
    assert part_policies == []
    parent = {
        p
        for (p,) in admin.execute(
            "select policyname from pg_policies where schemaname = 'public' and tablename = 'readings'"
        ).fetchall()
    }
    assert parent == {
        "readings: owner reads",
        "readings: owner inserts",
        "readings: owner deletes",
        "readings: api inserts for owner",
        "readings: api reads owner",
        "readings: worker reads owner",  # 0014, owner-pinned SELECT for the nightly worker
        "readings: export reads owner",  # 0018, owner-pinned SELECT for GET /v1/me/export
    }


def test_ingestion_role_keeps_parent_privileges_only(admin: psycopg.Connection) -> None:
    parent = admin.execute(
        "select has_table_privilege('vitaliq_ingest', 'public.readings', 'SELECT'),"
        " has_table_privilege('vitaliq_ingest', 'public.readings', 'INSERT'),"
        " has_table_privilege('vitaliq_ingest', 'public.readings', 'UPDATE'),"
        " has_table_privilege('vitaliq_ingest', 'public.readings', 'DELETE')"
    ).fetchone()
    assert parent == (True, True, False, False)
    on_partitions = admin.execute(
        "select count(*) from pg_inherits where inhparent = 'public.readings'::regclass"
        " and (has_table_privilege('vitaliq_ingest', inhrelid, 'SELECT')"
        "      or has_table_privilege('vitaliq_ingest', inhrelid, 'INSERT'))"
    ).fetchone()
    assert on_partitions == (0,)


# ------------------------------------------------------------------ direct partition access


@pytest.mark.parametrize(
    "template",
    [
        "select count(*) from {p}",
        "update {p} set value = 0",
        "delete from {p}",
        "insert into {p} (user_id, metric, value, unit, measured_at, source)"
        " values ('00000000-0000-4000-8000-00000000000a', 'steps', 1, 'steps', '2026-11-21T00:00:00Z', 'x')",
    ],
)
@pytest.mark.parametrize("role", ["anon", "authenticated"])
def test_clients_cannot_touch_a_partition_directly(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection, template: str, role: str
) -> None:
    store(pg_repository, USER_B)
    part = partition_of(admin, USER_B)
    denied(admin, role, template.format(p=part), sub=USER_A if role == "authenticated" else None)


def test_rls_denies_partition_rows_even_if_a_grant_slips_in(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection
) -> None:
    store(pg_repository, USER_B)
    part = partition_of(admin, USER_B)
    with admin.transaction(force_rollback=True):
        admin.execute(f"grant select, insert on {part} to authenticated")  # simulated mistake
        admin.execute("set local role authenticated")
        claims = json.dumps({"sub": str(USER_B), "role": "authenticated"})
        admin.execute("select set_config('request.jwt.claims', %s, true)", (claims,))
        # Even the owner of the rows sees nothing: partitions have RLS and no policy.
        assert admin.execute(f"select count(*) from {part}").fetchone() == (0,)  # noqa: S608
        with pytest.raises(psycopg.errors.InsufficientPrivilege), admin.transaction():
            admin.execute(
                f"insert into {part} (user_id, metric, value, unit, measured_at, source)"  # noqa: S608
                " values (%s, 'steps', 1, 'steps', '2026-11-21T00:00:00Z', 'x')",
                (USER_B,),
            )


@pytest.mark.parametrize(
    "statement",
    [
        "select count(*) from public.readings",
        "insert into public.readings (user_id, metric, value, unit, measured_at, source)"
        " values ('00000000-0000-4000-8000-00000000000a', 'steps', 1, 'steps', '2026-11-21T00:00:00Z', 'x')",
        "delete from public.readings",
        "update public.readings set value = 0",
        "select count(*) from public.ingest_batches",
        "insert into public.ingest_batches (user_id, batch_id, schema_version, content_sha256, reading_count,"
        " received_at) values ('00000000-0000-4000-8000-00000000000a', gen_random_uuid(), 'v',"
        " repeat('0', 64), 1, now())",
    ],
)
@pytest.mark.parametrize("role", ["anon", "authenticated"])
def test_clients_cannot_bypass_the_api_through_the_parent(
    admin: psycopg.Connection, statement: str, role: str
) -> None:
    denied(admin, role, statement, sub=USER_A if role == "authenticated" else None)


# ------------------------------------------------------------------ ingestion role


def test_ingestion_through_parent_still_owner_scoped(
    pg_repository: PostgresReadingRepository, admin: psycopg.Connection, pg_api_url: str
) -> None:
    store(pg_repository, USER_A)
    store(pg_repository, USER_B)
    part = partition_of(admin, USER_A)
    with psycopg.connect(pg_api_url, autocommit=True) as conn:
        with conn.transaction(force_rollback=True):
            conn.execute("set local role vitaliq_ingest")
            conn.execute("select set_config('vitaliq.owner_id', %s, true)", (str(USER_A),))
            assert conn.execute("select distinct user_id from public.readings").fetchall() == [(USER_A,)]
        with pytest.raises(psycopg.errors.InsufficientPrivilege), conn.transaction():
            conn.execute("set local role vitaliq_ingest")
            conn.execute("select set_config('vitaliq.owner_id', %s, true)", (str(USER_A),))
            conn.execute(f"select count(*) from {part}")  # noqa: S608


@pytest.mark.parametrize(
    ("owner", "error"),
    [("", None), ("not-a-uuid", psycopg.errors.InvalidTextRepresentation)],
    ids=["empty", "invalid"],
)
def test_unset_or_invalid_owner_fails_closed(
    pg_repository: PostgresReadingRepository, pg_api_url: str, owner: str, error: type[Exception] | None
) -> None:
    store(pg_repository, USER_A)
    with psycopg.connect(pg_api_url, autocommit=True) as conn:
        if error is None:
            with conn.transaction(force_rollback=True):
                conn.execute("set local role vitaliq_ingest")
                conn.execute("select set_config('vitaliq.owner_id', %s, true)", (owner,))
                assert conn.execute("select count(*) from public.readings").fetchone() == (0,)
        else:
            with pytest.raises(error), conn.transaction():
                conn.execute("set local role vitaliq_ingest")
                conn.execute("select set_config('vitaliq.owner_id', %s, true)", (owner,))
                conn.execute("select count(*) from public.readings")


# ------------------------------------------------------------------ future partitions


def _partition_state(admin: psycopg.Connection, name: str) -> tuple[Any, ...]:
    row = admin.execute(
        """select c.relrowsecurity,
                  c.relowner = (select relowner from pg_class where oid = 'public.readings'::regclass),
                  pg_get_expr(c.relpartbound, c.oid),
                  has_table_privilege('authenticated', c.oid, 'SELECT'),
                  has_table_privilege('authenticated', c.oid, 'INSERT'),
                  has_table_privilege('anon', c.oid, 'SELECT'),
                  has_table_privilege('public', c.oid, 'SELECT')
           from pg_class c where c.oid = to_regclass(%s)""",
        (f"public.{name}",),
    ).fetchone()
    assert row is not None, f"{name} does not exist"
    return tuple(row)


def test_new_partition_is_secured_on_creation(
    admin: psycopg.Connection, pg_repository: PostgresReadingRepository
) -> None:
    admin.execute("select public.ensure_readings_partition('2031-06-15')")
    admin.execute("select public.ensure_readings_partition('2031-06-01')")  # idempotent
    rls, same_owner, bounds, *client = _partition_state(admin, "readings_2031_06")
    assert rls and same_owner
    assert bounds.startswith("FOR VALUES FROM ('2031-06-01") and "TO ('2031-07-01" in bounds
    assert client == [False, False, False, False]  # despite the default privileges
    # The API can write into it through the parent; clients still cannot read it directly.
    store(pg_repository, USER_A, day="2031-06-10")
    assert partition_of(admin, USER_A) == "readings_2031_06"
    denied(admin, "authenticated", "select count(*) from public.readings_2031_06", sub=USER_A)


def test_maintenance_job_creates_secured_partitions(admin: psycopg.Connection) -> None:
    admin.execute("select public.maintain_readings_partitions()")
    rows = effective(admin, EFFECTIVE_PRIVILEGES_SQL)
    assert [r for r in rows if r[4]] == []
    assert all(r[1] for r in rows)


def test_ensure_repairs_a_partition_created_before_0009(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        # Created the pre-0009 way (by postgres, no RLS) and exposed the way old defaults or a
        # manual grant could leave it.
        admin.execute("set local role postgres")
        admin.execute(
            "create table public.readings_2032_02 partition of public.readings"
            " for values from ('2032-02-01') to ('2032-03-01')"
        )
        admin.execute(
            "grant select, insert, truncate, maintain on public.readings_2032_02 to authenticated, anon"
        )
        before = _partition_state(admin, "readings_2032_02")
        assert before[0] is False and before[3] is True
        admin.execute("select public.ensure_readings_partition('2032-02-01')")
        after = _partition_state(admin, "readings_2032_02")
        assert after[0] is True and after[3:] == (False, False, False, False)


def test_ensure_refuses_a_same_named_non_partition(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute("create table public.readings_2033_03 (x int)")
        with pytest.raises(psycopg.errors.RaiseException, match="not a partition"), admin.transaction():
            admin.execute("select public.ensure_readings_partition('2033-03-01')")


def test_partition_helpers_are_not_client_callable(admin: psycopg.Connection) -> None:
    rows = admin.execute(
        """select f, r, has_function_privilege(r, f, 'EXECUTE')
           from unnest(array['private.secure_readings_partition(regclass)',
                             'public.ensure_readings_partition(date)']) f
           cross join unnest(array['public', 'anon', 'authenticated', 'vitaliq_ingest']) r"""
    ).fetchall()
    assert [r for r in rows if r[2]] == []


# ------------------------------------------------------------------ migrations are re-runnable


def test_security_migrations_can_be_reapplied(admin: psycopg.Connection) -> None:
    before = effective(admin, EFFECTIVE_PRIVILEGES_SQL)
    with admin.transaction(force_rollback=True):
        for prefix in ("0009", "0010", "0011"):
            admin.execute(migration_sql(prefix))
        assert effective(admin, EFFECTIVE_PRIVILEGES_SQL) == before


# ------------------------------------------------------------------ 0011: old key detection


def _indexes(admin: psycopg.Connection) -> set[str]:
    return {
        n
        for (n,) in admin.execute(
            "select indexrelid::regclass::text from pg_index where indrelid = 'public.readings'::regclass"
        ).fetchall()
    }


@pytest.mark.parametrize(
    "ddl",
    [
        "create unique index readings_dedup_idx on public.readings (user_id, metric, source, measured_at)",
        "create unique index legacy_key_renamed on public.readings (source, measured_at, user_id, metric)",
    ],
    ids=["original-name", "different-name-and-order"],
)
def test_0011_drops_an_equivalent_plain_index_whatever_its_name(admin: psycopg.Connection, ddl: str) -> None:
    rows_before = admin.execute("select count(*) from public.readings").fetchone()
    with admin.transaction(force_rollback=True):
        admin.execute(ddl)
        name = ddl.split()[3]
        assert name in _indexes(admin)
        admin.execute(migration_sql("0011"))
        assert name not in _indexes(admin)
        assert "readings_fingerprint_uidx" in _indexes(admin)
        assert admin.execute("select count(*) from public.readings").fetchone() == rows_before


def test_0011_drops_an_unattached_partition_level_copy(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute(
            "create unique index part_legacy_key on public.readings_2026_11"
            " (user_id, metric, source, measured_at)"
        )
        admin.execute(migration_sql("0011"))
        gone = admin.execute("select to_regclass('public.part_legacy_key')").fetchone()
        assert gone == (None,)


@pytest.mark.parametrize(
    "ddl",
    [
        "alter table public.readings add constraint legacy_unique"
        " unique (user_id, metric, source, measured_at)",
        "create unique index legacy_partial on public.readings (user_id, metric, source, measured_at)"
        " where provenance = 'wearable'",
        "create unique index legacy_subset on public.readings (user_id, measured_at)",
        "create unique index legacy_expr on public.readings (user_id, metric, lower(source), measured_at)",
    ],
    ids=["constraint-backed", "partial", "fewer-columns", "expression"],
)
def test_0011_refuses_ambiguous_merging_keys_and_changes_nothing(admin: psycopg.Connection, ddl: str) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute(ddl)
        before = _indexes(admin)
        with pytest.raises(psycopg.errors.RaiseException, match=MERGING_KEY), admin.transaction():
            admin.execute(migration_sql("0011"))
        assert _indexes(admin) == before


def test_0011_requires_the_fingerprint_index(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute("drop index public.readings_fingerprint_uidx")
        with (
            pytest.raises(psycopg.errors.RaiseException, match="exactly one valid unique index"),
            admin.transaction(),
        ):
            admin.execute(migration_sql("0011"))
        admin.execute(
            "create unique index readings_fingerprint_uidx on public.readings"
            " (fingerprint, user_id, measured_at)"
        )
        with (
            pytest.raises(psycopg.errors.RaiseException, match="exactly one valid unique index"),
            admin.transaction(),
        ):
            admin.execute(migration_sql("0011"))


def test_0011_leaves_unrelated_unique_indexes_alone(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute(
            "create unique index unrelated_key on public.readings"
            " (user_id, stream_key, measured_at, metric, source)"
        )
        admin.execute(migration_sql("0011"))
        assert "unrelated_key" in _indexes(admin)
