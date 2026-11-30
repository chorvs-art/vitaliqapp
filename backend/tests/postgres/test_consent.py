"""Per-source consent (0017) on a disposable PostgreSQL: enforced by the API inside the write
transaction, recorded per grant, withdrawable but not rewritable by the client."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from tests.conftest import USER_A, TokenFactory, auth, fixture_batch
from tests.postgres.test_postgres_api import INGEST, api, owners  # noqa: F401 - fixture reuse


def as_user(
    admin_url: str, user: uuid.UUID, query: str, params: tuple[Any, ...] = ()
) -> list[tuple[Any, ...]]:
    with psycopg.connect(admin_url, autocommit=True) as conn, conn.transaction():
        conn.execute("set local role authenticated")
        claims = json.dumps({"sub": str(user), "role": "authenticated"})
        conn.execute("select set_config('request.jwt.claims', %s, true)", (claims,))
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else []


@pytest.fixture
def withdrawn(pg_admin_url: str) -> Iterator[None]:
    """USER_A withdraws Health Connect consent for one test; restored afterwards."""
    as_user(
        pg_admin_url,
        USER_A,
        "update public.source_consents set withdrawn_at = now()"
        " where provider = 'health_connect' and withdrawn_at is null",
    )
    yield
    with psycopg.connect(pg_admin_url, autocommit=True) as conn:
        conn.execute(
            "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
            " values (%s, 'health_connect', array['restingHeartRate']::public.metric_key[], 'test')",
            (USER_A,),
        )


def test_withdrawn_consent_blocks_storage(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
    withdrawn: None,
) -> None:
    body = fixture_batch()
    response = api.post(INGEST, json=body, headers=auth(make_token(USER_A)))
    assert response.status_code == 403
    assert response.json() == {"detail": "consent_required", "stored": False}
    assert owners(admin, body["batch_id"]) == []
    assert admin.execute("select count(*) from public.readings where user_id = %s", (USER_A,)).fetchone() == (
        0,
    )


def test_stored_batch_records_last_sync(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    admin.execute("delete from public.connections where user_id = %s", (USER_A,))
    assert api.post(INGEST, json=fixture_batch(), headers=auth(make_token(USER_A))).status_code == 201
    row = admin.execute(
        "select status, last_sync_at is not null from public.connections"
        " where user_id = %s and provider = 'health_connect'",
        (USER_A,),
    ).fetchone()
    assert row == ("connected", True)


def test_client_can_grant_and_withdraw_but_not_rewrite(pg_admin_url: str, withdrawn: None) -> None:
    rows = as_user(
        pg_admin_url,
        USER_A,
        "select provider, withdrawn_at is not null from public.source_consents"
        " where provider = 'health_connect'",
    )
    assert ("health_connect", True) in rows
    for statement in (
        "update public.source_consents set metrics = array['steps']::public.metric_key[]",
        "update public.source_consents set granted_at = now() - interval '1 year'",
        "delete from public.source_consents",
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            as_user(pg_admin_url, USER_A, statement)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        # Backdated grant refused by the insert policy.
        as_user(
            pg_admin_url,
            USER_A,
            "insert into public.source_consents (user_id, provider, metrics, purpose_version, granted_at)"
            " values (%s, 'oura', array['steps']::public.metric_key[], 'v1', now() - interval '1 day')",
            (USER_A,),
        )
    other = uuid.UUID(int=99)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        as_user(
            pg_admin_url,
            USER_A,
            "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
            " values (%s, 'oura', array['steps']::public.metric_key[], 'v1')",
            (other,),
        )


def test_one_active_grant_per_provider(pg_admin_url: str) -> None:
    with pytest.raises(psycopg.errors.UniqueViolation):
        as_user(
            pg_admin_url,
            USER_A,
            "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
            " values (%s, 'health_connect', array['steps']::public.metric_key[], 'v2')",
            (USER_A,),
        )
