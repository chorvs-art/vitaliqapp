"""Storage boundary for ingested readings.

Implementations: ``app.repositories.postgres.PostgresReadingRepository`` (production, needs
migrations 0001-0008) and the in-memory fake in ``tests/fakes.py``. Without a configured database
the application is built with ``repository=None`` and the ingestion endpoint returns HTTP 503.

Contract every implementation must honour (tests/test_repository_contract.py checks the fake,
tests/postgres/ checks the PostgreSQL adapter):

1. ``store_batch`` is atomic: either every reading of the batch is stored, or none is.
2. Idempotency is scoped per owner: the key is ``(owner_id, batch_id)``.
   * New key                         -> store, return ``created``.
   * Same key, same ``content_sha256`` -> store nothing, return ``replayed`` with the original count.
   * Same key, different content      -> store nothing, return ``conflict``.
   The same ``batch_id`` from two different owners is two unrelated batches.
3. Rows are written with ``owner_id`` from the batch, which the service takes from the verified
   token. An implementation never accepts an owner from anywhere else.
4. Readings with different ``stream_key`` values are never merged, averaged or de-duplicated
   against each other.
5. ``StorageError`` is raised for any storage failure; it must not include reading values.
6. Nothing is stored unless the owner has an active consent (migration 0017) for every source in
   the batch; otherwise ``consent_required`` is returned and nothing is written. The check happens
   in the same transaction as the write.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol
from uuid import UUID


@dataclass(frozen=True)
class IngestReading:
    """One validated reading, ready to store. ``stream_key`` is derived server-side."""

    stream_key: str
    metric: str
    value: float | None
    unit: str
    start: datetime
    end: datetime
    zone_offset_seconds: int | None
    source: str
    origin: str | None
    device_type: int | None
    device_manufacturer: str | None
    device_model: str | None
    recording_method: int | None
    provenance: str
    external_id: str | None
    detail: dict[str, str | float | int | bool]
    #: Server-computed SHA-256 hex of the canonical reading (``domain.readings.reading_fingerprint``).
    fingerprint: str


@dataclass(frozen=True)
class IngestBatch:
    owner_id: UUID
    batch_id: UUID
    schema_version: str
    content_sha256: str
    received_at: datetime
    readings: tuple[IngestReading, ...]


StoreOutcome = Literal["created", "replayed", "conflict", "consent_required"]


@dataclass(frozen=True)
class StoreResult:
    outcome: StoreOutcome
    stored_count: int


class StorageError(Exception):
    """Storage failed. The message must not contain health values."""


class ReadingRepository(Protocol):
    async def store_batch(self, batch: IngestBatch) -> StoreResult: ...
