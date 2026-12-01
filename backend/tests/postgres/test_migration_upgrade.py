"""Hosted upgrade rehearsal: 0014-0026 applied on top of a 0001-0013 database that already has data.

The shared harness applies the whole chain to an empty database in one transaction. The hosted
project is different: 0001-0013 are already applied there and hold rows. This test rebuilds that
state in its own throwaway database on the same local server, then applies every later migration
in its own transaction (as `psql --single-transaction -f <file>` or the Supabase CLI would), as
the non-superuser `postgres` role, and checks:

* every file applies cleanly in order, after 0013, with existing data present;
* rows that existed before the upgrade are unchanged (same values in their original columns);
* which files can be re-run on an already-upgraded database (pinned below, so a change is noticed);
* a file that fails part-way leaves nothing behind (transactional DDL).

Synthetic TEST-ONLY rows; local server only (the same guard as the harness).
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from tests.postgres.conftest import (
    LEGACY_ROWS,
    PROFILE,
    PROFILES,
    SHIM,
    _check_target,
    _migration_files,
    _sql_for,
)

UPGRADE = tuple(f"{n:04d}" for n in range(14, 27))
USER = uuid.UUID("00000000-0000-4000-8000-0000000000c1")

#: Files that can be applied a second time without error. Everything else is single-apply, which
#: is how both the Supabase CLI and a manual runbook apply migrations (each exactly once, tracked).
RERUNNABLE = {"0015", "0019", "0021"}

#: Tables with rows before the upgrade, and the columns they had then.
PRE_EXISTING = ("readings", "findings", "notifications", "push_tokens", "profiles")


def _snapshot(conn: psycopg.Connection[Any], columns: dict[str, list[str]]) -> dict[str, list[str]]:
    out = {}
    for table, cols in columns.items():
        select = sql.SQL("select md5(row({})::text) from public.{} order by 1").format(
            sql.SQL(", ").join(sql.Identifier(c) for c in cols), sql.Identifier(table)
        )
        out[table] = [r[0] for r in conn.execute(select).fetchall()]
    return out


@pytest.fixture
def upgrade_db() -> Iterator[str]:
    base = os.environ.get("VITALIQ_TEST_DATABASE_URL")
    if not base:
        pytest.skip("VITALIQ_TEST_DATABASE_URL is not set")
    _check_target(base)
    name = f"{conninfo_to_dict(base)['dbname']}_upgrade"
    server = make_conninfo(base, dbname="postgres")
    with psycopg.connect(server, autocommit=True) as conn:
        conn.execute(sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(name)))
        conn.execute(sql.SQL("create database {}").format(sql.Identifier(name)))
    url = make_conninfo(base, dbname=name)
    _check_target(url)
    yield url
    with psycopg.connect(server, autocommit=True) as conn:
        conn.execute(sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(name)))


def _apply_file(conn: psycopg.Connection[Any], path: Path) -> None:
    with conn.transaction():
        conn.execute("set local role postgres")
        conn.execute(_sql_for(path))


def test_upgrade_from_0013_preserves_data_and_applies_file_by_file(upgrade_db: str) -> None:
    files = {f.name[:4]: f for f in _migration_files()}
    assert sorted(files)[-1] == "0026" and all(n in files for n in UPGRADE)

    with psycopg.connect(upgrade_db, autocommit=True) as conn:
        dbname = conninfo_to_dict(upgrade_db)["dbname"]
        with conn.transaction():
            conn.execute(SHIM.read_text(encoding="utf-8"))
            conn.execute(sql.SQL("grant create on database {} to postgres").format(sql.Identifier(dbname)))
            conn.execute("grant create, usage on schema public to postgres")
            conn.execute(PROFILES[PROFILE].read_text(encoding="utf-8"))

        # The state the hosted project is in: 0001-0013 applied, with data.
        for n in sorted(files):
            if n < "0007":
                _apply_file(conn, files[n])
        conn.execute("insert into auth.users (id, email) values (%s, 'upgrade@test.invalid')", (USER,))
        with conn.cursor() as cur:
            cur.executemany(
                "insert into public.readings"
                " (user_id, metric, value, unit, measured_at, source, device, provenance)"
                " values (%s, %s, %s, %s, %s, %s, %s, %s)",
                [(USER, *row) for row in LEGACY_ROWS],
            )
        for n in sorted(files):
            if "0007" <= n <= "0013":
                _apply_file(conn, files[n])
        conn.execute(
            "insert into public.findings (user_id, kind, metrics, first_seen, last_seen)"
            " values (%s, 'persistence', array['restingHeartRate']::public.metric_key[],"
            " '2026-11-01', '2026-11-03')",
            (USER,),
        )
        conn.execute(
            "insert into public.notifications (user_id, kind, title, body) values (%s, 'system', 't', 'b')",
            (USER,),
        )
        conn.execute(
            "insert into public.push_tokens (user_id, token, platform)"
            " values (%s, 'ExponentPushToken[up]', 'android')",
            (USER,),
        )
        columns = {
            t: [
                r[0]
                for r in conn.execute(
                    "select column_name from information_schema.columns"
                    " where table_schema = 'public' and table_name = %s order by ordinal_position",
                    (t,),
                ).fetchall()
            ]
            for t in PRE_EXISTING
        }
        before = _snapshot(conn, columns)
        assert all(before.values()), "every pre-existing table must hold at least one row"

        # The upgrade: each later file in its own transaction, in order.
        for n in UPGRADE:
            _apply_file(conn, files[n])

        # Existing rows are untouched in every column they already had.
        assert _snapshot(conn, columns) == before
        # The old mobile finding is still there and is not an open server finding.
        row = conn.execute(
            "select engine, ended_on from public.findings where user_id = %s", (USER,)
        ).fetchone()
        assert row == ("mobile_median_mad", None)
        # Every role the upgrade introduces exists, cannot log in and does not inherit.
        roles = conn.execute(
            "select rolname, rolcanlogin, rolinherit, rolbypassrls from pg_roles"
            " where rolname = any(%s) order by 1",
            (
                [
                    "vitaliq_worker",
                    "vitaliq_notifier",
                    "vitaliq_export",
                    "vitaliq_vendor",
                    "vitaliq_results",
                    "vitaliq_account",
                ],
            ),
        ).fetchall()
        assert [r[0] for r in roles] == [
            "vitaliq_account",
            "vitaliq_export",
            "vitaliq_notifier",
            "vitaliq_results",
            "vitaliq_vendor",
            "vitaliq_worker",
        ]
        assert all(r[1:] == (False, False, False) for r in roles)

        # Re-running: only the pinned files are re-runnable; the others fail cleanly and change nothing.
        rerunnable = set()
        for n in UPGRADE:
            try:
                _apply_file(conn, files[n])
                rerunnable.add(n)
            except psycopg.Error:
                pass
        assert rerunnable == RERUNNABLE
        assert _snapshot(conn, columns) == before

        # A file that fails part-way leaves nothing behind.
        with pytest.raises(psycopg.errors.UndefinedTable), conn.transaction():
            conn.execute("set local role postgres")
            conn.execute("create table public.vitaliq_partial_probe (id int)")
            conn.execute("alter table public.no_such_table add column x int")
        assert conn.execute("select to_regclass('public.vitaliq_partial_probe')").fetchone() == (None,)
