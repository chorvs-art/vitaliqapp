"""Application factory.

Run locally from the backend directory with ``uvicorn app.main:create_app --factory --reload``.
There is no module-level app instance, so importing this module never reads the environment.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import __version__
from app.api.routes import account, coach, connections, ingestion, operations
from app.core.config import Settings
from app.core.security import TokenVerifier, build_verifier
from app.repositories.postgres import Database, OperationRefused, PostgresReadingRepository
from app.repositories.readings import ReadingRepository, StorageError
from app.services.ingestion import (
    ConsentRequiredError,
    IdempotencyConflictError,
    IngestionRejectedError,
    StorageUnavailableError,
)

logger = logging.getLogger("vitaliq")

_UNSET = object()


def create_app(
    settings: Settings | None = None,
    *,
    verifier: TokenVerifier | object | None = _UNSET,
    repository: ReadingRepository | object | None = _UNSET,
    database: Database | None = None,
) -> FastAPI:
    """Build the app.

    ``verifier`` defaults to the one built from ``settings`` (``None`` when auth is not configured,
    which makes protected routes fail closed).

    ``repository`` defaults to the PostgreSQL adapter when ``VITALIQ_DATABASE_URL`` is valid, and to
    ``None`` (ingestion answers 503) otherwise. Passing ``repository`` explicitly, for example a
    test fake or ``None``, skips the database entirely unless ``database`` is passed too, in which
    case readiness pings it.

    The pool is opened in the lifespan and never blocks startup: the app starts and serves
    ``/healthz`` even when PostgreSQL is down.
    """
    settings = settings or Settings()
    if repository is _UNSET:
        database = None
        repository = None
        if settings.database_status.ok and settings.database_url is not None:
            database = Database(
                settings.database_url.get_secret_value(),
                max_size=settings.database_pool_max_size,
                timeout_seconds=settings.database_connect_timeout_seconds,
            )
            repository = PostgresReadingRepository(database)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if database is not None:
            database.open()
        try:
            yield
        finally:
            if database is not None:
                database.close()

    # The interactive docs and schema are for development; a production API does not advertise them.
    public_docs = settings.environment != "production"
    app = FastAPI(
        lifespan=lifespan,
        docs_url="/docs" if public_docs else None,
        redoc_url="/redoc" if public_docs else None,
        openapi_url="/openapi.json" if public_docs else None,
        title="VITALIQ API",
        version=__version__,
        summary="Authenticated health-reading ingestion for VITALIQ.",
        description="Backend for the VITALIQ mobile app. Real health ingestion stays disabled until "
        "the informed-consent flow and upload policy are approved.",
    )
    app.state.settings = settings
    app.state.verifier = build_verifier(settings) if verifier is _UNSET else verifier
    app.state.repository = repository
    app.state.database = database

    if settings.cors_allow_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_allow_origins,
            allow_methods=["GET", "POST"],
            allow_headers=["Authorization", "Content-Type"],
            allow_credentials=False,
        )

    app.include_router(operations.router)
    app.include_router(ingestion.router)
    app.include_router(account.router)
    app.include_router(connections.router)
    app.include_router(coach.router)
    _install_error_handlers(app)
    return app


#: Database refusals (0026 functions) and the HTTP status each one means.
_REFUSAL_STATUS: dict[str, int] = {
    "deletion_pending": status.HTTP_409_CONFLICT,
    "provider_retired": status.HTTP_410_GONE,
    "metrics_required": status.HTTP_422_UNPROCESSABLE_CONTENT,
    "invalid_platform": status.HTTP_422_UNPROCESSABLE_CONTENT,
    "invalid_token": status.HTTP_422_UNPROCESSABLE_CONTENT,
}


def _install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        # FastAPI's default response echoes the offending input back. Health values and tokens
        # must not be reflected, so only the location, message and error type are returned.
        errors = [{"loc": e.get("loc"), "msg": e.get("msg"), "type": e.get("type")} for e in exc.errors()]
        return JSONResponse(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, content={"detail": errors})

    @app.exception_handler(IngestionRejectedError)
    async def _rejected(_: Request, exc: IngestionRejectedError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content={
                "detail": "readings_rejected",
                "rejections": [{"index": r.index, "reason": r.reason} for r in exc.rejections],
            },
        )

    @app.exception_handler(StorageUnavailableError)
    async def _no_storage(_: Request, __: StorageUnavailableError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "storage_not_configured", "stored": False},
        )

    @app.exception_handler(OperationRefused)
    async def _refused(_: Request, exc: OperationRefused) -> JSONResponse:
        # A fixed code raised on purpose by a VITALIQ database function (never row data).
        code = _REFUSAL_STATUS.get(exc.code)
        if code is None:
            logger.error("unexpected database refusal")
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content={"detail": "storage_error"}
            )
        return JSONResponse(status_code=code, content={"detail": exc.code})

    @app.exception_handler(StorageError)
    async def _storage_failed(_: Request, __: StorageError) -> JSONResponse:
        logger.error("storage failure during ingestion")
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "storage_unavailable", "stored": False},
        )

    @app.exception_handler(ConsentRequiredError)
    async def _no_consent(_: Request, __: ConsentRequiredError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_403_FORBIDDEN,
            content={"detail": "consent_required", "stored": False},
        )

    @app.exception_handler(IdempotencyConflictError)
    async def _conflict(_: Request, __: IdempotencyConflictError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={"detail": "batch_id_reused_with_different_content"},
        )
