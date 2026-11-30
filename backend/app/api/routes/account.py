"""Account routes: export of everything the server holds about the caller (FR-19)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import JSONResponse

from app.api.dependencies import CurrentPrincipal
from app.repositories.export import ExportRepository

router = APIRouter(prefix="/v1/me", tags=["account"])


@router.get(
    "/export",
    summary="Export my data",
    description="Everything the server holds about the authenticated user, as JSON. Audited and "
    "limited to 5 exports per account in 24 hours.",
    responses={
        401: {"description": "Missing or invalid access token."},
        429: {"description": "Export limit reached; try again later."},
        503: {"description": "Storage is not configured or not reachable."},
    },
)
async def export_my_data(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    database = request.app.state.database
    if database is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="storage_not_configured")
    data: dict[str, Any] | None = await ExportRepository(database).export(principal.user_id)
    if data is None:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, detail="export_limit_reached")
    return JSONResponse(
        data,
        headers={
            "Content-Disposition": 'attachment; filename="vitaliq-export.json"',
            "Cache-Control": "no-store",
        },
    )
