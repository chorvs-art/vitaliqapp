"""PostgreSQL integration harness.

Runs only when ``VITALIQ_TEST_DATABASE_URL`` is set. ``VITALIQ_DATABASE_URL`` is never used here.
Before anything is written the target is checked:

* the host is loopback or a Unix socket,
* the database name contains ``test``,
* it is not the database named by ``VITALIQ_DATABASE_URL`` (if that is set),
* it is either completely empty (no tables in ``public``, no ``auth`` schema - so a local
  Supabase stack is refused too) or was prepared earlier by this harness with the same
  migration files.

The server must be PostgreSQL 17 or later (the hosted project runs 17.12; 0012 and the MAINTAIN
checks need 17), and a pre-existing cluster role named ``postgres`` must not be a superuser.

The harness never drops or resets a database. On an empty database, as the connecting
superuser, it applies ``tests/sql/supabase_shim.sql`` (TEST-ONLY stand-ins for Supabase's auth
schema, roles, extensions layout and pg_cron, including a NON-superuser ``postgres`` role with
the hosted attributes) and one privilege profile, selected by ``VITALIQ_TEST_DB_PROFILE``:

* ``hosted`` (default): the default ACLs verified on the hosted project (Q18) for objects that
  ``postgres`` creates in ``public``.
* ``adversarial``: client roles get ALL on everything ``postgres`` creates in ``public``; a worst
  case used to show the readings path and 0012 hold even then.

It then switches to ``postgres`` and applies the real ``supabase/migrations`` files in order, so
object ownership and creator-specific defaults match the hosted project. The only edit made to
any migration text is removing ``create extension if not exists pg_cron`` from 0005, because
pg_cron is not installed locally. Between 0006 and 0007 it writes legacy-shaped rows so the tests
can prove 0007 leaves existing data intact. It records snapshots in schema ``vitaliq_test``: the
initial default ACLs, client privileges on readings and its partitions before 0009, and client
privileges on every public table and sequence before 0012.

Cleanup deletes only rows owned by the harness's own fixed test users.
"""

from __future__ import annotations

import hashlib
import os
import secrets
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from app.core.config import is_local_host
from app.repositories.postgres import Database, PostgresReadingRepository
from tests.conftest import USER_A, USER_B

BACKEND = Path(__file__).resolve().parents[2]
MIGRATIONS = BACKEND.parent / "supabase" / "migrations"
SHIM = BACKEND / "tests" / "sql" / "supabase_shim.sql"
PROFILES = {
    "hosted": BACKEND / "tests" / "sql" / "profile_hosted.sql",
    "adversarial": BACKEND / "tests" / "sql" / "profile_adversarial.sql",
}
PROFILE = os.environ.get("VITALIQ_TEST_DB_PROFILE", "hosted")
PRE_RECONCILE = ("0001", "0002", "0003", "0004", "0005", "0006")
RECONCILE = ("0007", "0008")
#: Migrations applied after the "before 0009" snapshot and before the "before 0012" snapshot.
PARTITION_SECURITY = ("0009", "0010", "0011")
PRIVILEGES_BEFORE = "vitaliq_test.privileges_before"
PRIVILEGES_BEFORE_0012 = "vitaliq_test.app_privileges_before_0012"
DEFAULT_ACL_INITIAL = "vitaliq_test.default_acl_initial"
MIN_SERVER_VERSION = 170000

#: Every table privilege PostgreSQL 17+ knows, MAINTAIN included.
TABLE_PRIVILEGES = ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER", "MAINTAIN")
SEQUENCE_PRIVILEGES = ("SELECT", "UPDATE", "USAGE")

#: Effective privileges of client roles on readings and every partition. has_table_privilege
#: resolves PUBLIC and role memberships, so this is what a client can actually do.
EFFECTIVE_PRIVILEGES_SQL = """
select c.oid::regclass::text as relation, c.relrowsecurity as rls,
       r.role, p.priv, has_table_privilege(r.role, c.oid, p.priv) as allowed
from pg_class c
cross join (values ('public'), ('anon'), ('authenticated')) as r(role)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
                   ('TRIGGER'), ('MAINTAIN')) as p(priv)
where c.oid = 'public.readings'::regclass
   or c.oid in (select inhrelid from pg_inherits where inhparent = 'public.readings'::regclass)
"""

#: Effective privileges of every role of interest on every table and sequence in public.
APP_PRIVILEGES_SQL = """
select c.oid::regclass::text as relation, c.relkind::text as kind, r.role, p.priv,
       case when c.relkind = 'S' then has_sequence_privilege(r.role, c.oid, p.priv)
            else has_table_privilege(r.role, c.oid, p.priv) end as allowed
from pg_class c
cross join (values ('public'), ('anon'), ('authenticated'), ('service_role'), ('vitaliq_ingest')) as r(role)
cross join lateral unnest(
  case when c.relkind = 'S' then array['SELECT', 'UPDATE', 'USAGE']
       else array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] end
) as p(priv)
where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'S')
  and c.relname <> 'vitaliq_test_harness_marker'
"""

#: pg_default_acl, readable. A schema-less entry is shown as "(global)".
DEFAULT_ACL_SQL = """
select defaclrole::regrole::text as creator,
       case when defaclnamespace = 0 then '(global)' else defaclnamespace::regnamespace::text end as schema,
       defaclobjtype::text as objtype, defaclacl as acl
from pg_default_acl
"""

#: Owns the legacy rows written before 0007. Never cleaned up by tests.
LEGACY_USER = uuid.UUID("00000000-0000-4000-8000-0000000000ee")
#: A user with no auth.users / profiles row.
UNPROVISIONED_USER = uuid.UUID("00000000-0000-4000-8000-0000000000ff")

API_LOGIN_ROLE = "vitaliq_api_test"
MARKER_TABLE = "public.vitaliq_test_harness_marker"

LEGACY_ROWS = [
    # (metric, value, unit, measured_at, source, device, provenance)
    (
        "restingHeartRate",
        58.0,
        "bpm",
        datetime(2026, 11, 1, 6, 0, tzinfo=UTC),
        "health_connect",
        "Watch",
        "wearable",
    ),
    ("steps", 4200.0, "steps", datetime(2026, 11, 1, 23, 0, tzinfo=UTC), "health_connect", None, "unknown"),
]


def _migration_files() -> list[Path]:
    files = sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql"))
    assert files, f"no migrations found in {MIGRATIONS}"
    return files


def _migration_digest() -> str:
    h = hashlib.sha256(SHIM.read_bytes())
    h.update(PROFILE.encode())
    h.update(PROFILES[PROFILE].read_bytes())
    for f in _migration_files():
        h.update(f.name.encode())
        h.update(f.read_bytes())
    return h.hexdigest()


def _sql_for(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    if path.name.startswith("0005"):
        stripped = text.replace(
            "create extension if not exists pg_cron;", "-- pg_cron: removed by test harness"
        )
        assert stripped != text, "0005 no longer contains the expected pg_cron line"
        return stripped
    return text


def _check_target(url: str) -> None:
    params = conninfo_to_dict(url)
    host = str(params.get("host") or params.get("hostaddr") or "")
    dbname = str(params.get("dbname") or "")
    if not is_local_host(host):
        pytest.fail("VITALIQ_TEST_DATABASE_URL must point at localhost or a Unix socket", pytrace=False)
    if "test" not in dbname.lower():
        pytest.fail("VITALIQ_TEST_DATABASE_URL database name must contain 'test'", pytrace=False)
    app_url = os.environ.get("VITALIQ_DATABASE_URL")
    if app_url:
        app = conninfo_to_dict(app_url)
        if (app.get("host"), app.get("port"), app.get("dbname")) == (
            params.get("host"),
            params.get("port"),
            dbname,
        ):
            pytest.fail(
                "VITALIQ_TEST_DATABASE_URL must not name the VITALIQ_DATABASE_URL database", pytrace=False
            )


def _apply(conn: psycopg.Connection, files: list[Path], numbers: tuple[str, ...]) -> None:
    for f in files:
        if f.name[:4] in numbers:
            conn.execute(_sql_for(f))


def _prepare(conn: psycopg.Connection, dbname: str) -> None:
    digest = _migration_digest()
    marker = conn.execute("select to_regclass(%s)", (MARKER_TABLE,)).fetchone()
    if marker and marker[0] is not None:
        row = conn.execute(f"select migrations_sha256 from {MARKER_TABLE}").fetchone()  # noqa: S608
        if row is None or row[0] != digest:
            pytest.fail(
                "test database was prepared from different migration files or another profile; "
                "point VITALIQ_TEST_DATABASE_URL at a new, empty database",
                pytrace=False,
            )
        return

    tables = conn.execute("select count(*) from pg_tables where schemaname = 'public'").fetchone()
    auth_schema = conn.execute("select count(*) from pg_namespace where nspname = 'auth'").fetchone()
    if (tables and tables[0]) or (auth_schema and auth_schema[0]):
        pytest.fail(
            "test database is not empty and was not prepared by this harness; refusing", pytrace=False
        )

    files = _migration_files()
    later = tuple(
        f.name[:4] for f in files if f.name[:4] not in PRE_RECONCILE + RECONCILE + PARTITION_SECURITY
    )
    with conn.transaction():
        # As the local superuser: Supabase stand-ins, the privilege profile, snapshot schema.
        conn.execute(SHIM.read_text(encoding="utf-8"))
        conn.execute(sql.SQL("grant create on database {} to postgres").format(sql.Identifier(dbname)))
        conn.execute("grant create, usage on schema public to postgres")
        conn.execute(PROFILES[PROFILE].read_text(encoding="utf-8"))
        conn.execute("create schema vitaliq_test")
        conn.execute(f"create table {DEFAULT_ACL_INITIAL} as {DEFAULT_ACL_SQL}")

        # As postgres, like the Supabase CLI: the migrations themselves.
        conn.execute("set local role postgres")
        _apply(conn, files, PRE_RECONCILE)
        conn.execute("insert into auth.users (id, email) values (%s, 'legacy@test.invalid')", (LEGACY_USER,))
        with conn.cursor() as cur:
            cur.executemany(
                "insert into public.readings"
                " (user_id, metric, value, unit, measured_at, source, device, provenance)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s)",
                [(LEGACY_USER, *row) for row in LEGACY_ROWS],
            )
        _apply(conn, files, RECONCILE)

        conn.execute("set local role none")
        conn.execute(f"create table {PRIVILEGES_BEFORE} as {EFFECTIVE_PRIVILEGES_SQL}")
        conn.execute("set local role postgres")
        _apply(conn, files, PARTITION_SECURITY)

        conn.execute("set local role none")
        conn.execute(f"create table {PRIVILEGES_BEFORE_0012} as {APP_PRIVILEGES_SQL}")
        conn.execute("set local role postgres")
        _apply(conn, files, later)

        conn.execute(
            "insert into auth.users (id, email) values (%s, 'a@test.invalid'), (%s, 'b@test.invalid')",
            (USER_A, USER_B),
        )
        # 0017: the API stores nothing without consent. The standing test users have consented to
        # Health Connect; tests/postgres/test_consent.py withdraws and restores it.
        if "0017" in {f.name[:4] for f in files}:
            conn.execute(
                "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
                " select id, 'health_connect', array['restingHeartRate']::public.metric_key[], 'test'"
                " from public.profiles where id = any(%s)",
                ([USER_A, USER_B],),
            )
        conn.execute("set local role none")
        conn.execute(f"create table {MARKER_TABLE} (migrations_sha256 text not null)")
        conn.execute(f"insert into {MARKER_TABLE} values (%s)", (digest,))  # noqa: S608


@pytest.fixture(scope="session")
def pg_admin_url() -> str:
    url = os.environ.get("VITALIQ_TEST_DATABASE_URL")
    if not url:
        pytest.skip("VITALIQ_TEST_DATABASE_URL not set; PostgreSQL integration tests skipped")
    _check_target(url)
    if PROFILE not in PROFILES:
        pytest.fail(f"VITALIQ_TEST_DB_PROFILE must be one of {sorted(PROFILES)}", pytrace=False)
    with psycopg.connect(url, autocommit=True, connect_timeout=5) as conn:
        version = conn.execute("select current_setting('server_version_num')::int").fetchone()
        if version is None or version[0] < MIN_SERVER_VERSION:
            pytest.fail(
                "PostgreSQL 17 or later is required (hosted is 17.12; MAINTAIN and 0012 need 17)",
                pytrace=False,
            )
        su = conn.execute("select rolsuper from pg_roles where rolname = 'postgres'").fetchone()
        if su is not None and su[0]:
            pytest.fail(
                "this cluster's 'postgres' role is a superuser; the hosted one is not. Use a cluster "
                "initialised with a different superuser name (initdb -U <name>)",
                pytrace=False,
            )
        _prepare(conn, str(conninfo_to_dict(url)["dbname"]))
    return url


@pytest.fixture(scope="session")
def db_profile(pg_admin_url: str) -> str:
    return PROFILE


@pytest.fixture(scope="session")
def pg_api_url(pg_admin_url: str) -> str:
    """Connection string for a NOINHERIT login role that holds only vitaliq_ingest, as in production."""
    password = secrets.token_urlsafe(24)
    with psycopg.connect(pg_admin_url, autocommit=True) as conn:
        exists = conn.execute("select 1 from pg_roles where rolname = %s", (API_LOGIN_ROLE,)).fetchone()
        if not exists:
            conn.execute(f"create role {API_LOGIN_ROLE} login noinherit nobypassrls")
        conn.execute(
            sql.SQL("alter role {} password {}").format(sql.Identifier(API_LOGIN_ROLE), sql.Literal(password))
        )
        conn.execute(f"grant vitaliq_ingest to {API_LOGIN_ROLE}")
        # 0018: the API login also serves GET /v1/me/export.
        exists_export = conn.execute("select 1 from pg_roles where rolname = 'vitaliq_export'").fetchone()
        if exists_export:
            conn.execute(f"grant vitaliq_export to {API_LOGIN_ROLE}")
        # 0020: the API login also runs the vendor OAuth flow.
        if conn.execute("select 1 from pg_roles where rolname = 'vitaliq_vendor'").fetchone():
            conn.execute(f"grant vitaliq_vendor to {API_LOGIN_ROLE}")
        # 0024: the API login also serves the results reads (/v1/me/findings, notifications).
        if conn.execute("select 1 from pg_roles where rolname = 'vitaliq_results'").fetchone():
            conn.execute(f"grant vitaliq_results to {API_LOGIN_ROLE}")
        # 0026: consent, account deletion and push tokens.
        if conn.execute("select 1 from pg_roles where rolname = 'vitaliq_account'").fetchone():
            conn.execute(f"grant vitaliq_account to {API_LOGIN_ROLE}")
        conn.execute(
            f"grant connect on database {conninfo_to_dict(pg_admin_url)['dbname']} to {API_LOGIN_ROLE}"
        )
    return make_conninfo(pg_admin_url, user=API_LOGIN_ROLE, password=password)


@pytest.fixture
def admin(pg_admin_url: str) -> Iterator[psycopg.Connection]:
    with psycopg.connect(pg_admin_url, autocommit=True) as conn:
        yield conn


@pytest.fixture(autouse=True)
def _clean(pg_admin_url: str) -> Iterator[None]:
    def wipe() -> None:
        with psycopg.connect(pg_admin_url, autocommit=True) as conn:
            owners = [USER_A, USER_B]
            conn.execute("delete from public.readings where user_id = any(%s)", (owners,))
            conn.execute("delete from public.ingest_batches where user_id = any(%s)", (owners,))

    wipe()
    yield
    wipe()


@pytest.fixture
def database(pg_api_url: str) -> Iterator[Database]:
    db = Database(pg_api_url, max_size=12, timeout_seconds=5)
    db.open()
    yield db
    db.close()


@pytest.fixture
def pg_repository(database: Database) -> PostgresReadingRepository:
    return PostgresReadingRepository(database)
