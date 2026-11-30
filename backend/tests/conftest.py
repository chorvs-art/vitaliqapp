"""Shared fixtures.

All keys are generated in-process for each test session, all issuers point at a non-resolvable
``.invalid`` host, and every reading is a TEST-ONLY synthetic fixture whose origin starts with the
reserved ``test-fixture.vitaliq.`` prefix. That prefix is rejected outside the ``test``
environment, so these fixtures cannot enter real ingestion. No real health data, Supabase project
or credential is used anywhere in the test suite.
"""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import Callable
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from fastapi.testclient import TestClient
from jwt import PyJWK
from jwt.algorithms import ECAlgorithm, RSAAlgorithm

from app.core.config import Settings
from app.core.security import JwksTokenVerifier
from app.main import create_app
from tests.fakes import InMemoryReadingRepository, StaticKeySource

TEST_SUPABASE_URL = "https://test-project.supabase.invalid"
TEST_ISSUER = f"{TEST_SUPABASE_URL}/auth/v1"
TEST_AUDIENCE = "authenticated"
EC_KID = "test-ec-key"
RSA_KID = "test-rsa-key"

USER_A = uuid.UUID("00000000-0000-4000-8000-00000000000a")
USER_B = uuid.UUID("00000000-0000-4000-8000-00000000000b")

FIXTURE_ORIGIN = "test-fixture.vitaliq.wearable"


@pytest.fixture(scope="session")
def ec_private_key() -> ec.EllipticCurvePrivateKey:
    return ec.generate_private_key(ec.SECP256R1())


@pytest.fixture(scope="session")
def rsa_private_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture(scope="session")
def key_source(
    ec_private_key: ec.EllipticCurvePrivateKey, rsa_private_key: rsa.RSAPrivateKey
) -> StaticKeySource:
    ec_jwk = json.loads(ECAlgorithm.to_jwk(ec_private_key.public_key()))
    rsa_jwk = json.loads(RSAAlgorithm.to_jwk(rsa_private_key.public_key()))
    return StaticKeySource(
        {
            EC_KID: PyJWK({**ec_jwk, "kid": EC_KID, "alg": "ES256", "use": "sig"}),
            RSA_KID: PyJWK({**rsa_jwk, "kid": RSA_KID, "alg": "RS256", "use": "sig"}),
        }
    )


@pytest.fixture
def settings() -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        auth_mode="jwks",
        supabase_url=TEST_SUPABASE_URL,
    )


@pytest.fixture
def verifier(key_source: StaticKeySource) -> JwksTokenVerifier:
    return JwksTokenVerifier(
        key_source=key_source,
        algorithms=["ES256", "RS256"],
        issuer=TEST_ISSUER,
        audience=TEST_AUDIENCE,
        leeway_seconds=0,
    )


def claims_for(user_id: uuid.UUID = USER_A, **overrides: Any) -> dict[str, Any]:
    now = int(time.time())
    claims: dict[str, Any] = {
        "iss": TEST_ISSUER,
        "aud": TEST_AUDIENCE,
        "sub": str(user_id),
        "role": "authenticated",
        "iat": now,
        "exp": now + 600,
        "session_id": "test-session",
        "is_anonymous": False,
    }
    claims.update(overrides)
    return {k: v for k, v in claims.items() if v is not None}


TokenFactory = Callable[..., str]


@pytest.fixture
def make_token(ec_private_key: ec.EllipticCurvePrivateKey) -> TokenFactory:
    def _make(
        user_id: uuid.UUID = USER_A,
        *,
        key: Any = None,
        kid: str | None = EC_KID,
        alg: str = "ES256",
        **claim_overrides: Any,
    ) -> str:
        headers = {"kid": kid} if kid else {}
        return jwt.encode(
            claims_for(user_id, **claim_overrides), key or ec_private_key, algorithm=alg, headers=headers
        )

    return _make


@pytest.fixture
def ec_public_pem(ec_private_key: ec.EllipticCurvePrivateKey) -> bytes:
    return ec_private_key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )


@pytest.fixture
def repository() -> InMemoryReadingRepository:
    return InMemoryReadingRepository()


@pytest.fixture
def client(
    settings: Settings, verifier: JwksTokenVerifier, repository: InMemoryReadingRepository
) -> TestClient:
    return TestClient(create_app(settings, verifier=verifier, repository=repository))


@pytest.fixture
def client_without_storage(settings: Settings, verifier: JwksTokenVerifier) -> TestClient:
    return TestClient(create_app(settings, verifier=verifier, repository=None))


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def fixture_reading(**overrides: Any) -> dict[str, Any]:
    """TEST-ONLY synthetic resting-heart-rate reading. Not real health data."""
    reading: dict[str, Any] = {
        "metric": "restingHeartRate",
        "value": 61.0,
        "unit": "bpm",
        "start": "2026-11-20T06:30:00Z",
        "end": "2026-11-20T06:30:00Z",
        "zone_offset_seconds": 28800,
        "source": "health_connect",
        "origin": FIXTURE_ORIGIN,
        "device": {"type": 1, "manufacturer": "TestFixtureCo", "model": "Fixture Watch"},
        "recording_method": 2,
        "provenance": "wearable",
    }
    reading.update(overrides)
    return {k: v for k, v in reading.items() if v is not ...}


def fixture_batch(*readings: dict[str, Any], batch_id: uuid.UUID | None = None) -> dict[str, Any]:
    return {
        "schema_version": "vitaliq.health-readings.v1",
        "batch_id": str(batch_id or uuid.uuid4()),
        "readings": list(readings) or [fixture_reading()],
    }
