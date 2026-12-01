"""Export (GET /v1/me/export) and account deletion (0018) on a disposable PostgreSQL."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from tests.conftest import USER_A, USER_B, TokenFactory, auth, fixture_batch
from tests.postgres.test_postgres_api import INGEST, api  # noqa: F401 - fixture reuse

EXPORT = "/v1/me/export"


@pytest.fixture(autouse=True)
def _reset_exports(pg_admin_url: str) -> Iterator[None]:
    def wipe() -> None:
        with psycopg.connect(pg_admin_url, autocommit=True) as conn:
            conn.execute("delete from public.audit_log where action = 'account.exported'")

    wipe()
    yield
    wipe()


def test_export_contains_only_the_callers_data(
    api: TestClient,  # noqa: F811
    make_token: TokenFactory,
) -> None:
    assert api.post(INGEST, json=fixture_batch(), headers=auth(make_token(USER_A))).status_code == 201
    response = api.get(EXPORT, headers=auth(make_token(USER_B)))
    assert response.status_code == 200
    data = response.json()
    assert data["format"] == "vitaliq.account-export.v1"
    assert [p["id"] for p in data["profile"]] == [str(USER_B)]
    assert data["readings"] == []  # A's readings are not visible to B
    mine = api.get(EXPORT, headers=auth(make_token(USER_A))).json()
    assert len(mine["readings"]) == 1 and mine["readings"][0]["provenance"] == "wearable"
    assert mine["consents"] and mine["consents"][0]["provider"] == "health_connect"
    assert "attachment" in response.headers["content-disposition"]
    assert all("token" not in d for d in mine["devices"])


def test_export_requires_a_token_and_is_rate_limited(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    assert api.get(EXPORT).status_code == 401
    for _ in range(5):
        assert api.get(EXPORT, headers=auth(make_token(USER_A))).status_code == 200
    limited = api.get(EXPORT, headers=auth(make_token(USER_A)))
    assert limited.status_code == 429
    assert limited.json() == {"detail": "export_limit_reached"}
    audited = admin.execute(
        "select count(*) from public.audit_log where actor_id = %s and action = 'account.exported'", (USER_A,)
    ).fetchone()
    assert audited == (5,)
    # Another account has its own limit.
    assert api.get(EXPORT, headers=auth(make_token(USER_B))).status_code == 200


def test_export_role_cannot_write_or_read_without_owner(pg_admin_url: str) -> None:
    with psycopg.connect(pg_admin_url, autocommit=True) as conn, conn.transaction(force_rollback=True):
        conn.execute("set local role vitaliq_export")
        assert conn.execute("select count(*) from public.readings").fetchone() == (0,)
        with pytest.raises(psycopg.errors.RaiseException):
            conn.execute("select public.begin_export()")
    for statement in (
        "delete from public.readings",
        "update public.profiles set email = 'x'",
        "insert into public.audit_log (action) values ('x')",
        "select token from public.push_tokens",
    ):
        with psycopg.connect(pg_admin_url, autocommit=True) as conn, conn.transaction(force_rollback=True):
            conn.execute("set local role vitaliq_export")
            conn.execute("select set_config('vitaliq.owner_id', %s, true)", (str(USER_A),))
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(statement)


def _as_user(url: str, user: uuid.UUID, query: str) -> list[tuple[Any, ...]]:
    with psycopg.connect(url, autocommit=True) as conn, conn.transaction():
        conn.execute("set local role authenticated")
        conn.execute(
            "select set_config('request.jwt.claims', %s, true)",
            (json.dumps({"sub": str(user), "role": "authenticated"}),),
        )
        return conn.execute(query).fetchall()


def test_deletion_request_withdraws_consent_and_blocks_uploads(
    api: TestClient,  # noqa: F811
    pg_admin_url: str,
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    try:
        [(when,)] = _as_user(pg_admin_url, USER_B, "select public.request_account_deletion()")
        assert when is not None
        active = admin.execute(
            "select count(*) from public.source_consents where user_id = %s and withdrawn_at is null",
            (USER_B,),
        ).fetchone()
        assert active == (0,)
        refused = api.post(INGEST, json=fixture_batch(), headers=auth(make_token(USER_B)))
        assert refused.status_code == 403
        # Export still works during the grace period.
        assert api.get(EXPORT, headers=auth(make_token(USER_B))).status_code == 200
        # Cancelling does not silently restore consent.
        _as_user(pg_admin_url, USER_B, "select public.cancel_account_deletion()")
        assert api.post(INGEST, json=fixture_batch(), headers=auth(make_token(USER_B))).status_code == 403
    finally:
        admin.execute("delete from public.deletion_requests where user_id = %s", (USER_B,))
        admin.execute(
            "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
            " values (%s, 'health_connect', array['restingHeartRate']::public.metric_key[], 'test')",
            (USER_B,),
        )


def test_purge_removes_every_personal_row(admin: psycopg.Connection[Any]) -> None:
    """A throwaway user gets a row in every personal table, then is purged."""
    victim = uuid.uuid4()
    other = USER_A
    admin.execute("insert into auth.users (id, email) values (%s, 'purge@test.invalid')", (victim,))
    with admin.transaction():
        admin.execute(
            "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
            " values (%s, 'health_connect', array['steps']::public.metric_key[], 't')",
            (victim,),
        )
        admin.execute(
            "insert into public.ingest_batches (user_id, batch_id, schema_version, content_sha256,"
            " reading_count, received_at) values (%s, gen_random_uuid(), 'v1', repeat('a', 64), 1, now())",
            (victim,),
        )
        admin.execute(
            "insert into public.readings (user_id, metric, value, unit, measured_at, source, provenance,"
            " quality, stream_key) values (%s, 'steps', 10, 'steps', now() - interval '1 day',"
            " 'health_connect', 'wearable', 'unassessed', 's')",
            (victim,),
        )
        admin.execute(
            "insert into public.daily_stream_metrics (user_id, series_id, stream_key, metric, basis, day,"
            " value, unit, sample_count) values (%s, 's#steps', 's', 'steps', 'steps', current_date, 1,"
            " 'steps', 1)",
            (victim,),
        )
        fid = admin.execute(
            "insert into public.findings (user_id, kind, first_seen, last_seen) values (%s, 'persistence',"
            " current_date, current_date) returning id",
            (victim,),
        ).fetchone()
        assert fid is not None
        admin.execute(
            "insert into public.explanations (finding_id, user_id, text, engine_version, gate_verdict)"
            " values (%s, %s, 't', '1', 'passed')",
            (fid[0], victim),
        )
        admin.execute(
            "insert into public.notifications (user_id, kind, title, body) values (%s, 'system', 't', 'b')",
            (victim,),
        )
        admin.execute(
            "insert into public.processing_runs (user_id, run_day, status, engine_version, started_at)"
            " values (%s, current_date, 'succeeded', '1', now())",
            (victim,),
        )
        admin.execute(
            "insert into public.data_gaps (user_id, series_id, metric, day)"
            " values (%s, 's', 'steps', current_date)",
            (victim,),
        )
        admin.execute(
            "insert into public.push_tokens (user_id, token, platform)"
            " values (%s, 'ExponentPushToken[purge]', 'ios')",
            (victim,),
        )
        admin.execute(
            "insert into public.shares (owner_id, viewer_id, metrics)"
            " values (%s, %s, array['steps']::public.metric_key[])",
            (victim, other),
        )
        admin.execute(
            "insert into public.deletion_requests (user_id, purge_after)"
            " values (%s, now() - interval '1 minute')",
            (victim,),
        )
        admin.execute(
            "insert into public.audit_log (actor_id, subject_id, action) values (%s, %s, 'test.event')",
            (victim, victim),
        )

    with admin.transaction():
        admin.execute("set local role postgres")
        purged = admin.execute("select public.purge_expired_accounts()").fetchone()
    assert purged is not None and purged[0] >= 1

    tables = admin.execute(
        """
        select c.relname, a.attname
        from pg_class c
        join pg_attribute a on a.attrelid = c.oid and not a.attisdropped
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
          and a.attname in ('user_id', 'owner_id', 'viewer_id', 'actor_id', 'subject_id', 'id')
          and c.relname <> 'kb_chunks'
        """
    ).fetchall()
    leftovers = []
    for table, column in tables:
        if column == "id" and table != "profiles":
            continue
        n = admin.execute(
            f"select count(*) from public.{table} where {column} = %s",  # noqa: S608 - catalog names
            (victim,),
        ).fetchone()
        if n and n[0]:
            leftovers.append(f"{table}.{column}")
    assert leftovers == []
    # Rows of other people are untouched.
    assert admin.execute("select count(*) from public.profiles where id = %s", (other,)).fetchone() == (1,)
