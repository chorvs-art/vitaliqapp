"""Ingestion policy and hand-off to storage.

The service applies every rule that is about *whether* a reading may enter automatic ingestion,
derives the stream identity, and passes an owner-stamped batch to the repository. It never
reports success unless the repository says the batch is stored.

Rejections are all-or-nothing: if any reading breaks a rule the whole batch is refused with the
index and reason of each offending reading. Values are never echoed back or logged.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from app.core.config import Environment
from app.core.security import Principal
from app.domain.readings import (
    INGESTIBLE_PROVENANCE,
    PHONE_SOURCE_METRICS,
    RECORDING_METHOD_MANUAL,
    device_key,
    is_synthetic_origin,
    is_test_fixture_origin,
    reading_fingerprint,
    stream_key,
    supports_phone_claim,
    supports_wearable_claim,
)
from app.repositories.readings import IngestBatch, IngestReading, ReadingRepository, StoreResult
from app.schemas.ingestion import ReadingBatchV1, ReadingV1

#: How far past the server clock a reading may end. Allows for phone clock drift; not a health rule.
MAX_FUTURE_SKEW = timedelta(minutes=5)


@dataclass(frozen=True)
class Rejection:
    index: int
    reason: str


class IngestionRejectedError(Exception):
    def __init__(self, rejections: list[Rejection]) -> None:
        super().__init__(f"{len(rejections)} reading(s) rejected")
        self.rejections = rejections


class StorageUnavailableError(Exception):
    """No storage adapter is configured, so nothing can be stored."""


class ConsentRequiredError(Exception):
    """The owner has no active consent for a source in the batch. Nothing was stored."""


class IdempotencyConflictError(Exception):
    """The batch_id was already used by this owner for different content."""


def content_digest(batch: ReadingBatchV1) -> str:
    canonical = json.dumps(batch.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _reading_rejection(r: ReadingV1, *, environment: Environment, now: datetime) -> str | None:
    # Order mirrors normalize.ts provenanceFor: synthetic first, then manual, then the wearable bar.
    if r.provenance == "synthetic":
        return "synthetic_provenance"
    if is_synthetic_origin(r.origin):
        return "synthetic_origin"
    if is_test_fixture_origin(r.origin) and environment != "test":
        return "test_fixture_origin"
    if r.provenance == "manual" or r.recording_method == RECORDING_METHOD_MANUAL:
        return "manual_entry"
    if r.provenance not in INGESTIBLE_PROVENANCE:
        return "provenance_not_allowed"
    if r.provenance == "wearable" and not supports_wearable_claim(
        r.device.type if r.device else None, r.recording_method
    ):
        # The claim is refused, never downgraded: the phone must send what it actually knows.
        return "unsupported_wearable_claim"
    if r.provenance == "phone":
        if r.metric not in PHONE_SOURCE_METRICS:
            return "phone_source_not_steps"
        if not supports_phone_claim(r.metric, r.origin, r.device.type if r.device else None):
            # Refused, never downgraded to unknown: the phone verifies the origin before claiming it.
            return "unsupported_phone_claim"
    if r.end > now + MAX_FUTURE_SKEW:
        return "future_timestamp"
    return None


def _to_ingest_reading(r: ReadingV1) -> IngestReading:
    location = r.detail.measurement_location if r.detail else None
    detail = r.detail.model_dump(exclude_none=True) if r.detail else {}
    key = stream_key(
        metric=r.metric,
        source=r.source,
        provenance=r.provenance,
        origin=r.origin,
        device=device_key(
            r.device.type if r.device else None,
            r.device.manufacturer if r.device else None,
            r.device.model if r.device else None,
            present=r.device is not None,
        ),
        location=location,
    )
    return IngestReading(
        stream_key=key,
        metric=r.metric,
        value=r.value,
        unit=r.unit,
        start=r.start,
        end=r.end,
        zone_offset_seconds=r.zone_offset_seconds,
        source=r.source,
        origin=r.origin,
        device_type=r.device.type if r.device else None,
        device_manufacturer=r.device.manufacturer if r.device else None,
        device_model=r.device.model if r.device else None,
        recording_method=r.recording_method,
        provenance=r.provenance,
        external_id=r.external_id,
        detail=detail,
        fingerprint=reading_fingerprint(
            stream_key=key,
            metric=r.metric,
            unit=r.unit,
            value=r.value,
            start=r.start,
            end=r.end,
            zone_offset_seconds=r.zone_offset_seconds,
            recording_method=r.recording_method,
            external_id=r.external_id,
            detail=detail,
        ),
    )


class IngestionService:
    def __init__(
        self,
        repository: ReadingRepository | None,
        *,
        environment: Environment,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._repository = repository
        self._environment = environment
        self._clock = clock

    def prepare(self, owner_id: UUID, batch: ReadingBatchV1) -> IngestBatch:
        """Apply ingestion policy and build the owner-stamped batch. Raises IngestionRejectedError."""
        now = self._clock()
        rejections: list[Rejection] = []
        prepared: list[IngestReading] = []
        seen: set[tuple[str, datetime, datetime]] = set()
        for i, reading in enumerate(batch.readings):
            reason = _reading_rejection(reading, environment=self._environment, now=now)
            if reason:
                rejections.append(Rejection(i, reason))
                continue
            item = _to_ingest_reading(reading)
            identity = (item.stream_key, item.start, item.end)
            if identity in seen:
                rejections.append(Rejection(i, "duplicate_reading"))
                continue
            seen.add(identity)
            prepared.append(item)
        if rejections:
            raise IngestionRejectedError(rejections)
        return IngestBatch(
            owner_id=owner_id,
            batch_id=batch.batch_id,
            schema_version=batch.schema_version,
            content_sha256=content_digest(batch),
            received_at=now,
            readings=tuple(prepared),
        )

    async def ingest(self, principal: Principal, batch: ReadingBatchV1) -> StoreResult:
        # Ownership is the verified subject. Nothing in the request can change it.
        prepared = self.prepare(principal.user_id, batch)
        if self._repository is None:
            raise StorageUnavailableError
        result = await self._repository.store_batch(prepared)
        if result.outcome == "consent_required":
            raise ConsentRequiredError
        if result.outcome == "conflict":
            raise IdempotencyConflictError
        return result
