from __future__ import annotations

import hashlib
import hmac
import json
import time
import uuid

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from jwt.utils import base64url_encode

from app.core.config import Settings
from app.core.security import (
    Hs256TokenVerifier,
    JwksTokenVerifier,
    TokenRejectedError,
)
from app.main import create_app
from tests.conftest import (
    EC_KID,
    RSA_KID,
    TEST_AUDIENCE,
    TEST_ISSUER,
    TEST_SUPABASE_URL,
    USER_A,
    USER_B,
    TokenFactory,
    auth,
    claims_for,
    fixture_batch,
)
from tests.fakes import InMemoryReadingRepository, UnreachableKeySource

INGEST = "/v1/health/readings/batch"
HS_SECRET = "test-only-legacy-secret-0123456789abcdef"


def rejected(verifier: JwksTokenVerifier | Hs256TokenVerifier, token: str) -> str:
    with pytest.raises(TokenRejectedError) as info:
        verifier.verify(token)
    return info.value.reason


# ------------------------------------------------------------------ verifier


def test_valid_es256_token_yields_subject(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    principal = verifier.verify(make_token(USER_A))
    assert principal.user_id == USER_A
    assert principal.role == "authenticated"


def test_valid_rs256_token_yields_subject(
    verifier: JwksTokenVerifier, make_token: TokenFactory, rsa_private_key
) -> None:  # type: ignore[no-untyped-def]
    token = make_token(USER_B, key=rsa_private_key, kid=RSA_KID, alg="RS256")
    assert verifier.verify(token).user_id == USER_B


@pytest.mark.parametrize("token", ["", "abc", "a.b", "a.b.c", "not.a.jwt.at.all", "x" * 9000])
def test_malformed_tokens(verifier: JwksTokenVerifier, token: str) -> None:
    assert rejected(verifier, token) == "malformed_token"


def test_publishable_key_is_not_a_token(verifier: JwksTokenVerifier) -> None:
    assert rejected(verifier, "sb_publishable_test0000000000000000") == "malformed_token"


def test_invalid_signature(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    other_key = ec.generate_private_key(ec.SECP256R1())
    assert rejected(verifier, make_token(key=other_key)) == "invalid_signature"


def test_tampered_payload(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    header, _, signature = make_token(USER_A).split(".")
    forged_payload = base64url_encode(json.dumps(claims_for(USER_B)).encode()).decode()
    assert rejected(verifier, f"{header}.{forged_payload}.{signature}") == "invalid_signature"


def test_expired(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    now = int(time.time())
    assert rejected(verifier, make_token(iat=now - 7200, exp=now - 3600)) == "token_expired"


def test_not_yet_valid(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    assert rejected(verifier, make_token(nbf=int(time.time()) + 3600)) == "token_not_yet_valid"


def test_wrong_issuer(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    assert rejected(verifier, make_token(iss="https://other.supabase.invalid/auth/v1")) == "invalid_issuer"


def test_wrong_audience(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    assert rejected(verifier, make_token(aud="anon")) == "invalid_audience"


@pytest.mark.parametrize("claim", ["exp", "iat", "iss", "aud", "sub"])
def test_required_claims(verifier: JwksTokenVerifier, make_token: TokenFactory, claim: str) -> None:
    # A missing iss/aud is reported by PyJWT as a missing claim.
    assert rejected(verifier, make_token(**{claim: None})) == "missing_claim"


def test_non_uuid_subject(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    assert rejected(verifier, make_token(sub="service")) == "invalid_subject"


@pytest.mark.parametrize("role", ["anon", "service_role", None])
def test_non_user_roles(verifier: JwksTokenVerifier, make_token: TokenFactory, role: str | None) -> None:
    assert rejected(verifier, make_token(role=role)) == "not_a_user_session"


def test_anonymous_session(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    assert rejected(verifier, make_token(is_anonymous=True)) == "anonymous_session"


def test_alg_none(verifier: JwksTokenVerifier) -> None:
    token = jwt.encode(claims_for(), key=None, algorithm="none", headers={"kid": EC_KID})
    assert rejected(verifier, token) == "algorithm_not_allowed"


def test_hs256_rejected_in_jwks_mode(verifier: JwksTokenVerifier, ec_public_pem: bytes) -> None:
    # Key-confusion attempt: an HMAC token keyed with the public key's PEM bytes, which a naive
    # verifier would check against that same public key.
    header = base64url_encode(json.dumps({"alg": "HS256", "typ": "JWT", "kid": EC_KID}).encode())
    payload = base64url_encode(json.dumps(claims_for()).encode())
    signing_input = header + b"." + payload
    signature = base64url_encode(hmac.new(ec_public_pem, signing_input, hashlib.sha256).digest())
    token = (signing_input + b"." + signature).decode()
    assert rejected(verifier, token) == "algorithm_not_allowed"
    # A shared-secret token is equally refused.
    shared = jwt.encode(claims_for(), key=HS_SECRET, algorithm="HS256", headers={"kid": EC_KID})
    assert rejected(verifier, shared) == "algorithm_not_allowed"


def test_algorithm_must_match_key(verifier: JwksTokenVerifier, rsa_private_key) -> None:  # type: ignore[no-untyped-def]
    # RS256 token pointing at the EC key id.
    token = jwt.encode(claims_for(), rsa_private_key, algorithm="RS256", headers={"kid": EC_KID})
    assert rejected(verifier, token) == "algorithm_key_mismatch"


def test_missing_and_unknown_kid(verifier: JwksTokenVerifier, make_token: TokenFactory) -> None:
    assert rejected(verifier, make_token(kid=None)) == "missing_key_id"
    assert rejected(verifier, make_token(kid="rotated-away")) == "unknown_signing_key"


def test_hs256_mode_accepts_only_hs256(make_token: TokenFactory) -> None:
    v = Hs256TokenVerifier(secret=HS_SECRET, issuer=TEST_ISSUER, audience=TEST_AUDIENCE, leeway_seconds=0)
    good = jwt.encode(claims_for(USER_B), HS_SECRET, algorithm="HS256")
    assert v.verify(good).user_id == USER_B
    assert rejected(v, jwt.encode(claims_for(), HS_SECRET, algorithm="HS512")) == "algorithm_not_allowed"
    assert rejected(v, make_token()) == "algorithm_not_allowed"
    assert (
        rejected(v, jwt.encode(claims_for(), "wrong-secret-" * 4, algorithm="HS256")) == "invalid_signature"
    )


# ------------------------------------------------------------------ HTTP boundary


def test_missing_token_is_401(client: TestClient) -> None:
    response = client.post(INGEST, json=fixture_batch())
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Bearer")


def test_non_bearer_scheme_is_401(client: TestClient, make_token: TokenFactory) -> None:
    response = client.post(INGEST, json=fixture_batch(), headers={"Authorization": f"Basic {make_token()}"})
    assert response.status_code == 401


def test_malformed_token_is_401(client: TestClient) -> None:
    assert client.post(INGEST, json=fixture_batch(), headers=auth("garbage")).status_code == 401


def test_invalid_token_is_401_and_not_echoed(client: TestClient, make_token: TokenFactory) -> None:
    token = make_token(key=ec.generate_private_key(ec.SECP256R1()))
    response = client.post(INGEST, json=fixture_batch(), headers=auth(token))
    assert response.status_code == 401
    assert token not in response.text


@pytest.mark.parametrize(
    "overrides",
    [
        {"exp": int(time.time()) - 60, "iat": int(time.time()) - 3600},
        {"iss": "https://elsewhere.invalid/auth/v1"},
        {"aud": "service"},
    ],
    ids=["expired", "wrong-issuer", "wrong-audience"],
)
def test_bad_claims_are_401(
    client: TestClient, make_token: TokenFactory, overrides: dict[str, object]
) -> None:
    assert client.post(INGEST, json=fixture_batch(), headers=auth(make_token(**overrides))).status_code == 401


def test_auth_is_checked_before_body_validation(client: TestClient) -> None:
    assert client.post(INGEST, json={"nonsense": True}).status_code == 401


def test_missing_auth_configuration_fails_closed() -> None:
    app = create_app(
        Settings(_env_file=None, environment="production"), repository=InMemoryReadingRepository()
    )
    response = TestClient(app).post(INGEST, json=fixture_batch(), headers=auth("anything"))
    assert response.status_code == 503
    assert response.json()["detail"] == "authentication_not_configured"


def test_incomplete_hs256_configuration_fails_closed() -> None:
    s = Settings(_env_file=None, environment="production", auth_mode="hs256", supabase_url=TEST_SUPABASE_URL)
    response = TestClient(create_app(s, repository=InMemoryReadingRepository())).post(
        INGEST, json=fixture_batch(), headers=auth(jwt.encode(claims_for(), HS_SECRET, algorithm="HS256"))
    )
    assert response.status_code == 503


def test_unreachable_jwks_fails_closed(settings: Settings, make_token: TokenFactory) -> None:
    v = JwksTokenVerifier(
        key_source=UnreachableKeySource(),
        algorithms=["ES256"],
        issuer=TEST_ISSUER,
        audience=TEST_AUDIENCE,
        leeway_seconds=0,
    )
    app = create_app(settings, verifier=v, repository=InMemoryReadingRepository())
    response = TestClient(app).post(INGEST, json=fixture_batch(), headers=auth(make_token()))
    assert response.status_code == 503
    assert response.json()["detail"] == "authentication_unavailable"


def test_valid_token_identifies_the_user(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    batch_id = uuid.uuid4()
    response = client.post(INGEST, json=fixture_batch(batch_id=batch_id), headers=auth(make_token(USER_A)))
    assert response.status_code == 201
    assert list(repository.batches) == [(USER_A, batch_id)]


@pytest.mark.parametrize("field", ["user_id", "owner_id", "sub"])
def test_client_supplied_user_id_is_rejected(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory, field: str
) -> None:
    body = fixture_batch()
    body[field] = str(USER_B)
    response = client.post(INGEST, json=body, headers=auth(make_token(USER_A)))
    assert response.status_code == 422
    assert repository.calls == 0


def test_client_user_id_inside_reading_is_rejected(client: TestClient, make_token: TokenFactory) -> None:
    body = fixture_batch()
    body["readings"][0]["user_id"] = str(USER_B)
    assert client.post(INGEST, json=body, headers=auth(make_token(USER_A))).status_code == 422
