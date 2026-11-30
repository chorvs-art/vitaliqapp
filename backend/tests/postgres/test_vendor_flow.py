"""Google Health connection flow (0020, 0021) end to end on a disposable PostgreSQL, with a fake
Google. Exercises the real API routes, roles, RLS, encryption and ingestion path."""

from __future__ import annotations

import base64
import json
import os
import urllib.parse
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.security import JwksTokenVerifier
from app.main import create_app
from app.repositories.postgres import Database
from app.services.vendors import VendorService
from app.worker import pull_vendors
from tests.conftest import TEST_SUPABASE_URL, USER_A, USER_B, TokenFactory, auth
from tests.postgres.test_worker import pg_worker_url  # noqa: F401 - fixture reuse
from tests.test_vendors import FakeGoogle

KEY = base64.b64encode(os.urandom(32)).decode()
P = "google_health"


def settings_for(url: str, **extra: Any) -> Settings:
    base: dict[str, Any] = {
        "_env_file": None,
        "environment": "test",
        "auth_mode": "jwks",
        "supabase_url": TEST_SUPABASE_URL,
        "database_url": url,
        "database_connect_timeout_seconds": 2,
        "vendor_token_key": KEY,
        "public_base_url": "https://api.vitaliq.test",
        "google_health_client_id": "client-1",
        "google_health_client_secret": "secret-1",
    }
    base.update(extra)
    return Settings(**base)


@pytest.fixture
def google() -> FakeGoogle:
    return FakeGoogle()


@pytest.fixture
def api(pg_api_url: str, verifier: JwksTokenVerifier, google: FakeGoogle) -> Iterator[TestClient]:
    app = create_app(settings_for(pg_api_url), verifier=verifier)
    app.state.vendor_transport = google
    with TestClient(app, follow_redirects=False) as client:
        yield client


@pytest.fixture(autouse=True)
def _clean_vendor(pg_admin_url: str) -> Iterator[None]:
    def wipe() -> None:
        with psycopg.connect(pg_admin_url, autocommit=True) as conn:
            for table in ("vendor_tokens", "oauth_states"):
                conn.execute(f"delete from public.{table} where user_id = any(%s)", ([USER_A, USER_B],))  # noqa: S608
            conn.execute("delete from public.connections where provider = %s", (P,))
            conn.execute("delete from public.source_consents where provider = %s", (P,))

    wipe()
    yield
    wipe()


def consent(admin: psycopg.Connection[Any], user: Any = USER_A) -> None:
    admin.execute(
        "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
        " values (%s, %s, array['steps']::public.metric_key[], 'test')",
        (user, P),
    )


def connect(client: TestClient, token: str) -> str:
    r = client.post(f"/v1/connections/{P}/authorize", headers=auth(token))
    assert r.status_code == 200, r.text
    url = r.json()["authorization_url"]
    assert url.startswith("https://accounts.google.com/o/oauth2/v2/auth?")
    state = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)["state"][0]
    cb = client.get(f"/v1/connections/{P}/callback", params={"state": state, "code": "abc"})
    assert cb.status_code == 302
    return str(cb.headers["location"])


def status_of(client: TestClient, token: str) -> dict[str, Any]:
    r = client.get("/v1/connections", headers=auth(token))
    assert r.status_code == 200
    assert "acc-1" not in r.text and "ref-1" not in r.text  # never a token
    found: dict[str, Any] = next(c for c in r.json()["connections"] if c["provider"] == P)
    return found


def count_readings(admin: psycopg.Connection[Any], user: Any) -> int:
    row = admin.execute(
        "select count(*) from public.readings where user_id = %s and source = %s", (user, P)
    ).fetchone()
    return int(row[0]) if row else 0


def test_connect_verified_pull_idempotent_disconnect(
    api: TestClient, admin: psycopg.Connection[Any], make_token: TokenFactory, google: FakeGoogle
) -> None:
    token = make_token(USER_A)
    assert api.post(f"/v1/connections/{P}/authorize", headers=auth(token)).status_code == 403  # no consent
    consent(admin)
    assert connect(api, token) == f"vitaliqapp://connect?provider={P}&status=connected"
    row = admin.execute(
        "select access_token_enc, refresh_token_enc, link_state, external_user_id from public.vendor_tokens"
        " where user_id = %s",
        (USER_A,),
    ).fetchone()
    assert row is not None and b"acc-1" not in bytes(row[0]) and b"ref-1" not in bytes(row[1])
    assert (row[2], row[3]) == ("linked", "111111256096816351")
    st = status_of(api, token)
    assert st["status"] == "connected" and st["configured"] is True
    assert set(st["metrics"]) == {
        "restingHeartRate",
        "hrvRmssd",
        "respiratoryRate",
        "skinTemperature",
        "sleepSession",
        "steps",
    }

    r = api.post(f"/v1/connections/{P}/pull", headers=auth(token), params={"timezone": "Asia/Manila"})
    assert r.status_code == 200, r.text
    rows = admin.execute(
        "select metric::text, provenance, count(distinct stream_key) from public.readings"
        " where user_id = %s and source = %s group by 1, 2",
        (USER_A, P),
    ).fetchall()
    assert all(prov == "unknown" for _, prov, _ in rows)
    assert {m: n for m, _, n in rows}["steps"] == 2  # watch and phone stay separate streams
    before = count_readings(admin, USER_A)
    api.post(f"/v1/connections/{P}/pull", headers=auth(token), params={"timezone": "Asia/Manila"})
    assert count_readings(admin, USER_A) == before  # idempotent
    assert status_of(api, token)["last_sync_at"] is not None

    assert api.delete(f"/v1/connections/{P}", headers=auth(token)).status_code == 204
    assert any(c[1] == "https://oauth2.googleapis.com/revoke" for c in google.calls)
    assert admin.execute(
        "select count(*) from public.vendor_tokens where user_id = %s", (USER_A,)
    ).fetchone() == (0,)
    assert status_of(api, token)["status"] == "not_connected"


def test_account_not_linked_is_not_connected_until_verified(
    api: TestClient, admin: psycopg.Connection[Any], make_token: TokenFactory, google: FakeGoogle
) -> None:
    token = make_token(USER_A)
    consent(admin)
    google.linked = False
    assert connect(api, token).endswith("status=account_not_linked")
    st = status_of(api, token)
    assert (
        st["status"] == "account_not_linked" and st["signup_url"] == "https://fitbit.google.com/auth/signup"
    )
    assert api.post(f"/v1/connections/{P}/pull", headers=auth(token)).status_code == 409
    assert admin.execute(
        "select status, last_error from public.connections where user_id = %s and provider = %s", (USER_A, P)
    ).fetchone() == ("error", "account_not_linked")
    google.linked = True
    assert api.post(f"/v1/connections/{P}/verify", headers=auth(token)).json()["status"] == "connected"
    assert status_of(api, token)["status"] == "connected"


def test_no_health_scope_granted_stores_nothing(
    api: TestClient, admin: psycopg.Connection[Any], make_token: TokenFactory, google: FakeGoogle
) -> None:
    consent(admin)
    google.scope = "openid"
    assert connect(api, make_token(USER_A)).endswith("status=scopes_missing")
    assert admin.execute(
        "select count(*) from public.vendor_tokens where user_id = %s", (USER_A,)
    ).fetchone() == (0,)
    assert any(c[1] == "https://oauth2.googleapis.com/revoke" for c in google.calls)


def test_states_are_single_use_owned_and_expiring(
    api: TestClient, admin: psycopg.Connection[Any], make_token: TokenFactory
) -> None:
    consent(admin)
    r = api.post(f"/v1/connections/{P}/authorize", headers=auth(make_token(USER_A)))
    state = urllib.parse.parse_qs(urllib.parse.urlparse(r.json()["authorization_url"]).query)["state"][0]
    owner = admin.execute("select user_id from public.oauth_states where state = %s", (state,)).fetchone()
    assert owner == (USER_A,)  # the stored state, not the browser, decides whose account this is
    admin.execute(
        "update public.oauth_states set expires_at = now() - interval '1 second' where state = %s", (state,)
    )
    cb = api.get(f"/v1/connections/{P}/callback", params={"state": state, "code": "abc"})
    assert cb.headers["location"].endswith("status=invalid_state")
    unknown = api.get(f"/v1/connections/{P}/callback", params={"state": "x" * 43, "code": "abc"})
    assert unknown.headers["location"].endswith("status=invalid_state")
    declined = api.get(f"/v1/connections/{P}/callback", params={"error": "access_denied"})
    assert declined.headers["location"].endswith("status=declined")


def test_reused_state_is_refused(
    api: TestClient, admin: psycopg.Connection[Any], make_token: TokenFactory
) -> None:
    consent(admin)
    r = api.post(f"/v1/connections/{P}/authorize", headers=auth(make_token(USER_A)))
    state = urllib.parse.parse_qs(urllib.parse.urlparse(r.json()["authorization_url"]).query)["state"][0]
    first = api.get(f"/v1/connections/{P}/callback", params={"state": state, "code": "abc"})
    assert first.headers["location"].endswith("status=connected")
    again = api.get(f"/v1/connections/{P}/callback", params={"state": state, "code": "abc"})
    assert again.headers["location"].endswith("status=invalid_state")


def test_consent_withdrawal_blocks_pull_and_refresh_is_on_demand(
    api: TestClient, admin: psycopg.Connection[Any], make_token: TokenFactory, google: FakeGoogle
) -> None:
    token = make_token(USER_A)
    consent(admin)
    connect(api, token)
    admin.execute(
        "update public.vendor_tokens set expires_at = now() - interval '1 minute' where user_id = %s",
        (USER_A,),
    )
    google.calls.clear()
    assert api.post(f"/v1/connections/{P}/pull", headers=auth(token)).status_code == 200
    refreshes = [c for c in google.calls if c[1] == "https://oauth2.googleapis.com/token"]
    assert len(refreshes) == 1 and b"grant_type=refresh_token" in (refreshes[0][3] or b"")
    admin.execute(
        "update public.source_consents set withdrawn_at = now() where user_id = %s and provider = %s",
        (USER_A, P),
    )
    admin.execute("delete from public.readings where user_id = %s", (USER_A,))
    admin.execute("update public.vendor_tokens set last_pull_at = null where user_id = %s", (USER_A,))
    r = api.post(f"/v1/connections/{P}/pull", headers=auth(token))
    assert (r.status_code, r.json()["detail"]) == (403, "consent_required")
    assert count_readings(admin, USER_A) == 0


def test_retired_unconfigured_and_no_client_access(
    api: TestClient, pg_api_url: str, verifier: JwksTokenVerifier, pg_admin_url: str, make_token: TokenFactory
) -> None:
    token = make_token(USER_A)
    r = api.post("/v1/connections/fitbit/authorize", headers=auth(token))
    assert (r.status_code, r.json()["detail"]) == (410, "provider_retired_use_google_health")
    assert api.post("/v1/connections/oura/authorize", headers=auth(token)).status_code == 503
    bare = create_app(
        settings_for(pg_api_url, google_health_client_id=None, google_health_client_secret=None),
        verifier=verifier,
    )
    with TestClient(bare) as client:
        r = client.post(f"/v1/connections/{P}/authorize", headers=auth(token))
        assert (r.status_code, r.json()["detail"]) == (503, "provider_not_configured")
        listed = client.get("/v1/connections", headers=auth(token)).json()["connections"]
        assert all(not c["configured"] for c in listed)
    for role in ("anon", "authenticated"):
        for table in ("vendor_tokens", "oauth_states"):
            with (
                psycopg.connect(pg_admin_url, autocommit=True) as conn,
                conn.transaction(force_rollback=True),
            ):
                conn.execute(f"set local role {role}")
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    conn.execute(f"select * from public.{table}")  # noqa: S608 - fixed names


def test_worker_pulls_linked_accounts_and_isolates_failures(
    api: TestClient,
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
    google: FakeGoogle,
    pg_api_url: str,
    pg_worker_url: str,  # noqa: F811
) -> None:
    consent(admin)
    consent(admin, USER_B)
    connect(api, make_token(USER_A))
    # B's stored token is damaged: its pull must fail without stopping A's.
    admin.execute(
        "insert into public.vendor_tokens (user_id, provider, access_token_enc, link_state)"
        " values (%s, %s, '\\x01deadbeef', 'linked')",
        (USER_B, P),
    )
    db = Database(pg_api_url, max_size=2, timeout_seconds=5)
    db.open()
    try:
        service = VendorService(db, settings_for(pg_api_url), google)
        google.calls.clear()
        with psycopg.connect(pg_worker_url, autocommit=True, prepare_threshold=None) as conn:
            pulled, failed = pull_vendors(conn, service)
    finally:
        db.close()
    assert (pulled, failed) == (1, 1)
    assert count_readings(admin, USER_A) > 0
    assert "refresh_token" not in json.dumps([c[3].decode() if c[3] else "" for c in google.calls])
