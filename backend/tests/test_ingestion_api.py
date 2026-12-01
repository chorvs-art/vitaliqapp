"""Ingestion endpoint and service policy. All readings are TEST-ONLY synthetic fixtures."""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.security import Principal
from app.schemas.ingestion import ReadingBatchV1
from app.services.ingestion import IngestionRejectedError, IngestionService, StorageUnavailableError
from tests.conftest import USER_A, USER_B, TokenFactory, auth, fixture_batch, fixture_reading
from tests.fakes import InMemoryReadingRepository

INGEST = "/v1/health/readings/batch"


def post(client: TestClient, token: str, body: dict[str, Any]) -> Any:
    return client.post(INGEST, json=body, headers=auth(token))


def reasons(response: Any) -> list[str]:
    assert response.status_code == 422, response.text
    return [r["reason"] for r in response.json()["rejections"]]


# ------------------------------------------------------------------ storage boundary


def test_without_repository_returns_503_and_claims_nothing(
    client_without_storage: TestClient, make_token: TokenFactory
) -> None:
    response = post(client_without_storage, make_token(), fixture_batch())
    assert response.status_code == 503
    assert response.json() == {"detail": "storage_not_configured", "stored": False}


def test_valid_batch_is_stored_for_the_token_subject(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    batch_id = uuid.uuid4()
    response = post(client, make_token(USER_A), fixture_batch(fixture_reading(), batch_id=batch_id))
    assert response.status_code == 201
    assert response.json() == {
        "schema_version": "vitaliq.health-readings.v1",
        "batch_id": str(batch_id),
        "status": "stored",
        "stored_count": 1,
    }
    stored = repository.batches[(USER_A, batch_id)]
    assert stored.owner_id == USER_A
    assert stored.readings[0].value == 61.0


# ------------------------------------------------------------------ provenance rules


def test_synthetic_provenance_rejected(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    response = post(client, make_token(), fixture_batch(fixture_reading(provenance="synthetic")))
    assert reasons(response) == ["synthetic_provenance"]
    assert repository.calls == 0


@pytest.mark.parametrize("origin", ["androidx.health.connect.client.devtool", "com.example.HealthToolbox"])
def test_synthetic_origin_rejected_even_if_labelled_wearable(
    client: TestClient, make_token: TokenFactory, origin: str
) -> None:
    response = post(client, make_token(), fixture_batch(fixture_reading(origin=origin)))
    assert reasons(response) == ["synthetic_origin"]


def test_manual_provenance_rejected(client: TestClient, make_token: TokenFactory) -> None:
    response = post(
        client, make_token(), fixture_batch(fixture_reading(provenance="manual", recording_method=3))
    )
    assert reasons(response) == ["manual_entry"]


def test_manual_recording_method_rejected_whatever_the_label(
    client: TestClient, make_token: TokenFactory
) -> None:
    response = post(
        client, make_token(), fixture_batch(fixture_reading(provenance="unknown", recording_method=3))
    )
    assert reasons(response) == ["manual_entry"]


def test_unknown_provenance_is_stored_as_unknown(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    # A phone-recorded reading: normalize.ts classifies it unknown, and it must stay unknown.
    reading = fixture_reading(
        provenance="unknown", device={"type": 2, "manufacturer": "TestFixtureCo", "model": "Fixture Phone"}
    )
    batch_id = uuid.uuid4()
    assert post(client, make_token(), fixture_batch(reading, batch_id=batch_id)).status_code == 201
    stored = repository.batches[(USER_A, batch_id)].readings[0]
    assert stored.provenance == "unknown"
    assert "|unknown|" in stored.stream_key


@pytest.mark.parametrize(
    "overrides",
    [
        {"device": {"type": 2, "manufacturer": "TestFixtureCo", "model": "Fixture Phone"}},  # phone
        {"device": None},
        {"recording_method": 0},
        {"recording_method": None},
    ],
    ids=["phone-device", "no-device", "unknown-method", "no-method"],
)
def test_wearable_claim_without_supporting_metadata_is_refused_not_relabelled(
    client: TestClient,
    repository: InMemoryReadingRepository,
    make_token: TokenFactory,
    overrides: dict[str, Any],
) -> None:
    response = post(client, make_token(), fixture_batch(fixture_reading(**overrides)))
    assert reasons(response) == ["unsupported_wearable_claim"]
    assert repository.calls == 0


def test_test_fixture_origin_cannot_enter_outside_test_environment() -> None:
    batch = ReadingBatchV1.model_validate(fixture_batch())
    for env in ("development", "production"):
        with pytest.raises(IngestionRejectedError) as info:
            IngestionService(InMemoryReadingRepository(), environment=env).prepare(USER_A, batch)  # type: ignore[arg-type]
        assert [r.reason for r in info.value.rejections] == ["test_fixture_origin"]


# ------------------------------------------------------------------ timestamps and values


def test_future_timestamp_rejected(client: TestClient, make_token: TokenFactory) -> None:
    response = post(
        client,
        make_token(),
        fixture_batch(fixture_reading(start="2099-01-01T00:00:00Z", end="2099-01-01T00:00:00Z")),
    )
    assert reasons(response) == ["future_timestamp"]


def test_naive_timestamp_rejected_at_http(client: TestClient, make_token: TokenFactory) -> None:
    body = fixture_batch(fixture_reading(start="2026-11-20T06:30:00", end="2026-11-20T06:30:00"))
    assert post(client, make_token(), body).status_code == 422


@pytest.mark.parametrize("literal", ["NaN", "Infinity", "-Infinity"])
def test_non_finite_json_literals_rejected(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory, literal: str
) -> None:
    raw = json.dumps(fixture_batch()).replace('"value": 61.0', f'"value": {literal}')
    assert literal in raw
    response = client.post(
        INGEST, content=raw, headers={**auth(make_token()), "Content-Type": "application/json"}
    )
    assert response.status_code == 422
    assert repository.calls == 0


def test_oversized_batch_rejected(client: TestClient, make_token: TokenFactory) -> None:
    body = fixture_batch(*[fixture_reading() for _ in range(501)])
    assert post(client, make_token(), body).status_code == 422


def test_validation_errors_do_not_echo_values(client: TestClient, make_token: TokenFactory) -> None:
    body = fixture_batch(fixture_reading(value="98765.4321"))
    response = post(client, make_token(), body)
    assert response.status_code == 422
    assert "98765.4321" not in response.text
    assert all(set(e) == {"loc", "msg", "type"} for e in response.json()["detail"])


def test_rejection_reports_every_offending_index(client: TestClient, make_token: TokenFactory) -> None:
    body = fixture_batch(
        fixture_reading(),
        fixture_reading(provenance="synthetic", start="2026-11-20T07:00:00Z", end="2026-11-20T07:00:00Z"),
        fixture_reading(provenance="manual", start="2026-11-20T08:00:00Z", end="2026-11-20T08:00:00Z"),
    )
    response = post(client, make_token(), body)
    assert response.json()["rejections"] == [
        {"index": 1, "reason": "synthetic_provenance"},
        {"index": 2, "reason": "manual_entry"},
    ]


# ------------------------------------------------------------------ idempotency


def test_resending_same_batch_is_replayed(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    body = fixture_batch(fixture_reading())
    first = post(client, make_token(), body)
    second = post(client, make_token(), body)
    assert first.status_code == 201
    assert second.status_code == 200
    assert second.json()["status"] == "already_stored"
    assert second.json()["stored_count"] == 1
    assert len(repository.batches) == 1


def test_reusing_batch_id_with_different_content_is_409(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    batch_id = uuid.uuid4()
    assert post(client, make_token(), fixture_batch(fixture_reading(), batch_id=batch_id)).status_code == 201
    changed = fixture_batch(fixture_reading(value=62.0), batch_id=batch_id)
    response = post(client, make_token(), changed)
    assert response.status_code == 409
    assert repository.batches[(USER_A, batch_id)].readings[0].value == 61.0


def test_duplicate_reading_inside_a_batch_rejected(client: TestClient, make_token: TokenFactory) -> None:
    response = post(client, make_token(), fixture_batch(fixture_reading(), fixture_reading()))
    assert reasons(response) == ["duplicate_reading"]


# ------------------------------------------------------------------ streams and ownership


def test_streams_from_different_devices_origins_and_locations_stay_separate(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    same_time = {"start": "2026-11-20T06:30:00Z", "end": "2026-11-20T06:30:00Z"}
    skin = {"metric": "skinTemperature", "value": 0.1, "unit": "°C change from device baseline"}
    body = fixture_batch(
        fixture_reading(**same_time),
        fixture_reading(
            **same_time, device={"type": 4, "manufacturer": "TestFixtureCo", "model": "Fixture Ring"}
        ),
        fixture_reading(**same_time, origin="test-fixture.vitaliq.other-app"),
        fixture_reading(
            **same_time, **skin, detail={"representation": "delta", "measurement_location": "Wrist"}
        ),
        fixture_reading(
            **same_time, **skin, detail={"representation": "delta", "measurement_location": "Finger"}
        ),
    )
    batch_id = uuid.UUID(body["batch_id"])
    assert post(client, make_token(), body).status_code == 201
    keys = [r.stream_key for r in repository.batches[(USER_A, batch_id)].readings]
    assert len(set(keys)) == 5
    assert keys[0] == (
        "restingHeartRate|health_connect|wearable|test-fixture.vitaliq.wearable"
        "|1/TestFixtureCo/Fixture Watch|-"
    )
    assert keys[3].endswith("|Wrist")


def test_same_batch_id_from_two_users_are_separate_batches(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    batch_id = uuid.uuid4()
    a = post(client, make_token(USER_A), fixture_batch(fixture_reading(value=61.0), batch_id=batch_id))
    b = post(client, make_token(USER_B), fixture_batch(fixture_reading(value=70.0), batch_id=batch_id))
    assert (a.status_code, b.status_code) == (201, 201)
    assert repository.batches[(USER_A, batch_id)].readings[0].value == 61.0
    assert repository.batches[(USER_B, batch_id)].readings[0].value == 70.0


def test_user_cannot_replay_or_overwrite_another_users_batch(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    body = fixture_batch(fixture_reading())
    assert post(client, make_token(USER_A), body).status_code == 201
    # Same body from B is B's own new batch: it is neither "already_stored" nor attached to A.
    response = post(client, make_token(USER_B), body)
    assert response.status_code == 201
    assert response.json()["status"] == "stored"
    assert len(repository.readings_for(USER_A)) == 1
    assert len(repository.readings_for(USER_B)) == 1


def test_service_takes_owner_only_from_principal() -> None:
    repo = InMemoryReadingRepository()
    service = IngestionService(repo, environment="test", clock=lambda: datetime(2026, 11, 30, tzinfo=UTC))
    batch = ReadingBatchV1.model_validate(fixture_batch())
    asyncio.run(service.ingest(Principal(user_id=USER_B, role="authenticated"), batch))
    assert [owner for owner, _ in repo.batches] == [USER_B]


def test_service_without_repository_raises_after_validation() -> None:
    service = IngestionService(None, environment="test")
    with pytest.raises(StorageUnavailableError):
        asyncio.run(
            service.ingest(Principal(USER_A, "authenticated"), ReadingBatchV1.model_validate(fixture_batch()))
        )


# ------------------------------------------------------------------ consent (0017)


def test_batch_without_consent_is_refused_and_nothing_stored(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    repository.consents = set()
    response = post(client, make_token(USER_A), fixture_batch())
    assert response.status_code == 403
    assert response.json() == {"detail": "consent_required", "stored": False}
    assert repository.batches == {}
    repository.consents = {(USER_A, "health_connect")}
    assert post(client, make_token(USER_A), fixture_batch()).status_code == 201
    # Another user's consent does not cover this one.
    assert post(client, make_token(USER_B), fixture_batch()).status_code == 403


# ------------------------------------------------------------------ phone step counter (0022)

#: TEST-ONLY phone origins. The SPN has the documented shape; it is not taken from a real device list.
PHONE_SPN = "com.android.healthconnect.phone.j0123456789abcdef0123456789abcdef"


def phone_steps(**overrides: Any) -> dict[str, Any]:
    """TEST-ONLY synthetic step reading from the phone's own counter. Not real health data."""
    reading = fixture_reading(
        metric="steps",
        value=40.0,
        unit="steps",
        start="2026-11-20T06:30:00Z",
        end="2026-11-20T06:31:00Z",
        origin=PHONE_SPN,
        device=None,
        recording_method=2,
        provenance="phone",
    )
    reading.update(overrides)
    return reading


@pytest.mark.parametrize("origin", [PHONE_SPN, "android"], ids=["spn", "legacy-android"])
def test_phone_steps_are_stored_as_phone_with_their_own_stream(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory, origin: str
) -> None:
    batch_id = uuid.uuid4()
    response = post(client, make_token(), fixture_batch(phone_steps(origin=origin), batch_id=batch_id))
    assert response.status_code == 201, response.text
    stored = repository.batches[(USER_A, batch_id)].readings[0]
    assert stored.provenance == "phone"
    # Source identity is kept: provenance and origin are both part of the stream key.
    assert f"|phone|{origin}|" in stored.stream_key


@pytest.mark.parametrize(
    "metric,unit,value",
    [("restingHeartRate", "bpm", 61.0), ("heartRate", "bpm", None), ("sleepSession", "min", 420.0)],
)
def test_phone_source_is_refused_for_any_metric_but_steps(
    client: TestClient,
    repository: InMemoryReadingRepository,
    make_token: TokenFactory,
    metric: str,
    unit: str,
    value: float | None,
) -> None:
    reading = phone_steps(metric=metric, unit=unit, value=value)
    response = post(client, make_token(), fixture_batch(reading))
    assert reasons(response) == ["phone_source_not_steps"]
    assert repository.calls == 0


@pytest.mark.parametrize(
    "origin",
    [
        "com.android.healthconnect.phone.j0123456789abcdef0123456789abcdef.evil",  # suffix
        "xcom.android.healthconnect.phone.j0123456789abcdef0123456789abcdef",  # prefix
        "com.android.healthconnect.phone.J0123456789ABCDEF0123456789ABCDEF",  # case
        "com.android.healthconnect.phone.j0123",  # too short
        "com.android.healthconnect.phone",
        "com.example.pedometer",
        "android.evil",
    ],
)
def test_phone_claim_with_an_origin_that_cannot_be_the_phone_is_refused(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory, origin: str
) -> None:
    response = post(client, make_token(), fixture_batch(phone_steps(origin=origin)))
    assert reasons(response) == ["unsupported_phone_claim"]
    assert repository.calls == 0


def test_phone_claim_without_origin_is_refused(client: TestClient, make_token: TokenFactory) -> None:
    response = post(client, make_token(), fixture_batch(phone_steps(origin=None)))
    assert reasons(response) == ["unsupported_phone_claim"]


def test_phone_claim_from_a_wearable_device_is_refused(client: TestClient, make_token: TokenFactory) -> None:
    # Phone data is never wearable, and wearable data is never re-labelled as phone.
    watch = {"type": 1, "manufacturer": "TestFixtureCo", "model": "Fixture Watch"}
    response = post(client, make_token(), fixture_batch(phone_steps(device=watch)))
    assert reasons(response) == ["unsupported_phone_claim"]


def test_manual_and_synthetic_rules_still_win_over_a_phone_claim(
    client: TestClient, make_token: TokenFactory
) -> None:
    assert reasons(post(client, make_token(), fixture_batch(phone_steps(recording_method=3)))) == [
        "manual_entry"
    ]
    toolbox = phone_steps(origin="androidx.health.connect.client.devtool")
    assert reasons(post(client, make_token(), fixture_batch(toolbox))) == ["synthetic_origin"]


def test_unknown_steps_from_an_spn_shaped_origin_stay_unknown(
    client: TestClient, repository: InMemoryReadingRepository, make_token: TokenFactory
) -> None:
    # The server never upgrades a label: an unverified origin sent as unknown is stored as unknown.
    batch_id = uuid.uuid4()
    reading = phone_steps(provenance="unknown")
    assert post(client, make_token(), fixture_batch(reading, batch_id=batch_id)).status_code == 201
    assert repository.batches[(USER_A, batch_id)].readings[0].provenance == "unknown"
