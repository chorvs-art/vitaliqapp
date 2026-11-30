"""Test-only doubles. Nothing in ``app/`` imports this module."""

from __future__ import annotations

from dataclasses import dataclass, field
from uuid import UUID

from jwt import PyJWK

from app.core.security import TokenRejectedError, VerificationUnavailableError
from app.repositories.readings import IngestBatch, StoreResult


@dataclass
class InMemoryReadingRepository:
    """Implements the ReadingRepository contract in memory, for tests only."""

    batches: dict[tuple[UUID, UUID], IngestBatch] = field(default_factory=dict)
    calls: int = 0
    #: (owner, source) pairs with an active consent. None means every owner consented to everything.
    consents: set[tuple[UUID, str]] | None = None

    async def store_batch(self, batch: IngestBatch) -> StoreResult:
        self.calls += 1
        if self.consents is not None and any(
            (batch.owner_id, r.source) not in self.consents for r in batch.readings
        ):
            return StoreResult("consent_required", 0)
        key = (batch.owner_id, batch.batch_id)
        existing = self.batches.get(key)
        if existing is None:
            self.batches[key] = batch
            return StoreResult("created", len(batch.readings))
        if existing.content_sha256 == batch.content_sha256:
            return StoreResult("replayed", len(existing.readings))
        return StoreResult("conflict", 0)

    def readings_for(self, owner_id: UUID) -> list[object]:
        return [r for (owner, _), b in self.batches.items() if owner == owner_id for r in b.readings]


class StaticKeySource:
    """A fixed JWKS for tests. No network."""

    def __init__(self, keys: dict[str, PyJWK]) -> None:
        self._keys = keys

    def get_key(self, kid: str) -> PyJWK:
        try:
            return self._keys[kid]
        except KeyError:
            raise TokenRejectedError("unknown_signing_key") from None


class UnreachableKeySource:
    def get_key(self, kid: str) -> PyJWK:
        raise VerificationUnavailableError("JWKS endpoint unreachable")
