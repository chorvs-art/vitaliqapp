"""Storage wiring that needs no PostgreSQL server: database settings, reading fingerprints,
readiness reporting and storage-failure handling. TEST-ONLY synthetic fixtures throughout."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.security import JwksTokenVerifier
from app.domain.readings import reading_fingerprint
from app.main import create_app
from app.repositories.readings import IngestBatch, StorageError, StoreResult
from app.schemas.ingestion import ReadingBatchV1
from app.services.ingestion import IngestionService
from tests.conftest import USER_A, TokenFactory, auth, fixture_batch, fixture_reading

INGEST = "/v1/health/readings/batch"
# Nothing listens on port 1; the password is a placeholder that must never be echoed.
UNREACHABLE_URL = "postgresql://vitaliq_api:placeholder-password@127.0.0.1:1/vitaliq?connect_timeout=1"


def make(**kwargs: object) -> Settings:
    return Settings(_env_file=None, **kwargs)  # type: ignore[arg-type]


# ------------------------------------------------------------------ settings


def test_database_not_configured() -> None:
    status = make().database_status
    assert not status.configured
    assert status.problem == "VITALIQ_DATABASE_URL is not set"


def test_database_url_is_secret() -> None:
    s = make(database_url=UNREACHABLE_URL)
    assert "placeholder-password" not in repr(s)
    assert "placeholder-password" not in str(s.model_dump())
    assert s.database_status.ok


def test_invalid_database_url_problem_does_not_echo_it() -> None:
    status = make(database_url="postgresql://u:secret-value@[bad/db").database_status
    assert status.configured
    assert status.problem is not None
    assert "secret-value" not in status.problem


@pytest.mark.parametrize(
    ("url", "ok"),
    [
        ("postgresql://u:p@db.example.invalid:5432/postgres", False),
        ("postgresql://u:p@db.example.invalid:5432/postgres?sslmode=prefer", False),
        ("postgresql://u:p@db.example.invalid:5432/postgres?sslmode=require", True),
        ("postgresql://u:p@db.example.invalid:5432/postgres?sslmode=verify-full", True),
        ("postgresql://u:p@127.0.0.1:5432/postgres", True),
    ],
)
def test_production_requires_tls_for_remote_hosts(url: str, ok: bool) -> None:
    assert make(environment="production", database_url=url).database_status.ok is ok


def test_development_allows_remote_without_sslmode() -> None:
    assert make(database_url="postgresql://u:p@db.example.invalid/postgres").database_status.ok


# ------------------------------------------------------------------ fingerprint


def _fp(**overrides: object) -> str:
    base: dict[str, object] = {
        "stream_key": "restingHeartRate|health_connect|wearable|o|1/m/x|-",
        "metric": "restingHeartRate",
        "unit": "bpm",
        "value": 61.0,
        "start": datetime(2026, 11, 20, 6, 30, tzinfo=UTC),
        "end": datetime(2026, 11, 20, 6, 30, tzinfo=UTC),
        "zone_offset_seconds": 28800,
        "recording_method": 2,
        "external_id": None,
        "detail": {},
    }
    base.update(overrides)
    return reading_fingerprint(**base)  # type: ignore[arg-type]


def test_fingerprint_is_deterministic_sha256() -> None:
    assert _fp() == _fp()
    assert len(_fp()) == 64
    int(_fp(), 16)


def test_fingerprint_normalises_offsets_to_the_same_instant() -> None:
    manila = timezone(timedelta(hours=8))
    same = datetime(2026, 11, 20, 14, 30, tzinfo=manila)
    assert _fp(start=same, end=same) == _fp()


def test_fingerprint_separates_streams_with_equal_values_and_times() -> None:
    assert _fp(stream_key="restingHeartRate|health_connect|wearable|o|4/m/ring|-") != _fp()


@pytest.mark.parametrize(
    "change",
    [{"value": 62.0}, {"value": None}, {"unit": "x"}, {"external_id": "r1"}, {"detail": {"method": "RMSSD"}}],
)
def test_fingerprint_covers_reading_content(change: dict[str, object]) -> None:
    assert _fp(**change) != _fp()


def test_fingerprint_folds_negative_zero() -> None:
    assert _fp(value=-0.0) == _fp(value=0.0)


def test_service_puts_server_fingerprint_on_every_reading() -> None:
    service = IngestionService(None, environment="test", clock=lambda: datetime(2026, 11, 30, tzinfo=UTC))
    batch = ReadingBatchV1.model_validate(
        fixture_batch(
            fixture_reading(),
            fixture_reading(device={"type": 4, "manufacturer": "TestFixtureCo", "model": "Fixture Ring"}),
        )
    )
    readings = service.prepare(USER_A, batch).readings
    assert len({r.fingerprint for r in readings}) == 2


# ------------------------------------------------------------------ readiness and failures


class _FakeDatabase:
    def __init__(self, problem: str | None) -> None:
        self.problem = problem

    async def aping(self) -> str | None:
        return self.problem

    def open(self) -> None: ...

    def close(self) -> None: ...


class _FailingRepository:
    async def store_batch(self, batch: IngestBatch) -> StoreResult:
        raise StorageError("database_error:23505")


def test_readiness_reports_missing_database_configuration(settings: Settings) -> None:
    body = TestClient(create_app(settings)).get("/readyz").json()
    assert body["checks"]["storage"] == {
        "status": "not_configured",
        "problem": "VITALIQ_DATABASE_URL is not set",
    }


@pytest.mark.parametrize(
    ("problem", "code"),
    [(None, 200), ("database_unreachable", 503), ("database_not_migrated_or_role_missing", 503)],
)
def test_readiness_reflects_database_probe(
    settings: Settings, verifier: JwksTokenVerifier, problem: str | None, code: int
) -> None:
    app = create_app(
        settings,
        verifier=verifier,
        repository=_FailingRepository(),
        database=_FakeDatabase(problem),  # type: ignore[arg-type]
    )
    response = TestClient(app).get("/readyz")
    assert response.status_code == code
    storage = response.json()["checks"]["storage"]
    assert storage == {"status": "configured" if problem is None else "unavailable", "problem": problem}


def test_storage_failure_is_503_without_details(
    settings: Settings, verifier: JwksTokenVerifier, make_token: TokenFactory
) -> None:
    app = create_app(settings, verifier=verifier, repository=_FailingRepository())
    response = TestClient(app).post(INGEST, json=fixture_batch(), headers=auth(make_token()))
    assert response.status_code == 503
    assert response.json() == {"detail": "storage_unavailable", "stored": False}
    assert "23505" not in response.text


def test_unreachable_database_keeps_liveness_and_fails_readiness_and_ingestion(
    verifier: JwksTokenVerifier, make_token: TokenFactory
) -> None:
    s = make(
        environment="test",
        auth_mode="jwks",
        supabase_url="https://test-project.supabase.invalid",
        database_url=UNREACHABLE_URL,
        database_connect_timeout_seconds=1,
    )
    with TestClient(create_app(s, verifier=verifier)) as client:
        assert client.get("/healthz").status_code == 200
        ready = client.get("/readyz")
        assert ready.status_code == 503
        assert ready.json()["checks"]["storage"] == {
            "status": "unavailable",
            "problem": "database_unreachable",
        }
        ingest = client.post(INGEST, json=fixture_batch(), headers=auth(make_token()))
        assert ingest.status_code == 503
        assert ingest.json() == {"detail": "storage_unavailable", "stored": False}
        for text in (ready.text, ingest.text):
            assert "placeholder-password" not in text
            assert "127.0.0.1" not in text
            assert "vitaliq_api" not in text


def test_invalid_database_url_does_not_prevent_startup(verifier: JwksTokenVerifier) -> None:
    s = make(environment="test", database_url="postgresql://u:secret-value@[bad/db")
    with TestClient(create_app(s, verifier=verifier)) as client:
        assert client.get("/healthz").status_code == 200
        body = client.get("/readyz")
        assert body.status_code == 503
        assert body.json()["checks"]["storage"]["status"] == "not_configured"
        assert "secret-value" not in body.text
