"""Health-reading batch ingestion contract, version 1.

This is the wire contract, versioned on its own (``schema_version``) and independent of any
database model. Field-by-field it carries the mobile app's ``NormalizedReading``
(``src/health/health-data.types.ts``) in snake_case. The mapping and known gaps are documented in
backend/README.md.

Structural rules live here (types, units, finite numbers, timezone-aware timestamps, per-metric
detail fields, batch size). Ingestion policy (provenance, synthetic origins, duplicates, clock
checks) lives in ``app.services.ingestion`` so it is applied in one place.

There is deliberately no ``user_id`` anywhere: ownership comes only from the verified token, and
unknown fields are rejected, so a client cannot supply one.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from app.domain.readings import (
    METRIC_UNITS,
    MetricKey,
    ProvenanceValue,
    SkinTemperatureLocation,
    SourceValue,
)

SchemaVersion = Literal["vitaliq.health-readings.v1"]
SCHEMA_VERSION: SchemaVersion = "vitaliq.health-readings.v1"

#: Maximum readings per batch. A bound on request size and on the work one request can cause,
#: not a health rule. 500 keeps a batch well under 1 MB of JSON; clients split larger uploads
#: into several batches, each with its own batch_id.
MAX_READINGS_PER_BATCH = 500

#: ISO 8601 / java.time.ZoneOffset range, +/-18:00.
MAX_ZONE_OFFSET_SECONDS = 18 * 3600

FiniteFloat = Annotated[float, Field(allow_inf_nan=False)]
ShortText = Annotated[str, Field(min_length=1, max_length=256)]


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=False)


class DeviceContext(_StrictModel):
    """Health Connect ``Device`` (mobile ``DeviceInfo``). ``typeLabel`` is display-only and derived
    from ``type`` on the phone, so it is not part of the contract."""

    type: int | None = Field(default=None, ge=0, le=255, description="Raw Health Connect Device.type.")
    manufacturer: Annotated[str, Field(max_length=128)] | None = None
    model: Annotated[str, Field(max_length=128)] | None = None


class ReadingDetail(_StrictModel):
    """Representation details that keep distinct measurement streams apart (mobile ``detail``).
    Each field is only allowed on the metric that produces it."""

    # skinTemperature
    representation: Literal["delta"] | None = None
    baseline_celsius: FiniteFloat | None = None
    measurement_location: SkinTemperatureLocation | None = None
    # hrvRmssd
    method: Literal["RMSSD"] | None = None
    # heartRate (series record: the value is null and the samples are counted)
    sample_count: int | None = Field(default=None, ge=0)
    last_sample_bpm: FiniteFloat | None = None
    # sleepSession
    stages_present: bool | None = None
    stage_count: int | None = Field(default=None, ge=0)
    asleep_minutes: Annotated[float, Field(ge=0, allow_inf_nan=False)] | None = None


_DETAIL_FIELDS_BY_METRIC: dict[str, frozenset[str]] = {
    "skinTemperature": frozenset({"representation", "baseline_celsius", "measurement_location"}),
    "hrvRmssd": frozenset({"method"}),
    "heartRate": frozenset({"sample_count", "last_sample_bpm"}),
    "sleepSession": frozenset({"stages_present", "stage_count", "asleep_minutes"}),
}


class ReadingV1(_StrictModel):
    metric: MetricKey
    value: FiniteFloat | None = Field(
        description="Null when the record carries no measurement. Never 0 as a stand-in.",
    )
    unit: str = Field(description="Must equal the metric's canonical unit; no conversion is done.")
    start: AwareDatetime = Field(description="Timezone-aware ISO 8601 instant.")
    end: AwareDatetime = Field(description="Timezone-aware ISO 8601 instant. Equal to start for instants.")
    zone_offset_seconds: int | None = Field(
        default=None,
        ge=-MAX_ZONE_OFFSET_SECONDS,
        le=MAX_ZONE_OFFSET_SECONDS,
        description="Local UTC offset recorded with the reading, when the record carries one.",
    )
    source: SourceValue = Field(description="Original provider that supplied the record.")
    origin: ShortText | None = Field(
        default=None, description="Package name of the app that wrote the record."
    )
    device: DeviceContext | None = None
    recording_method: int | None = Field(
        default=None, ge=0, le=3, description="Raw Health Connect Metadata.recordingMethod."
    )
    provenance: ProvenanceValue = Field(
        description="As classified on the phone. 'synthetic' and 'manual' are rejected; "
        "'unknown' stays unknown."
    )
    external_id: ShortText | None = Field(
        default=None, description="Provider record id, when available. Used for de-duplication."
    )
    detail: ReadingDetail | None = None

    @field_validator("value", mode="before")
    @classmethod
    def _numeric_only(cls, v: Any) -> Any:
        # Do not let "72" or true be coerced into a measurement.
        if isinstance(v, (bool, str)):
            raise ValueError("value must be a JSON number or null")
        return v

    @field_validator("start", "end", mode="before")
    @classmethod
    def _iso_string_only(cls, v: Any) -> Any:
        # Epoch numbers would be silently read as UTC. Require an ISO 8601 string whose offset
        # (or Z) is explicit; AwareDatetime then rejects strings without one.
        if not isinstance(v, str):
            raise ValueError("timestamp must be an ISO 8601 string with a UTC offset")
        return v

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        expected_unit = METRIC_UNITS[self.metric]
        if self.unit != expected_unit:
            raise ValueError(f"unit for {self.metric} must be {expected_unit!r}")
        if self.end < self.start:
            raise ValueError("end must not be before start")

        allowed = _DETAIL_FIELDS_BY_METRIC.get(self.metric, frozenset())
        present = self.detail.model_fields_set if self.detail else set()
        stray = sorted(present - allowed)
        if stray:
            raise ValueError(f"detail fields {stray} are not valid for {self.metric}")

        if self.metric == "skinTemperature" and (
            self.detail is None or self.detail.representation != "delta"
        ):
            # Skin temperature is a change from the device baseline, never an absolute temperature.
            raise ValueError("skinTemperature requires detail.representation = 'delta'")
        if self.metric == "heartRate" and self.value is not None:
            # A heart-rate record is a series; the mobile contract leaves its value null.
            raise ValueError("heartRate value must be null; send sample details instead")
        if self.metric in ("steps", "sleepSession") and self.value is not None and self.value < 0:
            raise ValueError(f"{self.metric} value is a count or duration and cannot be negative")
        return self


class ReadingBatchV1(_StrictModel):
    schema_version: SchemaVersion
    batch_id: UUID = Field(
        description="Client-generated idempotency key. Re-sending the same batch is safe; reusing the "
        "id with different content is a conflict.",
    )
    readings: list[ReadingV1] = Field(min_length=1, max_length=MAX_READINGS_PER_BATCH)


class BatchReceiptV1(BaseModel):
    """Returned only after the repository has durably stored the batch."""

    schema_version: SchemaVersion = SCHEMA_VERSION
    batch_id: UUID
    status: Literal["stored", "already_stored"]
    stored_count: int
