"""Liveness and readiness. Liveness never touches the database; readiness pings it."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response, status

from app import __version__
from app.api.dependencies import get_repository, get_settings
from app.core.config import Settings
from app.repositories.postgres import Database
from app.repositories.readings import ReadingRepository
from app.schemas.ingestion import SCHEMA_VERSION

router = APIRouter(tags=["operations"])


@router.get("/healthz", summary="Liveness")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@router.get(
    "/readyz",
    summary="Readiness",
    description="Ready when auth is configured and storage is configured and answering: with "
    "PostgreSQL that means `select 1` succeeds and the ingestion role and schema (migrations "
    "0007/0008) are usable. It does not contact Supabase Auth. Secrets, hosts and connection "
    "strings are never included.",
    responses={503: {"description": "A required component is not configured or not reachable."}},
)
async def readyz(
    request: Request,
    response: Response,
    settings: Annotated[Settings, Depends(get_settings)],
    repository: Annotated[ReadingRepository | None, Depends(get_repository)],
) -> dict[str, Any]:
    auth = settings.auth_status
    checks: dict[str, dict[str, Any]] = {
        "auth": {
            "status": "configured" if auth.ok else "not_configured",
            "mode": auth.mode,
            "problem": auth.problem,
        },
        "storage": await _storage_check(request.app.state.database, repository, settings),
    }
    ready = all(c["status"] == "configured" for c in checks.values())
    if not ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return {
        "status": "ready" if ready else "not_ready",
        "environment": settings.environment,
        "version": __version__,
        "ingestion_schema": SCHEMA_VERSION,
        "checks": checks,
    }


async def _storage_check(
    database: Database | None, repository: ReadingRepository | None, settings: Settings
) -> dict[str, Any]:
    if database is not None:
        problem = await database.aping()
        return {"status": "configured" if problem is None else "unavailable", "problem": problem}
    if repository is not None:
        # An injected repository without a database (tests): nothing to ping.
        return {"status": "configured", "problem": None}
    return {"status": "not_configured", "problem": settings.database_status.problem}
