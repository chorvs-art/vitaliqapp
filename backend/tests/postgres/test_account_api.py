"""Consent, account deletion and push tokens through the API (0026) on a disposable PostgreSQL.

Real API, real database functions, real ingestion. Every account is a TEST account of the harness;
nothing is deleted for real (a pending deletion is cancelled or removed again by the fixtures), and
no hosted database is touched.
"""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.domain.consent import CURRENT_PURPOSE_VERSION
from tests.conftest import USER_A, USER_B, TokenFactory, auth, fixture_batch
from tests.postgres.test_postgres_api import INGEST, api  # noqa: F401 - fixture reuse

CONTRACT = json.loads(
    (Path(__file__).parent.parent / "fixtures" / "results-contract.json").read_text("utf-8")
)
TOKEN_1 = "ExponentPushToken[test-device-0001]"
TOKEN_2 = "ExpoPushToken[test-device-0002]"
GOOGLE = {"metrics": ["steps", "sleepSession"], "purpose_version": CURRENT_PURPOSE_VERSION}


@pytest.fixture(autouse=True)
def _restore(pg_admin_url: str) -> Iterator[None]:
    """Every test starts and ends with the harness state: one active Health Connect grant each,
    no deletion request, no devices, no extra grants."""

    def reset() -> None:
        with psycopg.connect(pg_admin_url, autocommit=True) as conn:
            owners = [USER_A, USER_B]
            conn.execute("delete from public.deletion_requests where user_id = any(%s)", (owners,))
            conn.execute("delete from public.push_tokens where user_id = any(%s)", (owners,))
            conn.execute("delete from public.source_consents where user_id = any(%s)", (owners,))
            conn.execute(
                "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
                " select id, 'health_connect', array['restingHeartRate']::public.metric_key[], 'test'"
                " from public.profiles where id = any(%s)",
                (owners,),
            )
            conn.execute(
                "delete from public.audit_log where actor_id = any(%s)"
                " and action in ('consent.granted', 'consent.withdrawn', 'account.deletion_requested',"
                " 'account.deletion_cancelled', 'push_token.moved')",
                (owners,),
            )

    reset()
    yield
    reset()


def audit(admin: psycopg.Connection[Any], owner: uuid.UUID, action: str) -> int:
    row = admin.execute(
        "select count(*) from public.audit_log where actor_id = %s and action = %s", (owner, action)
    ).fetchone()
    assert row is not None
    return int(row[0])


# ------------------------------------------------------------------ authentication


@pytest.mark.parametrize(
    "method,path,body",
    [
        ("GET", "/v1/me/consents", None),
        ("PUT", "/v1/me/consents/google_health", GOOGLE),
        ("DELETE", "/v1/me/consents/health_connect", None),
        ("GET", "/v1/me/deletion", None),
        ("POST", "/v1/me/deletion", None),
        ("DELETE", "/v1/me/deletion", None),
        ("GET", "/v1/me/devices", None),
        ("POST", "/v1/me/push-tokens", {"token": TOKEN_1, "platform": "android"}),
        ("POST", "/v1/me/push-tokens/remove", {"token": TOKEN_1}),
    ],
)
def test_every_account_operation_needs_a_valid_token(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    method: str,
    path: str,
    body: dict[str, Any] | None,
) -> None:
    for headers in ({}, auth("not-a-jwt"), {"Authorization": "Basic abc"}):
        assert api.request(method, path, json=body, headers=headers).status_code == 401
    # Nothing changed.
    assert admin.execute("select count(*) from public.push_tokens").fetchone() == (0,)
    assert admin.execute("select count(*) from public.deletion_requests").fetchone() == (0,)


# ------------------------------------------------------------------ consent


def test_consent_grant_is_server_validated_audited_and_idempotent(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    token = make_token(USER_A)
    body = api.get("/v1/me/consents", headers=auth(token)).json()
    assert body["purpose_version"] == CURRENT_PURPOSE_VERSION
    (hc,) = [c for c in body["consents"] if c["provider"] == "health_connect"]
    # The harness grant was for another wording: reported as outdated, so the app asks again.
    assert hc["active"] is True and hc["outdated"] is True

    first = api.put("/v1/me/consents/google_health", json=GOOGLE, headers=auth(token))
    assert first.status_code == 200
    assert first.json()["metrics"] == ["sleepSession", "steps"]
    again = api.put("/v1/me/consents/google_health", json=GOOGLE, headers=auth(token))
    assert again.json()["granted_at"] == first.json()["granted_at"]
    assert audit(admin, USER_A, "consent.granted") == 1
    row = admin.execute(
        "select purpose_version, granted_at > now() - interval '1 minute' from public.source_consents"
        " where user_id = %s and provider = 'google_health' and withdrawn_at is null",
        (USER_A,),
    ).fetchone()
    assert row == (CURRENT_PURPOSE_VERSION, True)

    # New metrics: the old grant ends, a new one is recorded (history kept).
    api.put("/v1/me/consents/google_health", json={**GOOGLE, "metrics": ["steps"]}, headers=auth(token))
    rows = admin.execute(
        "select metrics::text[], withdrawn_at is null from public.source_consents"
        " where user_id = %s and provider = 'google_health' order by granted_at, withdrawn_at nulls last",
        (USER_A,),
    ).fetchall()
    assert rows == [(["sleepSession", "steps"], False), (["steps"], True)]


@pytest.mark.parametrize(
    "provider,body,status,detail",
    [
        ("google_health", {**GOOGLE, "purpose_version": "2025-01-01.1"}, 422, "purpose_version_not_current"),
        ("google_health", {**GOOGLE, "metrics": ["heartRate"]}, 422, "metric_not_supplied_by_provider"),
        ("garmin", {**GOOGLE, "metrics": ["steps"]}, 422, "provider_not_available"),
        ("fitbit", {**GOOGLE, "metrics": ["steps"]}, 410, "provider_retired"),
        ("myspace", {**GOOGLE, "metrics": ["steps"]}, 422, "unknown_provider"),
        ("google_health", {**GOOGLE, "metrics": []}, 422, None),
        ("google_health", {**GOOGLE, "user_id": str(USER_B)}, 422, None),
        ("google_health", {**GOOGLE, "granted_at": "2020-01-01T00:00:00Z"}, 422, None),
    ],
)
def test_consent_the_server_did_not_offer_is_refused(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
    provider: str,
    body: dict[str, Any],
    status: int,
    detail: str | None,
) -> None:
    response = api.put(f"/v1/me/consents/{provider}", json=body, headers=auth(make_token(USER_A)))
    assert response.status_code == status
    if detail:
        assert response.json()["detail"] == detail
    assert admin.execute(
        "select count(*) from public.source_consents where provider <> 'health_connect'"
    ).fetchone() == (0,)


def test_withdrawal_blocks_the_very_next_upload_and_regrant_restores_it(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    token = make_token(USER_A)
    response = api.delete("/v1/me/consents/health_connect", headers=auth(token))
    assert response.json() == {"provider": "health_connect", "withdrawn": True}
    assert api.delete("/v1/me/consents/health_connect", headers=auth(token)).json()["withdrawn"] is False
    assert audit(admin, USER_A, "consent.withdrawn") == 1

    refused = api.post(INGEST, json=fixture_batch(), headers=auth(token))
    assert refused.status_code == 403 and refused.json()["detail"] == "consent_required"

    grant = {"metrics": ["restingHeartRate"], "purpose_version": CURRENT_PURPOSE_VERSION}
    assert api.put("/v1/me/consents/health_connect", json=grant, headers=auth(token)).status_code == 200
    assert api.post(INGEST, json=fixture_batch(), headers=auth(token)).status_code == 201
    admin.execute("delete from public.readings where user_id = %s", (USER_A,))
    admin.execute("delete from public.ingest_batches where user_id = %s", (USER_A,))


def test_consent_is_per_account(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    api.put("/v1/me/consents/google_health", json=GOOGLE, headers=auth(make_token(USER_A)))
    b = api.get("/v1/me/consents", headers=auth(make_token(USER_B))).json()["consents"]
    assert {c["provider"] for c in b if c["active"]} == {"health_connect"}
    # B withdrawing a source does not touch A's grant of it.
    api.delete("/v1/me/consents/google_health", headers=auth(make_token(USER_B)))
    assert admin.execute(
        "select count(*) from public.source_consents where user_id = %s and provider = 'google_health'"
        " and withdrawn_at is null",
        (USER_A,),
    ).fetchone() == (1,)


# ------------------------------------------------------------------ account deletion


def test_deletion_request_status_and_cancel(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    token = make_token(USER_B)
    assert api.get("/v1/me/deletion", headers=auth(token)).json()["status"] == "none"

    requested = api.post("/v1/me/deletion", headers=auth(token))
    assert requested.status_code == 202
    purge_after = datetime.fromisoformat(requested.json()["purge_after"])
    assert timedelta(days=29, hours=23) < purge_after - datetime.now(UTC) <= timedelta(days=30)
    # Asking again keeps the original date (no extension, no second audit row).
    assert (
        api.post("/v1/me/deletion", headers=auth(token)).json()["purge_after"]
        == requested.json()["purge_after"]
    )
    assert audit(admin, USER_B, "account.deletion_requested") == 1

    status = api.get("/v1/me/deletion", headers=auth(token)).json()
    assert status["status"] == "pending" and status["purge_after"] == requested.json()["purge_after"]

    # While pending: no uploads, no new consent, export still available, A unaffected.
    assert api.post(INGEST, json=fixture_batch(), headers=auth(token)).status_code == 403
    refused = api.put("/v1/me/consents/google_health", json=GOOGLE, headers=auth(token))
    assert refused.status_code == 409 and refused.json()["detail"] == "deletion_pending"
    assert api.get("/v1/me/export", headers=auth(token)).status_code == 200
    assert api.get("/v1/me/deletion", headers=auth(make_token(USER_A))).json()["status"] == "none"

    cancelled = api.delete("/v1/me/deletion", headers=auth(token))
    assert cancelled.json() == {"cancelled": True}
    assert api.delete("/v1/me/deletion", headers=auth(token)).json() == {"cancelled": False}
    assert audit(admin, USER_B, "account.deletion_cancelled") == 1
    assert api.get("/v1/me/deletion", headers=auth(token)).json()["status"] == "cancelled"
    # Cancelling does not restore consent; agreeing again does.
    assert api.post(INGEST, json=fixture_batch(), headers=auth(token)).status_code == 403
    grant = {"metrics": ["restingHeartRate"], "purpose_version": CURRENT_PURPOSE_VERSION}
    assert api.put("/v1/me/consents/health_connect", json=grant, headers=auth(token)).status_code == 200


def test_deletion_cannot_be_cancelled_after_the_grace_period(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    token = make_token(USER_B)
    api.post("/v1/me/deletion", headers=auth(token))
    admin.execute(
        "update public.deletion_requests set purge_after = now() - interval '1 minute' where user_id = %s",
        (USER_B,),
    )
    assert api.delete("/v1/me/deletion", headers=auth(token)).json() == {"cancelled": False}
    assert api.get("/v1/me/deletion", headers=auth(token)).json()["status"] == "pending"


def test_the_older_postgrest_entry_points_share_the_same_rules(admin: psycopg.Connection[Any]) -> None:
    """request_account_deletion()/cancel_account_deletion() (auth.uid()) now call the same
    implementation: the second request keeps the date, cancel is audited once."""
    claims = json.dumps({"sub": str(USER_B), "role": "authenticated"})
    with admin.transaction():
        admin.execute("set local role authenticated")
        admin.execute("select set_config('request.jwt.claims', %s, true)", (claims,))
        [first] = admin.execute("select public.request_account_deletion()").fetchone() or [None]
        [second] = admin.execute("select public.request_account_deletion()").fetchone() or [None]
        admin.execute("select public.cancel_account_deletion()")
        admin.execute("select public.cancel_account_deletion()")
    assert first == second
    assert audit(admin, USER_B, "account.deletion_requested") == 1
    assert audit(admin, USER_B, "account.deletion_cancelled") == 1


# ------------------------------------------------------------------ push tokens


def test_push_token_registration_belongs_to_the_caller_and_is_never_echoed(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    token_a = make_token(USER_A)
    r = api.post("/v1/me/push-tokens", json={"token": TOKEN_1, "platform": "android"}, headers=auth(token_a))
    assert r.status_code == 204 and r.content == b""
    devices = api.get("/v1/me/devices", headers=auth(token_a))
    (device,) = devices.json()["devices"]
    assert set(device) == {"id", "platform", "created_at", "last_seen"} and device["platform"] == "android"
    assert TOKEN_1 not in devices.text
    assert TOKEN_1 not in caplog.text
    # Registering again only refreshes last_seen.
    api.post("/v1/me/push-tokens", json={"token": TOKEN_1, "platform": "android"}, headers=auth(token_a))
    assert admin.execute("select user_id from public.push_tokens").fetchall() == [(USER_A,)]


@pytest.mark.parametrize(
    "body",
    [
        {"token": "not-a-token", "platform": "android"},
        {"token": "ExponentPushToken[]", "platform": "android"},
        {"token": "ExponentPushToken[abc def ghij]", "platform": "android"},
        {"token": TOKEN_1, "platform": "web"},
        {"token": TOKEN_1, "platform": "windows"},
        {"token": TOKEN_1, "platform": "android", "user_id": str(USER_B)},
        {"token": TOKEN_1},
    ],
)
def test_invalid_or_foreign_registrations_are_refused(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
    body: dict[str, Any],
) -> None:
    assert api.post("/v1/me/push-tokens", json=body, headers=auth(make_token(USER_A))).status_code == 422
    assert admin.execute("select count(*) from public.push_tokens").fetchone() == (0,)


def test_a_phone_that_changes_hands_stops_receiving_the_previous_accounts_alerts(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    token_a, token_b = make_token(USER_A), make_token(USER_B)
    api.post("/v1/me/push-tokens", json={"token": TOKEN_1, "platform": "android"}, headers=auth(token_a))
    api.post("/v1/me/push-tokens", json={"token": TOKEN_2, "platform": "ios"}, headers=auth(token_a))
    # B signs in on the phone that had TOKEN_1.
    api.post("/v1/me/push-tokens", json={"token": TOKEN_1, "platform": "android"}, headers=auth(token_b))
    assert sorted(admin.execute("select token, user_id from public.push_tokens").fetchall()) == sorted(
        [(TOKEN_1, USER_B), (TOKEN_2, USER_A)]
    )
    row = admin.execute(
        "select actor_id, subject_id from public.audit_log where action = 'push_token.moved'"
    ).fetchone()
    assert row == (USER_B, USER_A)
    assert len(api.get("/v1/me/devices", headers=auth(token_a)).json()["devices"]) == 1


def test_removal_only_ever_affects_the_callers_own_token(
    api: TestClient,  # noqa: F811
    admin: psycopg.Connection[Any],
    make_token: TokenFactory,
) -> None:
    token_a, token_b = make_token(USER_A), make_token(USER_B)
    api.post("/v1/me/push-tokens", json={"token": TOKEN_1, "platform": "android"}, headers=auth(token_a))
    # B knows A's token string: removal is answered the same way and changes nothing.
    assert (
        api.post("/v1/me/push-tokens/remove", json={"token": TOKEN_1}, headers=auth(token_b)).status_code
        == 204
    )
    assert admin.execute("select user_id from public.push_tokens").fetchall() == [(USER_A,)]
    assert (
        api.post("/v1/me/push-tokens/remove", json={"token": TOKEN_1}, headers=auth(token_a)).status_code
        == 204
    )
    assert admin.execute("select count(*) from public.push_tokens").fetchone() == (0,)
    assert (
        api.post("/v1/me/push-tokens/remove", json={"token": "x"}, headers=auth(token_a)).status_code == 422
    )


# ------------------------------------------------------------------ database role and contract


def test_account_role_reads_owner_rows_and_changes_nothing_directly(pg_api_url: str) -> None:
    with psycopg.connect(pg_api_url, autocommit=True) as conn:
        for statement in (
            "select token from public.push_tokens",
            "insert into public.push_tokens (user_id, token, platform)"
            " values (gen_random_uuid(), 'x', 'ios')",
            "delete from public.push_tokens",
            "insert into public.source_consents (user_id, provider, metrics, purpose_version)"
            " values (gen_random_uuid(), 'oura', array['steps']::public.metric_key[], 'v')",
            "update public.source_consents set withdrawn_at = now()",
            "update public.deletion_requests set cancelled_at = now()",
            "select * from public.readings",
            "select * from public.findings",
            "select public._account_deletion_request(gen_random_uuid())",
        ):
            with conn.transaction(force_rollback=True):
                conn.execute("set local role vitaliq_account")
                conn.execute("select set_config('vitaliq.owner_id', %s, true)", (str(USER_A),))
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    conn.execute(statement)
        with conn.transaction(force_rollback=True):
            conn.execute("set local role vitaliq_account")
            # No owner pinned: nothing visible, and every function refuses.
            assert conn.execute("select count(provider) from public.source_consents").fetchone() == (0,)
            with pytest.raises(psycopg.errors.RaiseException):
                conn.execute("select public.withdraw_source_consent('health_connect')")


def test_responses_match_the_shared_contract(
    api: TestClient,  # noqa: F811
    make_token: TokenFactory,
) -> None:
    token = make_token(USER_A)
    api.put("/v1/me/consents/google_health", json=GOOGLE, headers=auth(token))
    api.post("/v1/me/push-tokens", json={"token": TOKEN_1, "platform": "android"}, headers=auth(token))
    expected = CONTRACT["account"]
    consents = api.get("/v1/me/consents", headers=auth(token)).json()
    assert set(consents) == set(expected["consents"])
    assert all(set(c) == set(expected["consents"]["consents"][0]) for c in consents["consents"])
    assert set(api.get("/v1/me/deletion", headers=auth(token)).json()) == set(expected["deletion"])
    devices = api.get("/v1/me/devices", headers=auth(token)).json()
    assert set(devices) == set(expected["devices"])
    assert set(devices["devices"][0]) == set(expected["devices"]["devices"][0])
