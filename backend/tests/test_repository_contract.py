"""ReadingRepository contract (see app/repositories/readings.py).

Runs against the in-memory fake today. The PostgreSQL adapter in the next task should be added
to the ``repository_factory`` parametrisation so it is held to exactly the same rules.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Callable
from datetime import UTC, datetime

import pytest

from app.repositories.readings import IngestBatch, ReadingRepository
from app.schemas.ingestion import ReadingBatchV1
from app.services.ingestion import IngestionService
from tests.conftest import USER_A, USER_B, fixture_batch, fixture_reading
from tests.fakes import InMemoryReadingRepository


@pytest.fixture(params=[InMemoryReadingRepository], ids=["in-memory"])
def repository_factory(request: pytest.FixtureRequest) -> Callable[[], ReadingRepository]:
    factory: Callable[[], ReadingRepository] = request.param
    return factory


def prepared(owner: uuid.UUID, batch_id: uuid.UUID, value: float = 61.0) -> IngestBatch:
    service = IngestionService(None, environment="test", clock=lambda: datetime(2026, 11, 30, tzinfo=UTC))
    body = fixture_batch(fixture_reading(value=value), batch_id=batch_id)
    return service.prepare(owner, ReadingBatchV1.model_validate(body))


def test_contract(repository_factory: Callable[[], ReadingRepository]) -> None:
    repo = repository_factory()
    batch_id = uuid.uuid4()
    store = lambda b: asyncio.run(repo.store_batch(b))  # noqa: E731

    first = store(prepared(USER_A, batch_id))
    assert (first.outcome, first.stored_count) == ("created", 1)

    again = store(prepared(USER_A, batch_id))
    assert (again.outcome, again.stored_count) == ("replayed", 1)

    assert store(prepared(USER_A, batch_id, value=99.0)).outcome == "conflict"

    other_owner = store(prepared(USER_B, batch_id))
    assert other_owner.outcome == "created"


def test_digest_depends_on_content_not_owner() -> None:
    batch_id = uuid.uuid4()
    a, b = prepared(USER_A, batch_id), prepared(USER_B, batch_id)
    assert a.content_sha256 == b.content_sha256
    assert prepared(USER_A, batch_id, value=62.0).content_sha256 != a.content_sha256
