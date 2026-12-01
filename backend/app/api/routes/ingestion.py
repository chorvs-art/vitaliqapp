"""Health-reading ingestion routes. Thin: validation is in the schema, policy in the service."""

from __future__ import annotations

from fastapi import APIRouter, Response, status

from app.api.dependencies import CurrentPrincipal, Ingestion
from app.schemas.ingestion import BatchReceiptV1, ReadingBatchV1

router = APIRouter(prefix="/v1/health", tags=["ingestion"])


@router.post(
    "/readings/batch",
    status_code=status.HTTP_201_CREATED,
    response_model=BatchReceiptV1,
    summary="Ingest a batch of health readings",
    description="Stores a batch of normalized readings for the authenticated user. The owner is the "
    "verified token subject. Re-sending a stored batch returns 200 with status 'already_stored'.",
    responses={
        200: {
            "model": BatchReceiptV1,
            "description": "This batch was already stored; nothing new was written.",
        },
        401: {"description": "Missing or invalid access token."},
        403: {"description": "No active consent for a source in the batch. Nothing was stored."},
        409: {"description": "batch_id was already used for different content."},
        422: {"description": "The request is invalid or a reading is not allowed into automatic ingestion."},
        503: {"description": "Authentication or storage is not configured. Nothing was stored."},
    },
)
async def ingest_reading_batch(
    batch: ReadingBatchV1,
    principal: CurrentPrincipal,
    service: Ingestion,
    response: Response,
) -> BatchReceiptV1:
    result = await service.ingest(principal, batch)
    replayed = result.outcome == "replayed"
    if replayed:
        response.status_code = status.HTTP_200_OK
    return BatchReceiptV1(
        batch_id=batch.batch_id,
        status="already_stored" if replayed else "stored",
        stored_count=result.stored_count,
    )
