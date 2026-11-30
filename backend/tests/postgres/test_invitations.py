"""Invitation RPCs after migration 0013, against real PostgreSQL. TEST-ONLY synthetic users.

Every RPC call here runs in its own COMMITTED transaction as `authenticated` (JWT claims set the
way PostgREST sets them), exactly like one PostgREST request. Outcomes are then checked from a
separate connection, so a test only passes if the rows really persisted. Rows created by these
tests are deleted before and after each test.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import psycopg
import pytest

from tests.conftest import USER_A, USER_B
from tests.postgres.conftest import MIGRATIONS

USER_C = uuid.UUID("00000000-0000-4000-8000-00000000000c")
USER_D = uuid.UUID("00000000-0000-4000-8000-00000000000d")
USER_E = uuid.UUID("00000000-0000-4000-8000-00000000000e")
USERS = [USER_A, USER_B, USER_C, USER_D, USER_E]

CODE_RE = re.compile(r"^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$")
ALPHABET = set("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
THRESHOLD = 10


# ------------------------------------------------------------------ helpers


@pytest.fixture(autouse=True)
def _invite_rows(pg_admin_url: str) -> Iterator[None]:
    def wipe() -> None:
        with psycopg.connect(pg_admin_url, autocommit=True) as conn:
            conn.execute("delete from public.invite_attempts where actor_id = any(%s)", (USERS,))
            conn.execute(
                "delete from public.shares where owner_id = any(%s) or viewer_id = any(%s)", (USERS, USERS)
            )
            conn.execute("delete from public.invites where owner_id = any(%s)", (USERS,))
            conn.execute(
                "delete from public.audit_log where actor_id = any(%s) or subject_id = any(%s)",
                (USERS, USERS),
            )

    with psycopg.connect(pg_admin_url, autocommit=True) as conn:
        for user in (USER_C, USER_D, USER_E):
            conn.execute(
                "insert into auth.users (id, email) values (%s, %s) on conflict (id) do nothing",
                (user, f"{str(user)[-1]}@test.invalid"),
            )
    wipe()
    yield
    wipe()


def call(url: str, user: uuid.UUID | None, query: str, params: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    """One committed transaction as `authenticated`, like one PostgREST RPC request."""
    with psycopg.connect(url, autocommit=True) as conn, conn.transaction():
        conn.execute("set local role authenticated")
        if user is not None:
            claims = json.dumps({"sub": str(user), "role": "authenticated"})
            conn.execute("select set_config('request.jwt.claims', %s, true)", (claims,))
        return conn.execute(query, params).fetchall()


def issue(url: str, owner: uuid.UUID, metrics: str = "{restingHeartRate}", **kw: Any) -> tuple[str, Any]:
    args = ["%s::public.metric_key[]"]
    params: list[Any] = [metrics]
    if "label" in kw:
        args.append("p_label => %s")
        params.append(kw["label"])
    if "ttl" in kw:
        args.append("p_ttl => %s::interval")
        params.append(kw["ttl"])
    [row] = call(
        url,
        owner,
        f"select code, expires_at from public.issue_invite({', '.join(args)})",  # noqa: S608 - fixed fragments
        tuple(params),
    )
    return row[0], row[1]


def redeem(url: str, user: uuid.UUID, code: str) -> tuple[Any, ...]:
    [row] = call(url, user, "select status, owner_id, metrics::text[] from public.redeem_invite(%s)", (code,))
    return tuple(row)


def failures(admin: psycopg.Connection, user: uuid.UUID) -> int:
    row = admin.execute(
        "select count(*) from public.invite_attempts where actor_id = %s and not succeeded", (user,)
    ).fetchone()
    assert row is not None
    return int(row[0])


def shares(admin: psycopg.Connection) -> list[tuple[Any, ...]]:
    return admin.execute(
        "select owner_id, viewer_id, metrics::text[], revoked_at is null from public.shares"
        " where owner_id = any(%s) order by granted_at",
        (USERS,),
    ).fetchall()


def add_failures(admin: psycopg.Connection, user: uuid.UUID, n: int, age: str = "0 seconds") -> None:
    admin.execute(
        "insert into public.invite_attempts (actor_id, attempted, succeeded, at)"
        " select %s, 'sha256:test', false, now() - %s::interval from generate_series(1, %s)",
        (user, age, n),
    )


# ------------------------------------------------------------------ issue_invite


def test_issue_invite_returns_and_stores_the_invite(pg_admin_url: str, admin: psycopg.Connection) -> None:
    code, expires_at = issue(pg_admin_url, USER_A, "{restingHeartRate,steps}", label="Mum")
    assert CODE_RE.match(code)
    row = admin.execute(
        "select owner_id, metrics::text[], label, expires_at, used_at, revoked_at,"
        " expires_at - created_at from public.invites where code = %s",
        (code,),
    ).fetchone()
    assert row is not None
    owner, metrics, label, stored_expiry, used_at, revoked_at, ttl = row
    assert (owner, metrics, label, used_at, revoked_at) == (
        USER_A,
        ["restingHeartRate", "steps"],
        "Mum",
        None,
        None,
    )
    assert stored_expiry == expires_at  # returned value is the stored value
    assert str(ttl) == "7 days, 0:00:00"  # default TTL from 0003
    audit = admin.execute(
        "select count(*) from public.audit_log where actor_id = %s and action = 'invite.issued'", (USER_A,)
    ).fetchone()
    assert audit == (1,)


def test_issue_invite_custom_ttl(pg_admin_url: str, admin: psycopg.Connection) -> None:
    code, _ = issue(pg_admin_url, USER_A, ttl="2 hours")
    ttl = admin.execute(
        "select expires_at - created_at from public.invites where code = %s", (code,)
    ).fetchone()
    assert ttl is not None and str(ttl[0]) == "2:00:00"


def test_issue_invite_owner_is_always_the_caller(pg_admin_url: str, admin: psycopg.Connection) -> None:
    code, _ = issue(pg_admin_url, USER_B)
    assert admin.execute("select owner_id from public.invites where code = %s", (code,)).fetchone() == (
        USER_B,
    )


def test_issue_invite_requires_a_user(pg_admin_url: str) -> None:
    with pytest.raises(psycopg.errors.RaiseException, match="not authenticated"):
        call(pg_admin_url, None, "select * from public.issue_invite('{steps}'::public.metric_key[])")
    with (
        pytest.raises(psycopg.errors.InsufficientPrivilege),
        psycopg.connect(pg_admin_url, autocommit=True) as conn,
        conn.transaction(),
    ):
        conn.execute("set local role anon")
        conn.execute("select * from public.issue_invite('{steps}'::public.metric_key[])")


def test_issue_invite_rejects_an_empty_grant(pg_admin_url: str) -> None:
    with pytest.raises(psycopg.errors.RaiseException, match="at least one metric"):
        issue(pg_admin_url, USER_A, "{}")


def test_issue_invite_caps_live_codes(pg_admin_url: str, admin: psycopg.Connection) -> None:
    codes = [issue(pg_admin_url, USER_A)[0] for _ in range(10)]
    assert len(set(codes)) == 10
    with pytest.raises(psycopg.errors.RaiseException, match="too many active invite codes"):
        issue(pg_admin_url, USER_A)
    call(pg_admin_url, USER_A, "select public.revoke_invite(%s)", (codes[0],))
    issue(pg_admin_url, USER_A)  # a revoked code no longer counts
    live = admin.execute(
        "select count(*) from public.invites where owner_id = %s and revoked_at is null", (USER_A,)
    ).fetchone()
    assert live == (10,)


def test_concurrent_issue_cannot_exceed_the_cap(pg_admin_url: str, admin: psycopg.Connection) -> None:
    for _ in range(8):
        issue(pg_admin_url, USER_A)
    query = "select code from public.issue_invite('{restingHeartRate}'::public.metric_key[])"
    outcomes = concurrent(pg_admin_url, [(USER_A, query, ()) for _ in range(6)])
    assert sorted("error" if o == "error" else "ok" for o in outcomes) == ["error"] * 4 + ["ok"] * 2
    live = admin.execute("select count(*) from public.invites where owner_id = %s", (USER_A,)).fetchone()
    assert live == (10,)


# ------------------------------------------------------------------ redeem_invite


def test_valid_code_redeems(pg_admin_url: str, admin: psycopg.Connection) -> None:
    code, _ = issue(pg_admin_url, USER_A, "{restingHeartRate,steps}")
    assert redeem(pg_admin_url, USER_B, code) == ("redeemed", USER_A, ["restingHeartRate", "steps"])
    assert shares(admin) == [(USER_A, USER_B, ["restingHeartRate", "steps"], True)]
    invite = admin.execute("select used_by, used_at is not null from public.invites where code = %s", (code,))
    assert invite.fetchone() == (USER_B, True)
    attempt = admin.execute(
        "select succeeded, attempted from public.invite_attempts where actor_id = %s", (USER_B,)
    ).fetchall()
    assert len(attempt) == 1 and attempt[0][0] is True
    assert attempt[0][1].startswith("sha256:") and code not in attempt[0][1]  # raw code not stored
    audit = admin.execute(
        "select actor_id, subject_id from public.audit_log where action = 'invite.redeemed'"
        " and actor_id = %s",
        (USER_B,),
    ).fetchall()
    assert audit == [(USER_B, USER_A)]


def test_code_is_normalised_before_lookup(pg_admin_url: str) -> None:
    code, _ = issue(pg_admin_url, USER_A)
    typed = f" {code[:4].lower()}-{code[4:].lower()} "
    assert redeem(pg_admin_url, USER_B, typed)[0] == "redeemed"


def test_a_second_invite_from_the_same_owner_replaces_the_live_share(
    pg_admin_url: str, admin: psycopg.Connection
) -> None:
    first, _ = issue(pg_admin_url, USER_A, "{steps}")
    second, _ = issue(pg_admin_url, USER_A, "{restingHeartRate}")
    assert redeem(pg_admin_url, USER_B, first)[0] == "redeemed"
    assert redeem(pg_admin_url, USER_B, second)[0] == "redeemed"
    assert shares(admin) == [(USER_A, USER_B, ["restingHeartRate"], True)]  # one live share, new metrics


def test_a_legacy_format_code_still_redeems(pg_admin_url: str, admin: psycopg.Connection) -> None:
    admin.execute(
        "insert into public.invites (code, owner_id, metrics, expires_at)"
        " values ('ABCD2345', %s, '{steps}', now() + interval '1 day')",
        (USER_A,),
    )
    assert redeem(pg_admin_url, USER_B, "ABCD 2345")[:2] == ("redeemed", USER_A)


@pytest.mark.parametrize("case", ["unknown", "expired", "revoked", "used", "own"])
def test_every_unusable_code_gets_the_same_generic_answer(
    pg_admin_url: str, admin: psycopg.Connection, case: str
) -> None:
    code, _ = issue(pg_admin_url, USER_A)
    redeemer = USER_B
    if case == "unknown":
        code = "ZZZZ9999"
    elif case == "expired":
        admin.execute(
            "update public.invites set expires_at = now() - interval '1 second' where code = %s", (code,)
        )
    elif case == "revoked":
        call(pg_admin_url, USER_A, "select public.revoke_invite(%s)", (code,))
    elif case == "used":
        assert redeem(pg_admin_url, USER_C, code)[0] == "redeemed"
    elif case == "own":
        redeemer = USER_A
    before = shares(admin)
    assert redeem(pg_admin_url, redeemer, code) == ("invalid", None, None)
    assert failures(admin, redeemer) == 1  # persisted after the RPC transaction committed
    assert shares(admin) == before  # no share created or changed


def test_redeem_requires_a_user(pg_admin_url: str, admin: psycopg.Connection) -> None:
    code, _ = issue(pg_admin_url, USER_A)
    with pytest.raises(psycopg.errors.RaiseException, match="not authenticated"):
        call(pg_admin_url, None, "select * from public.redeem_invite(%s)", (code,))
    with (
        pytest.raises(psycopg.errors.InsufficientPrivilege),
        psycopg.connect(pg_admin_url, autocommit=True) as conn,
        conn.transaction(),
    ):
        conn.execute("set local role anon")
        conn.execute("select * from public.redeem_invite(%s)", (code,))
    assert admin.execute(
        "select count(*) from public.invite_attempts where actor_id = any(%s)", (USERS,)
    ).fetchone() == (0,)
    assert admin.execute("select used_at from public.invites where code = %s", (code,)).fetchone() == (None,)


# ------------------------------------------------------------------ durable failed attempts


def test_failed_attempt_is_visible_to_a_separate_transaction(pg_admin_url: str) -> None:
    assert redeem(pg_admin_url, USER_B, "NOPE2345")[0] == "invalid"
    # Fresh connection, fresh transaction: the row must have been committed by the RPC call.
    with psycopg.connect(pg_admin_url, autocommit=True) as other:
        rows = other.execute(
            "select succeeded, attempted, at > now() - interval '1 minute'"
            " from public.invite_attempts where actor_id = %s",
            (USER_B,),
        ).fetchall()
    assert rows == [(False, rows[0][1], True)]
    assert rows[0][1].startswith("sha256:") and "NOPE2345" not in rows[0][1]


def test_threshold_boundary(pg_admin_url: str, admin: psycopg.Connection) -> None:
    code, _ = issue(pg_admin_url, USER_A)
    add_failures(admin, USER_B, THRESHOLD - 2)  # 8 recorded
    assert redeem(pg_admin_url, USER_B, "BAD22222")[0] == "invalid"  # 9th failure, allowed
    assert failures(admin, USER_B) == THRESHOLD - 1
    assert redeem(pg_admin_url, USER_B, "BAD33333")[0] == "invalid"  # 10th failure, allowed
    assert failures(admin, USER_B) == THRESHOLD
    assert redeem(pg_admin_url, USER_B, "BAD44444") == ("rate_limited", None, None)  # 11th refused
    assert failures(admin, USER_B) == THRESHOLD  # refusals are not counted
    # Even a valid code is refused while limited, and nothing is redeemed.
    assert redeem(pg_admin_url, USER_B, code) == ("rate_limited", None, None)
    assert admin.execute("select used_at from public.invites where code = %s", (code,)).fetchone() == (None,)
    assert shares(admin) == []
    # The limit is per redeeming user: someone else is unaffected.
    assert redeem(pg_admin_url, USER_C, code)[0] == "redeemed"


def test_window_is_rolling_15_minutes(pg_admin_url: str, admin: psycopg.Connection) -> None:
    add_failures(admin, USER_B, THRESHOLD - 1)
    add_failures(admin, USER_B, 1, age="14 minutes 59 seconds")  # still inside the window
    assert redeem(pg_admin_url, USER_B, "BAD22222")[0] == "rate_limited"
    admin.execute(
        "update public.invite_attempts set at = now() - interval '15 minutes 1 second'"
        " where actor_id = %s and at < now() - interval '14 minutes'",
        (USER_B,),
    )
    assert redeem(pg_admin_url, USER_B, "BAD33333")[0] == "invalid"  # the old one aged out
    old = admin.execute(
        "select count(*) from public.invite_attempts"
        " where actor_id = %s and at < now() - interval '15 minutes'",
        (USER_B,),
    ).fetchone()
    assert old == (1,)  # history is kept, just no longer counted


def test_unexpected_error_leaves_no_partial_redemption(pg_admin_url: str, admin: psycopg.Connection) -> None:
    code, _ = issue(pg_admin_url, USER_A)
    admin.execute("alter table public.shares add constraint zz_block_new_shares check (false) not valid")
    try:
        with pytest.raises(psycopg.errors.CheckViolation):
            redeem(pg_admin_url, USER_B, code)
    finally:
        admin.execute("alter table public.shares drop constraint zz_block_new_shares")
    assert admin.execute(
        "select used_at, used_by from public.invites where code = %s", (code,)
    ).fetchone() == (
        None,
        None,
    )
    assert admin.execute(
        "select count(*) from public.invite_attempts where actor_id = %s", (USER_B,)
    ).fetchone() == (0,)
    assert shares(admin) == []
    assert redeem(pg_admin_url, USER_B, code)[0] == "redeemed"  # the invite is still usable


# ------------------------------------------------------------------ concurrency


def concurrent(url: str, calls: list[tuple[uuid.UUID, str, tuple[Any, ...]]]) -> list[Any]:
    """Run each (user, query, params) in its own connection and transaction, all released at once.

    Every thread connects, opens its transaction and sets role and claims BEFORE the barrier, so
    the RPC statements really overlap in the database. Each transaction commits on success.
    Returns the fetched rows, or "error" if the RPC raised.
    """
    barrier = threading.Barrier(len(calls))

    def run(i: int) -> Any:
        user, query, params = calls[i]
        with psycopg.connect(url, autocommit=True) as conn:
            try:
                with conn.transaction():
                    conn.execute("set local role authenticated")
                    claims = json.dumps({"sub": str(user), "role": "authenticated"})
                    conn.execute("select set_config('request.jwt.claims', %s, true)", (claims,))
                    barrier.wait(timeout=30)
                    return conn.execute(query, params).fetchall()
            except psycopg.errors.RaiseException:
                return "error"

    with ThreadPoolExecutor(max_workers=len(calls)) as pool:
        return list(pool.map(run, range(len(calls)), timeout=60))


REDEEM = "select status from public.redeem_invite(%s)"


def test_concurrent_failures_cannot_pass_the_threshold_together(
    pg_admin_url: str, admin: psycopg.Connection
) -> None:
    results = concurrent(pg_admin_url, [(USER_B, REDEEM, (f"BAD{i:05d}",)) for i in range(20)])
    statuses = sorted(rows[0][0] for rows in results)
    assert statuses == ["invalid"] * THRESHOLD + ["rate_limited"] * (20 - THRESHOLD)
    assert failures(admin, USER_B) == THRESHOLD


def test_concurrent_redemption_by_one_user_succeeds_once(
    pg_admin_url: str, admin: psycopg.Connection
) -> None:
    code, _ = issue(pg_admin_url, USER_A)
    results = concurrent(pg_admin_url, [(USER_B, REDEEM, (code,)) for _ in range(8)])
    assert sorted(rows[0][0] for rows in results) == ["invalid"] * 7 + ["redeemed"]
    assert len(shares(admin)) == 1


def test_concurrent_redemption_by_different_users_succeeds_once(
    pg_admin_url: str, admin: psycopg.Connection
) -> None:
    code, _ = issue(pg_admin_url, USER_A)
    users = [USER_B, USER_C, USER_D, USER_E]
    results = concurrent(pg_admin_url, [(u, REDEEM, (code,)) for u in users])
    statuses = [rows[0][0] for rows in results]
    winners = [u for u, status in zip(users, statuses, strict=True) if status == "redeemed"]
    assert len(winners) == 1
    assert sorted(statuses) == ["invalid"] * 3 + ["redeemed"]
    assert shares(admin) == [(USER_A, winners[0], ["restingHeartRate"], True)]
    assert admin.execute("select used_by from public.invites where code = %s", (code,)).fetchone() == (
        winners[0],
    )


# ------------------------------------------------------------------ code generation


def test_generated_codes_have_the_established_format_and_do_not_repeat(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute("set local role postgres")
        codes = [
            c for (c,) in admin.execute("select public.generate_invite_code() from generate_series(1, 5000)")
        ]
    assert all(CODE_RE.match(c) for c in codes)
    assert len(set(codes)) == len(codes)
    assert set("".join(codes)) == ALPHABET  # every symbol occurs; none outside the alphabet
    assert sorted(codes) != codes  # no monotonic/sequential output
    # A sample cannot prove cryptographic strength; the source is the property that matters.
    src = admin.execute(
        "select prosrc from pg_proc where oid = 'public.generate_invite_code()'::regprocedure"
    )
    body = src.fetchone()
    assert body is not None and "extensions.gen_random_bytes" in body[0] and "random()" not in body[0]


# ------------------------------------------------------------------ contract and privileges


def test_function_contracts_and_privileges(admin: psycopg.Connection) -> None:
    rows = admin.execute(
        """select p.proname, pg_get_function_result(p.oid), p.prosecdef, p.proconfig::text,
                  has_function_privilege('public', p.oid, 'EXECUTE'),
                  has_function_privilege('anon', p.oid, 'EXECUTE'),
                  has_function_privilege('authenticated', p.oid, 'EXECUTE')
           from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('issue_invite', 'redeem_invite', 'generate_invite_code')
           order by 1"""
    ).fetchall()
    assert rows == [
        ("generate_invite_code", "text", False, '{"search_path=pg_catalog, pg_temp"}', False, False, False),
        (
            "issue_invite",
            "TABLE(code text, expires_at timestamp with time zone)",
            True,
            '{"search_path=public, pg_temp"}',
            False,
            False,
            True,
        ),
        (
            "redeem_invite",
            "TABLE(status text, owner_id uuid, metrics metric_key[])",
            True,
            '{"search_path=public, pg_temp"}',
            False,
            False,
            True,
        ),
    ]


def _0013() -> str:
    [path] = sorted(Path(MIGRATIONS).glob("0013_*.sql"))
    return path.read_text(encoding="utf-8")


def test_0013_can_be_reapplied(admin: psycopg.Connection) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute("set local role postgres")
        admin.execute(_0013())
        assert admin.execute(
            "select has_function_privilege('anon', 'public.redeem_invite(text)', 'EXECUTE')"
        ).fetchone() == (False,)


@pytest.mark.parametrize(
    ("setup", "message"),
    [
        (
            "alter function extensions.gen_random_bytes(integer) rename to zz_gen_random_bytes",
            "gen_random_bytes",
        ),
        (
            "alter table public.invite_attempts rename column attempted to zz_attempted",
            "expected columns are missing",
        ),
        ("set local role vitaliq_ingest", "must run as postgres"),
    ],
    ids=["no-pgcrypto", "missing-column", "wrong-role"],
)
def test_0013_fails_clearly_when_assumptions_break(
    admin: psycopg.Connection, setup: str, message: str
) -> None:
    with admin.transaction(force_rollback=True):
        admin.execute(setup)
        with pytest.raises(psycopg.errors.RaiseException, match=message), admin.transaction():
            admin.execute(_0013())
