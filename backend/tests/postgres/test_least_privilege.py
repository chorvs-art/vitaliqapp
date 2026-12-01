"""Migration 0012 and the effective privilege model, against real PostgreSQL 17+.

Runs under both harness profiles (VITALIQ_TEST_DB_PROFILE): "hosted" reproduces the verified
hosted Q18 defaults and is where exact privilege sets are asserted; "adversarial" is a deliberate
worst case. Client behaviour is exercised as the real roles (`anon`, `authenticated` with JWT
claims set as PostgREST sets them, `postgres` as the migration owner), so PostgreSQL's privilege
and RLS checks decide every outcome. All fixtures are TEST-ONLY synthetic data; every
functional test runs in a rolled-back transaction.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import psycopg
import pytest

from tests.conftest import USER_A, USER_B
from tests.postgres.conftest import (
    APP_PRIVILEGES_SQL,
    DEFAULT_ACL_INITIAL,
    DEFAULT_ACL_SQL,
    MIGRATIONS,
    PRIVILEGES_BEFORE_0012,
)

CLIENTS = ("public", "anon", "authenticated", "service_role")
STRUCTURAL = {"TRUNCATE", "REFERENCES", "TRIGGER", "MAINTAIN"}

#: Verified hosted defaults (Q18) for objects postgres creates in public.
Q18 = {
    "r": "{postgres=arwdDxtm/postgres,anon=Dxtm/postgres,"
    "authenticated=Dxtm/postgres,service_role=Dxtm/postgres}",
    "S": "{postgres=rwU/postgres,anon=rwU/postgres,authenticated=rwU/postgres,service_role=rwU/postgres}",
    "f": "{postgres=X/postgres}",
}

#: Client CRUD that 0006 grants to `authenticated` and that must survive. readings is emptied by
#: 0010 on purpose; everything else in public grants nothing to clients.
EXPECTED_AUTHENTICATED = {
    "profiles": {"SELECT", "UPDATE"},
    "preferences": {"SELECT", "INSERT", "UPDATE"},
    "connections": {"SELECT", "INSERT", "UPDATE", "DELETE"},
    "daily_metrics": {"SELECT", "INSERT", "UPDATE"},
    "baselines": {"SELECT", "INSERT", "UPDATE"},
    "findings": {"SELECT", "INSERT", "UPDATE"},
    "explanations": {"SELECT", "INSERT"},
    "kb_chunks": {"SELECT"},
    "shares": {"SELECT", "UPDATE"},
    "invites": {"SELECT"},
    "audit_log": {"SELECT"},
    "notifications": {"SELECT", "UPDATE"},
    # 0026: devices are registered and removed only through the API (register/remove_push_token).
    "push_tokens": {"SELECT"},
    "subscriptions": {"SELECT"},
    "deletion_requests": {"SELECT"},
    # 0014: server processing output, owner-readable only.
    "daily_stream_metrics": {"SELECT"},
    "processing_runs": {"SELECT"},
    "data_gaps": {"SELECT"},
    # 0017 allowed a direct grant/withdraw; 0026 moves both behind the API. Read stays.
    "source_consents": {"SELECT"},
}
EXPECTED_INGEST = {
    "readings": {"SELECT", "INSERT"},
    "ingest_batches": {"SELECT", "INSERT"},
    "source_consents": {"SELECT"},  # 0017
}

CLIENT_RPCS = {
    "issue_invite(metric_key[],text,interval)",
    "redeem_invite(text)",
    "revoke_invite(text)",
    "get_shared_daily_metrics(uuid,date,date)",
    "get_shared_stream_metrics(uuid,date,date)",  # 0019
    "revoke_share(uuid)",
    "request_account_deletion()",
    "cancel_account_deletion()",
    "enqueue_notification(text,text,text,uuid)",
}
TRIGGER_FUNCTIONS = {"touch_updated_at()", "handle_new_user()"}


def migration_0012() -> str:
    [path] = sorted(Path(MIGRATIONS).glob("0012_*.sql"))
    return path.read_text(encoding="utf-8")


def granted(rows: list[tuple[Any, ...]]) -> dict[tuple[str, str], set[str]]:
    """(relation, role) -> set of allowed privileges."""
    out: dict[tuple[str, str], set[str]] = {}
    for relation, _kind, role, priv, allowed in rows:
        out.setdefault((relation, role), set())
        if allowed:
            out[(relation, role)].add(priv)
    return out


def app_privileges(
    admin: psycopg.Connection, source: str = APP_PRIVILEGES_SQL
) -> dict[tuple[str, str], set[str]]:
    return granted(admin.execute(f"select relation, kind, role, priv, allowed from ({source}) s").fetchall())  # noqa: S608


def postgres_public_defaults(admin: psycopg.Connection, source: str) -> dict[str, str]:
    rows = admin.execute(
        f"select objtype, acl::text from ({source}) s where creator = 'postgres' and schema = 'public'"  # noqa: S608
    ).fetchall()
    return dict(rows)


def same_acl(admin: psycopg.Connection, left: str, right: str) -> bool:
    row = admin.execute(
        "select %s::aclitem[] @> %s::aclitem[] and %s::aclitem[] <@ %s::aclitem[]", (left, right, left, right)
    ).fetchone()
    return bool(row and row[0])


@contextmanager
def session(
    admin: psycopg.Connection, role: str = "authenticated", sub: uuid.UUID | None = None
) -> Iterator[None]:
    with admin.transaction(force_rollback=True):
        admin.execute(f"set local role {role}")
        if sub is not None:
            claim(admin, sub)
        yield


def claim(admin: psycopg.Connection, sub: uuid.UUID) -> None:
    admin.execute(
        "select set_config('request.jwt.claims', %s, true)",
        (json.dumps({"sub": str(sub), "role": "authenticated"}),),
    )


# ------------------------------------------------------------------ modelled defaults


def test_hosted_profile_reproduces_q18(admin: psycopg.Connection, db_profile: str) -> None:
    if db_profile != "hosted":
        pytest.skip("Q18 model applies to the hosted profile only")
    initial = postgres_public_defaults(admin, f"select * from {DEFAULT_ACL_INITIAL}")  # noqa: S608
    assert set(initial) == {"r", "S", "f"}
    for objtype, literal in Q18.items():
        assert same_acl(admin, initial[objtype], literal), (objtype, initial[objtype])
    # No schema-less (global) entry for postgres is modelled, so built-in defaults apply there.
    globals_ = admin.execute(
        f"select count(*) from {DEFAULT_ACL_INITIAL} where creator = 'postgres' and schema = '(global)'"  # noqa: S608
    ).fetchone()
    assert globals_ == (0,)


def test_0012_removes_client_entries_from_future_defaults(admin: psycopg.Connection, db_profile: str) -> None:
    now = postgres_public_defaults(admin, DEFAULT_ACL_SQL)
    if db_profile == "hosted":
        assert same_acl(admin, now["r"], "{postgres=arwdDxtm/postgres}")
        assert same_acl(admin, now["S"], "{postgres=rwU/postgres}")
        assert same_acl(admin, now["f"], Q18["f"])  # function defaults deliberately unchanged
    else:
        for item in now["r"].strip("{}").split(","):
            grantee, privs = item.split("=")[0], item.split("=")[1].split("/")[0]
            if grantee in ("anon", "authenticated", "service_role"):
                assert not set(privs) & set("Dxtm"), item
        # Revoking every client sequence privilege empties the entry, and PostgreSQL drops it.
        sequences = now.get("S", "{}")
        assert "anon=" not in sequences and "authenticated=" not in sequences
    others = admin.execute(
        f"select count(*) from ({DEFAULT_ACL_SQL}) s where not (creator = 'postgres' and schema = 'public')"  # noqa: S608
    ).fetchone()
    initial_others = admin.execute(
        f"select count(*) from {DEFAULT_ACL_INITIAL} where not (creator = 'postgres' and schema = 'public')"  # noqa: S608
    ).fetchone()
    assert others == initial_others  # no other creator or schema touched


def test_future_tables_and_sequences(admin: psycopg.Connection, db_profile: str) -> None:
    with session(admin, "postgres"):
        admin.execute("create table public.zz_future_probe (id bigserial primary key, note text)")
        admin.execute("create sequence public.zz_future_seq")
        admin.execute("set local role none")
        privs = app_privileges(admin)
    for role in ("anon", "authenticated", "service_role"):
        table = privs[("zz_future_probe", role)]
        assert not table & STRUCTURAL, (role, table)
        if db_profile == "hosted":
            assert table == set(), (role, table)
        for seq in ("zz_future_seq", "zz_future_probe_id_seq"):
            assert privs[(seq, role)] == set(), (seq, role)
    assert privs[("zz_future_probe", "public")] == set()


def test_future_functions_still_get_public_execute(admin: psycopg.Connection) -> None:
    """Documents the remaining function default: per-schema entries cannot revoke the built-in
    PUBLIC EXECUTE, and 0012 does not change global defaults."""
    builtin = admin.execute("select acldefault('f', 'postgres'::regrole)::text").fetchone()
    assert builtin is not None and "=X/postgres" in builtin[0].split(",")[0]
    with session(admin, "postgres"):
        admin.execute("create function public.zz_probe() returns int language sql as 'select 1'")
        row = admin.execute(
            "select has_function_privilege('public', 'public.zz_probe()', 'EXECUTE'),"
            " has_function_privilege('anon', 'public.zz_probe()', 'EXECUTE')"
        ).fetchone()
    assert row == (True, True)


# ------------------------------------------------------------------ existing objects


def test_before_0012_clients_held_structural_privileges(admin: psycopg.Connection, db_profile: str) -> None:
    before = app_privileges(admin, f"select * from {PRIVILEGES_BEFORE_0012}")  # noqa: S608
    assert before[("profiles", "authenticated")] >= STRUCTURAL
    assert before[("ingest_batches", "service_role")] >= STRUCTURAL
    assert {"USAGE", "UPDATE"} <= before[("audit_log_id_seq", "authenticated")]
    assert {"USAGE"} <= before[("invite_attempts_id_seq", "service_role")]


def test_no_structural_privilege_for_any_client_anywhere(admin: psycopg.Connection) -> None:
    privs = app_privileges(admin)
    leaks = {
        k: v & STRUCTURAL for k, v in privs.items() if k[1] in (*CLIENTS, "vitaliq_ingest") and v & STRUCTURAL
    }
    assert leaks == {}


def test_sequences_grant_clients_nothing(admin: psycopg.Connection) -> None:
    privs = app_privileges(admin)
    for seq in ("audit_log_id_seq", "invite_attempts_id_seq"):
        for role in (*CLIENTS, "vitaliq_ingest"):
            assert privs[(seq, role)] == set(), (seq, role)


def test_exact_final_privileges_hosted(admin: psycopg.Connection, db_profile: str) -> None:
    if db_profile != "hosted":
        pytest.skip("exact CRUD sets are asserted against the verified hosted defaults only")
    privs = app_privileges(admin)
    relations = {r for r, _ in privs}
    for relation in relations:
        expected_auth = EXPECTED_AUTHENTICATED.get(relation, set())
        assert privs[(relation, "authenticated")] == expected_auth, relation
        assert privs[(relation, "anon")] == set(), relation
        assert privs[(relation, "public")] == set(), relation
        assert privs[(relation, "service_role")] == set(), relation
        assert privs[(relation, "vitaliq_ingest")] == EXPECTED_INGEST.get(relation, set()), relation


def test_readings_path_closed_in_every_profile(admin: psycopg.Connection) -> None:
    privs = app_privileges(admin)
    for (relation, role), allowed in privs.items():
        if (
            relation == "readings" or relation.startswith("readings_") or relation == "ingest_batches"
        ) and role in (
            "public",
            "anon",
            "authenticated",
        ):
            assert allowed == set(), (relation, role)


def test_new_partition_has_no_client_or_ingest_maintain(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute("set local role postgres")
        admin.execute("select public.ensure_readings_partition('2034-04-01')")
        admin.execute("set local role none")
        row = admin.execute(
            "select bool_or(has_table_privilege(r, 'public.readings_2034_04', p))"
            " from unnest(array['public','anon','authenticated','service_role','vitaliq_ingest']) r,"
            " unnest(array['TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p"
        ).fetchone()
    assert row == (False,)


def test_maintain_follows_memberships_and_grants(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute("create role zz_member nologin")
        admin.execute("grant authenticated to zz_member")
        inherited = admin.execute(
            "select has_table_privilege('zz_member', 'public.profiles', 'SELECT'),"
            " has_table_privilege('zz_member', 'public.profiles', 'MAINTAIN')"
        ).fetchone()
        assert inherited == (True, False)  # CRUD is inherited; MAINTAIN is not there to inherit
        admin.execute("grant maintain, truncate on public.profiles to authenticated")  # simulated drift
        assert admin.execute(
            "select has_table_privilege('zz_member', 'public.profiles', 'MAINTAIN')"
        ).fetchone() == (True,)
        admin.execute("set local role postgres")
        admin.execute(migration_0012())  # re-running 0012 removes the drift
        admin.execute("set local role none")
        after = admin.execute(
            "select has_table_privilege('authenticated', 'public.profiles', 'MAINTAIN'),"
            " has_table_privilege('authenticated', 'public.profiles', 'TRUNCATE'),"
            " has_table_privilege('authenticated', 'public.profiles', 'SELECT'),"
            " has_table_privilege('zz_member', 'public.profiles', 'MAINTAIN')"
        ).fetchone()
        assert after == (False, False, True, False)


def test_postgres_can_still_maintain(admin: psycopg.Connection) -> None:
    with session(admin, "postgres"):
        admin.execute("analyze public.profiles")
        admin.execute("reindex table public.ingest_batches")
        admin.execute("lock table public.readings in access exclusive mode")
        admin.execute("select public.maintain_readings_partitions()")


@pytest.mark.parametrize(
    "statement",
    [
        "truncate public.audit_log",
        "truncate public.profiles cascade",
        "create trigger zz after insert on public.daily_metrics"
        " for each row execute function public.touch_updated_at()",
    ],
)
def test_clients_cannot_use_structural_privileges(admin: psycopg.Connection, statement: str) -> None:
    with pytest.raises(psycopg.errors.InsufficientPrivilege), session(admin, "authenticated", USER_A):
        admin.execute(statement)


def test_clients_cannot_take_exclusive_locks(admin: psycopg.Connection, db_profile: str) -> None:
    if db_profile != "hosted":
        pytest.skip(
            "adversarial defaults grant UPDATE/DELETE, which also allow LOCK; 0012 does not remove CRUD"
        )
    with pytest.raises(psycopg.errors.InsufficientPrivilege), session(admin, "authenticated", USER_A):
        admin.execute("lock table public.audit_log in access exclusive mode")


# ------------------------------------------------------------------ functions


def test_function_execute_matrix(admin: psycopg.Connection) -> None:
    rows = admin.execute(
        """select regexp_replace(p.oid::regprocedure::text, '^public\\.|public\\.|\\s', '', 'g'),
                  has_function_privilege('anon', p.oid, 'EXECUTE'),
                  has_function_privilege('authenticated', p.oid, 'EXECUTE')
           from pg_proc p where p.pronamespace = 'public'::regnamespace"""
    ).fetchall()
    anon = {name for name, a, _ in rows if a}
    authenticated = {name for name, _, a in rows if a}
    assert anon == TRIGGER_FUNCTIONS  # only trigger functions, via PUBLIC; uncallable directly
    assert authenticated == CLIENT_RPCS | TRIGGER_FUNCTIONS


def test_trigger_functions_cannot_be_called_directly(admin: psycopg.Connection) -> None:
    with pytest.raises(psycopg.errors.FeatureNotSupported), session(admin, "anon"):
        admin.execute("select public.touch_updated_at()")


def test_anon_cannot_call_rpcs(admin: psycopg.Connection) -> None:
    with pytest.raises(psycopg.errors.InsufficientPrivilege), session(admin, "anon"):
        admin.execute("select * from public.issue_invite(array['steps']::public.metric_key[])")


# ------------------------------------------------------------------ application behaviour


def test_signup_trigger_creates_account_rows(admin: psycopg.Connection) -> None:
    new_user = uuid.uuid4()
    with session(admin, "postgres"):
        admin.execute("insert into auth.users (id, email) values (%s, 'new@test.invalid')", (new_user,))
        counts = admin.execute(
            "select (select count(*) from public.profiles where id = %s),"
            " (select count(*) from public.preferences where user_id = %s),"
            " (select count(*) from public.subscriptions where user_id = %s)",
            (new_user, new_user, new_user),
        ).fetchone()
    assert counts == (1, 1, 1)


def test_profile_and_preferences_owner_operations(admin: psycopg.Connection, db_profile: str) -> None:
    with session(admin, "authenticated", USER_A):
        assert admin.execute("select id from public.profiles").fetchall() == [(USER_A,)]
        assert admin.execute("update public.profiles set timezone = 'UTC' returning id").fetchall() == [
            (USER_A,)
        ]
        assert (
            admin.execute("update public.profiles set timezone = 'UTC' where id = %s", (USER_B,)).rowcount
            == 0
        )
        assert admin.execute("update public.preferences set exam_mode = false").rowcount == 1
        assert admin.execute("select count(*) from public.subscriptions").fetchone() == (1,)
        # Read-only by design: hosted has no UPDATE privilege; under adversarial defaults the
        # privilege exists but RLS (no update policy) still lets nothing change.
        if db_profile == "hosted":
            with pytest.raises(psycopg.errors.InsufficientPrivilege), admin.transaction():
                admin.execute("update public.subscriptions set plan = 'plus'")
        else:
            assert admin.execute("update public.subscriptions set plan = 'plus'").rowcount == 0


def test_daily_metrics_owner_isolation(admin: psycopg.Connection) -> None:
    with session(admin, "authenticated", USER_A):
        admin.execute(
            "insert into public.daily_metrics (user_id, metric, day, value, unit)"
            " values (%s, 'restingHeartRate', '2026-11-20', 60, 'bpm')",
            (USER_A,),
        )
        assert admin.execute("select count(*) from public.daily_metrics").fetchone() == (1,)
        with pytest.raises(psycopg.errors.InsufficientPrivilege), admin.transaction():
            admin.execute(
                "insert into public.daily_metrics (user_id, metric, day, value, unit)"
                " values (%s, 'restingHeartRate', '2026-11-20', 60, 'bpm')",
                (USER_B,),
            )
        claim(admin, USER_B)
        assert admin.execute("select count(*) from public.daily_metrics").fetchone() == (0,)


def test_sharing_rpcs_and_sequence_backed_inserts(admin: psycopg.Connection) -> None:
    """The whole sharing flow through the real RPCs (fixed by 0013), as `authenticated`."""
    with session(admin, "authenticated", USER_A):
        admin.execute(
            "insert into public.daily_metrics (user_id, metric, day, value, unit)"
            " values (%s, 'restingHeartRate', current_date, 61, 'bpm'),"
            " (%s, 'steps', current_date, 5000, 'steps')",
            (USER_A, USER_A),
        )
        issued = admin.execute(
            "select code from public.issue_invite(array['restingHeartRate']::public.metric_key[], 'test')"
        ).fetchone()
        assert issued is not None

        claim(admin, USER_B)
        assert admin.execute("select status from public.redeem_invite('WRONGCODE')").fetchone() == (
            "invalid",
        )
        redeemed = admin.execute(
            "select status, owner_id from public.redeem_invite(%s)", (issued[0],)
        ).fetchone()
        assert redeemed == ("redeemed", USER_A)
        # get_shared_daily_metrics writes audit_log (bigserial) as its owner, then reads.
        shared = admin.execute(
            "select metric::text, value from public.get_shared_daily_metrics(%s)", (USER_A,)
        )
        assert shared.fetchall() == [("restingHeartRate", 61.0)]  # only the granted metric
        assert admin.execute("select count(*) from public.daily_metrics").fetchone() == (0,)  # no direct read
        share_id = admin.execute("select id from public.shares where owner_id = %s", (USER_A,)).fetchone()
        assert share_id is not None
        admin.execute("select public.revoke_share(%s)", (share_id[0],))
        with pytest.raises(psycopg.errors.RaiseException, match="no active share"), admin.transaction():
            admin.execute("select * from public.get_shared_daily_metrics(%s)", (USER_A,))

        claim(admin, USER_A)
        admin.execute("select public.revoke_invite(%s)", (issued[0],))
        audit = admin.execute("select count(*) from public.audit_log").fetchone()
        assert audit is not None and audit[0] >= 4  # issued, redeemed, read, share revoked, invite revoked
        admin.execute("select public.request_account_deletion()")
        admin.execute("select public.cancel_account_deletion()")
        assert admin.execute("select cancelled_at is not null from public.deletion_requests").fetchone() == (
            True,
        )
        note = admin.execute("select public.enqueue_notification('system', 'Test', 'Body')").fetchone()
        assert note is not None
        assert admin.execute("select count(*) from public.notifications").fetchone() == (1,)

        admin.execute("set local role postgres")
        attempts = admin.execute(
            "select count(*) filter (where not succeeded), count(*) filter (where succeeded)"
            " from public.invite_attempts where actor_id = %s",
            (USER_B,),
        ).fetchone()
        assert attempts == (1, 1)


# ------------------------------------------------------------------ migration behaviour


def test_0012_is_idempotent(admin: psycopg.Connection) -> None:
    before_privs = app_privileges(admin)
    before_defaults = admin.execute(f"select * from ({DEFAULT_ACL_SQL}) s order by 1, 2, 3").fetchall()  # noqa: S608
    with admin.transaction(force_rollback=True):
        admin.execute("set local role postgres")
        admin.execute(migration_0012())
        admin.execute("set local role none")
        assert app_privileges(admin) == before_privs
        after = admin.execute(f"select * from ({DEFAULT_ACL_SQL}) s order by 1, 2, 3").fetchall()  # noqa: S608
        assert after == before_defaults


@pytest.mark.parametrize(
    ("setup", "message"),
    [
        ("alter role service_role rename to zz_service_role", "required roles are missing"),
        ("alter table public.audit_log rename to zz_audit_log", "expected objects are missing"),
        ("set local role vitaliq_ingest", "must run as postgres"),
    ],
    ids=["missing-role", "missing-table", "wrong-role"],
)
def test_0012_fails_clearly_when_assumptions_break(
    admin: psycopg.Connection, setup: str, message: str
) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute(setup)
        with pytest.raises(psycopg.errors.RaiseException, match=message), admin.transaction():
            admin.execute(migration_0012())
