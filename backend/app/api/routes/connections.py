"""Vendor connection routes (FR-1, FR-23). Tokens never leave the server: the app gets an
authorisation URL to open in the system browser, safe status metadata, and nothing else."""

from __future__ import annotations

import asyncio
import logging
import urllib.parse
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse

from app.api.dependencies import CurrentPrincipal
from app.processing.schedule import user_zone
from app.services.vendors import VendorFlowError, VendorService
from app.vendors.base import VendorError, urllib_transport
from app.vendors.crypto import TokenCryptoError

logger = logging.getLogger("vitaliq.vendors")

router = APIRouter(prefix="/v1/connections", tags=["connections"])


def _service(request: Request) -> VendorService:
    database = request.app.state.database
    if database is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="storage_not_configured")
    transport = getattr(request.app.state, "vendor_transport", None) or urllib_transport()
    try:
        return VendorService(database, request.app.state.settings, transport)
    except TokenCryptoError:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="provider_not_configured") from None


def _refuse(exc: VendorFlowError) -> HTTPException:
    return HTTPException(exc.status, detail=exc.code)


@router.get("", summary="Connection status per vendor (no tokens)")
async def list_connections(request: Request, principal: CurrentPrincipal) -> dict[str, Any]:
    service = _service(request)
    return {"connections": await asyncio.to_thread(service.status, principal.user_id)}


@router.post("/{provider}/authorize", summary="Start connecting a vendor account")
async def authorize(provider: str, request: Request, principal: CurrentPrincipal) -> dict[str, Any]:
    service = _service(request)
    try:
        url = await asyncio.to_thread(service.start, principal.user_id, provider)
    except VendorFlowError as exc:
        raise _refuse(exc) from None
    return {"authorization_url": url}


@router.get("/{provider}/callback", summary="OAuth redirect target", include_in_schema=False)
async def callback(
    provider: str,
    request: Request,
    state: str = "",
    code: str = "",
    error: str = "",
) -> RedirectResponse:
    """Always ends at the app's deep link with a status. The app treats it only as a hint and
    asks GET /v1/connections for the verified state."""
    settings = request.app.state.settings
    if error or not state or not code:
        outcome = "declined" if error else "invalid"
    else:
        try:
            outcome = await asyncio.to_thread(_service(request).complete, provider, state, code)
        except VendorFlowError as exc:
            outcome = exc.code
        except (VendorError, HTTPException, TokenCryptoError) as exc:
            logger.warning("vendor callback failed (%s)", getattr(exc, "code", type(exc).__name__))
            outcome = "vendor_error"
    query = urllib.parse.urlencode({"provider": provider, "status": outcome})
    return RedirectResponse(f"{settings.app_return_url}?{query}", status_code=status.HTTP_302_FOUND)


@router.post("/{provider}/verify", summary="Check the vendor account again (after linking a profile)")
async def verify(provider: str, request: Request, principal: CurrentPrincipal) -> dict[str, Any]:
    service = _service(request)
    try:
        result = await asyncio.to_thread(service.verify, principal.user_id, provider)
    except VendorFlowError as exc:
        raise _refuse(exc) from None
    except VendorError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail=f"vendor_{exc.code}") from None
    return {"provider": provider, "status": result}


@router.delete("/{provider}", status_code=status.HTTP_204_NO_CONTENT, summary="Disconnect a vendor account")
async def disconnect(provider: str, request: Request, principal: CurrentPrincipal) -> Response:
    service = _service(request)
    try:
        await asyncio.to_thread(service.disconnect, principal.user_id, provider)
    except VendorFlowError as exc:
        raise _refuse(exc) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{provider}/pull", summary="Pull completed days from a connected vendor now")
async def pull(
    provider: str, request: Request, principal: CurrentPrincipal, timezone: str = ""
) -> dict[str, Any]:
    service = _service(request)
    try:
        result = await asyncio.to_thread(
            service.pull, principal.user_id, provider, user_zone(timezone or None)
        )
    except VendorFlowError as exc:
        raise _refuse(exc) from None
    except VendorError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail=f"vendor_{exc.code}") from None
    stored = result.stored
    if stored is not None and stored.outcome == "consent_required":
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="consent_required")
    return {"provider": provider, "days": result.days, "stored": stored.stored_count if stored else 0}
