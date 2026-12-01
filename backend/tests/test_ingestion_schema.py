"""Structural validation of the v1 contract. All readings are TEST-ONLY synthetic fixtures."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from app.schemas.ingestion import MAX_READINGS_PER_BATCH, ReadingBatchV1
from tests.conftest import fixture_batch, fixture_reading


def parse(body: dict[str, Any]) -> ReadingBatchV1:
    return ReadingBatchV1.model_validate(body)


def invalid(*readings: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        parse(fixture_batch(*readings))


def test_valid_batch() -> None:
    batch = parse(fixture_batch(fixture_reading()))
    assert batch.readings[0].provenance == "wearable"
    assert batch.readings[0].start.utcoffset() is not None


def test_every_mobile_metric_has_a_valid_shape() -> None:
    parse(
        fixture_batch(
            fixture_reading(),
            fixture_reading(
                metric="heartRate",
                value=None,
                start="2026-11-20T07:00:00Z",
                end="2026-11-20T07:05:00Z",
                detail={"sample_count": 30, "last_sample_bpm": 70.0},
            ),
            fixture_reading(metric="hrvRmssd", value=48.2, unit="ms RMSSD", detail={"method": "RMSSD"}),
            fixture_reading(metric="respiratoryRate", value=14.5, unit="breaths/min"),
            fixture_reading(
                metric="skinTemperature",
                value=-0.3,
                unit="°C change from device baseline",
                detail={"representation": "delta", "baseline_celsius": 33.1, "measurement_location": "Wrist"},
            ),
            fixture_reading(
                metric="sleepSession",
                value=420.0,
                unit="min",
                start="2026-11-19T23:00:00+08:00",
                end="2026-11-20T06:00:00+08:00",
                detail={"stages_present": True, "stage_count": 12, "asleep_minutes": 390.0},
            ),
            fixture_reading(
                metric="steps",
                value=1200.0,
                unit="steps",
                start="2026-11-20T08:00:00Z",
                end="2026-11-20T09:00:00Z",
            ),
        )
    )


def test_null_value_is_kept_as_missing_not_zero() -> None:
    batch = parse(fixture_batch(fixture_reading(value=None)))
    assert batch.readings[0].value is None


@pytest.mark.parametrize("ts", ["2026-11-20T06:30:00", "2026-11-20", "yesterday", "", 1763620200])
def test_timestamps_must_be_timezone_aware(ts: object) -> None:
    invalid(fixture_reading(start=ts, end=ts))


def test_end_before_start() -> None:
    invalid(fixture_reading(start="2026-11-20T07:00:00Z", end="2026-11-20T06:00:00Z"))


@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf")])
def test_non_finite_values(value: float) -> None:
    invalid(fixture_reading(value=value))


@pytest.mark.parametrize("value", ["61", True, [61]])
def test_value_must_be_a_number(value: object) -> None:
    invalid(fixture_reading(value=value))


def test_non_finite_detail_values() -> None:
    invalid(
        fixture_reading(
            metric="skinTemperature",
            value=0.1,
            unit="°C change from device baseline",
            detail={"representation": "delta", "baseline_celsius": float("nan")},
        )
    )


def test_unit_must_match_mobile_canonical_unit() -> None:
    invalid(fixture_reading(unit="beats/min"))
    invalid(
        fixture_reading(metric="skinTemperature", value=36.5, unit="°C", detail={"representation": "delta"})
    )


def test_skin_temperature_must_be_a_delta() -> None:
    invalid(fixture_reading(metric="skinTemperature", value=0.2, unit="°C change from device baseline"))


def test_heart_rate_series_value_must_be_null() -> None:
    invalid(fixture_reading(metric="heartRate", value=72.0, detail={"sample_count": 1}))


def test_detail_fields_are_metric_specific() -> None:
    invalid(fixture_reading(detail={"measurement_location": "Wrist"}))  # location on resting HR


def test_counts_and_durations_cannot_be_negative() -> None:
    invalid(fixture_reading(metric="steps", value=-5.0, unit="steps"))


@pytest.mark.parametrize("metric", ["bloodPressure", "activeMinutes", "RestingHeartRate"])
def test_unknown_metrics(metric: str) -> None:
    invalid(fixture_reading(metric=metric))


def test_unknown_provider() -> None:
    invalid(fixture_reading(source="apple_health"))


def test_unknown_fields_are_rejected() -> None:
    invalid(fixture_reading(quality="ok"))
    invalid(fixture_reading(device={"type": 1, "typeLabel": "Watch"}))
    body = fixture_batch()
    body["extra"] = 1
    with pytest.raises(ValidationError):
        parse(body)


def test_zone_offset_range() -> None:
    invalid(fixture_reading(zone_offset_seconds=19 * 3600))


def test_schema_version_is_required_and_exact() -> None:
    body = fixture_batch()
    body["schema_version"] = "v2"
    with pytest.raises(ValidationError):
        parse(body)


def test_batch_id_must_be_uuid() -> None:
    body = fixture_batch()
    body["batch_id"] = "batch-1"
    with pytest.raises(ValidationError):
        parse(body)


def test_batch_size_limits() -> None:
    parse(fixture_batch(*[fixture_reading() for _ in range(MAX_READINGS_PER_BATCH)]))
    with pytest.raises(ValidationError):
        parse(fixture_batch(*[fixture_reading() for _ in range(MAX_READINGS_PER_BATCH + 1)]))
    body = fixture_batch()
    body["readings"] = []
    with pytest.raises(ValidationError):
        parse(body)


def test_provenance_vocabulary_is_the_mobile_one() -> None:
    invalid(fixture_reading(provenance="aggregate"))
    invalid(fixture_reading(provenance="clinical"))
