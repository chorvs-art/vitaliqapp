from __future__ import annotations

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from tests.conftest import TEST_SUPABASE_URL
from tests.fakes import InMemoryReadingRepository

SECRET = "x" * 48


def test_app_starts_without_any_configuration() -> None:
    client = TestClient(create_app(Settings(_env_file=None)))
    assert client.get("/healthz").status_code == 200


def test_liveness_does_not_depend_on_configuration() -> None:
    client = TestClient(create_app(Settings(_env_file=None, environment="production")))
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_readiness_reports_missing_auth_and_storage() -> None:
    client = TestClient(create_app(Settings(_env_file=None)))
    response = client.get("/readyz")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "not_ready"
    assert body["checks"]["auth"]["status"] == "not_configured"
    assert body["checks"]["auth"]["problem"] == "VITALIQ_AUTH_MODE is not set"
    assert body["checks"]["storage"]["status"] == "not_configured"


def test_readiness_with_auth_but_no_storage_is_not_ready(settings: Settings) -> None:
    body = TestClient(create_app(settings)).get("/readyz").json()
    assert body["status"] == "not_ready"
    assert body["checks"]["auth"] == {"status": "configured", "mode": "jwks", "problem": None}
    assert body["checks"]["storage"]["status"] == "not_configured"


def test_readiness_ready_when_everything_is_configured(settings: Settings) -> None:
    client = TestClient(create_app(settings, repository=InMemoryReadingRepository()))
    response = client.get("/readyz")
    assert response.status_code == 200
    assert response.json()["status"] == "ready"


def test_readiness_never_reveals_secrets() -> None:
    s = Settings(_env_file=None, auth_mode="hs256", supabase_url=TEST_SUPABASE_URL, auth_jwt_secret=SECRET)
    response = TestClient(create_app(s)).get("/readyz")
    assert SECRET not in response.text
    assert response.json()["checks"]["auth"]["status"] == "configured"


def test_openapi_documents_versioned_endpoint(settings: Settings) -> None:
    spec = TestClient(create_app(settings)).get("/openapi.json").json()
    assert spec["info"]["version"] == "0.1.0"
    assert "/v1/health/readings/batch" in spec["paths"]
    assert {"/healthz", "/readyz"} <= set(spec["paths"])


def test_no_cors_headers_by_default(settings: Settings) -> None:
    response = TestClient(create_app(settings)).get("/healthz", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in response.headers
