"""Request dependencies. Everything is read from ``app.state`` so tests can inject a verifier and a
repository through ``create_app`` without patching globals."""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings
from app.core.security import (
    Principal,
    TokenRejectedError,
    TokenVerifier,
    VerificationUnavailableError,
)
from app.repositories.readings import ReadingRepository
from app.services.ingestion import IngestionService

logger = logging.getLogger("vitaliq.auth")

_bearer = HTTPBearer(auto_error=False, description="Supabase user access token.")

_UNAUTHORIZED_HEADERS = {"WWW-Authenticate": 'Bearer error="invalid_token"'}


def get_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def get_verifier(request: Request) -> TokenVerifier | None:
    verifier: TokenVerifier | None = request.app.state.verifier
    return verifier


def get_repository(request: Request) -> ReadingRepository | None:
    repository: ReadingRepository | None = request.app.state.repository
    return repository


def require_principal(
    verifier: Annotated[TokenVerifier | None, Depends(get_verifier)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> Principal:
    if verifier is None:
        # Fail closed: without verified auth configuration no protected route runs.
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="authentication_not_configured")
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            detail="missing_bearer_token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        return verifier.verify(credentials.credentials)
    except TokenRejectedError as exc:
        # The reason code is safe to log. The token itself is never logged or returned.
        logger.info("access token rejected: %s", exc.reason)
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, detail="invalid_token", headers=_UNAUTHORIZED_HEADERS
        ) from None
    except VerificationUnavailableError:
        logger.warning("access token could not be verified: signing keys unavailable")
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, detail="authentication_unavailable"
        ) from None


def get_ingestion_service(
    settings: Annotated[Settings, Depends(get_settings)],
    repository: Annotated[ReadingRepository | None, Depends(get_repository)],
) -> IngestionService:
    return IngestionService(repository, environment=settings.environment)


CurrentPrincipal = Annotated[Principal, Depends(require_principal)]
Ingestion = Annotated[IngestionService, Depends(get_ingestion_service)]
