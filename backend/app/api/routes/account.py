"""Account routes for the caller only (the account always comes from the verified token): export
(FR-19), server results (findings, notifications, history; 0024, 0025), and consent, account
deletion and push tokens (0026)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.api.dependencies import CurrentPrincipal
from app.domain.consent import CURRENT_PURPOSE_VERSION, PROVIDER_METRICS, RETIRED_PROVIDERS
from app.domain.readings import MetricKey
from app.repositories.account import AccountRepository
from app.repositories.export import ExportRepository
from app.repositories.results import ResultsRepository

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


# ------------------------------------------------------------------ server results (0024)


def _results(request: Request) -> ResultsRepository:
    database = request.app.state.database
    if database is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="storage_not_configured")
    return ResultsRepository(database)


_RESULT_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"description": "Missing or invalid access token."},
    503: {"description": "Storage is not configured or not reachable."},
}


@router.get(
    "/findings",
    summary="My findings",
    description="Findings the nightly deterministic engine stored for the authenticated user, newest "
    "first, active before ended, each with its safety-gated explanation and the rules it was judged "
    "with. `alert` is true only for a multi-metric pattern; a single-metric finding is a note. No AI "
    "is involved. Also returns the last successful run.",
    responses=_RESULT_RESPONSES,
)
async def my_findings(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    data = await _results(request).findings(principal.user_id)
    return JSONResponse(data, headers={"Cache-Control": "no-store"})


@router.get(
    "/notifications",
    summary="My notifications",
    description="Notifications stored for the authenticated user, newest first. Delivery details "
    "(push tickets, error codes) are not included.",
    responses=_RESULT_RESPONSES,
)
async def my_notifications(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    data = await _results(request).notifications(principal.user_id)
    return JSONResponse({"notifications": data}, headers={"Cache-Control": "no-store"})


@router.post(
    "/notifications/{notification_id}/read",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Mark one of my notifications read",
    responses={**_RESULT_RESPONSES, 404: {"description": "No such notification for this account."}},
)
async def mark_notification_read(
    request: Request, principal: CurrentPrincipal, notification_id: UUID
) -> Response:
    if not await _results(request).mark_read(principal.user_id, notification_id):
        # Someone else's id and an unknown id look the same (NFR-8).
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="notification_not_found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


#: The chart ranges the app offers (7, 30 and 90 days).
HISTORY_RANGES = (7, 30, 90)


@router.get(
    "/history",
    summary="My daily history (charts)",
    description="Per-stream daily values stored by the nightly worker for the authenticated user, for "
    "the `days` local days ending on `end` (the phone's local date). Rows are oldest first; a day "
    "without a value has no row and is shown as a gap, never filled. Streams are never merged. The "
    "account is taken from the access token only.",
    responses={
        **_RESULT_RESPONSES,
        422: {"description": "Unsupported range, metric or end date."},
    },
)
async def my_history(
    request: Request,
    principal: CurrentPrincipal,
    days: Annotated[int, Query(description="7, 30 or 90")] = 30,
    end: Annotated[date | None, Query(description="Last local day of the window (YYYY-MM-DD)")] = None,
    metric: Annotated[MetricKey | None, Query(description="Only this metric")] = None,
) -> JSONResponse:
    if days not in HISTORY_RANGES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="unsupported_range")
    today = datetime.now(UTC).date()
    last = end or today
    # A phone's local date is at most one day either side of UTC (UTC-12 .. UTC+14).
    if abs((last - today).days) > 1:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="end_out_of_range")
    first = last - timedelta(days=days - 1)
    data = await _results(request).history(principal.user_id, first, last, metric)
    return JSONResponse({"days": days, **data}, headers={"Cache-Control": "no-store"})


# ------------------------------------------------------------------ consent, deletion, devices (0026)

#: Expo push token: ExponentPushToken[...] or ExpoPushToken[...]. Same rule as register_push_token().
PUSH_TOKEN_PATTERN = r"^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$"  # noqa: S105 - a format, not a secret


class ConsentGrant(BaseModel):
    model_config = ConfigDict(extra="forbid")
    metrics: list[MetricKey] = Field(min_length=1, max_length=7)
    #: The purpose-text version the app showed. Must be the server's current version.
    purpose_version: str = Field(min_length=1, max_length=64)


class PushTokenIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(pattern=PUSH_TOKEN_PATTERN, max_length=230)
    platform: Literal["ios", "android"]


class PushTokenOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(pattern=PUSH_TOKEN_PATTERN, max_length=230)


def _account(request: Request) -> AccountRepository:
    database = request.app.state.database
    if database is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="storage_not_configured")
    return AccountRepository(database)


_NO_STORE = {"Cache-Control": "no-store"}


@router.get("/consents", summary="My consent per source", responses=_RESULT_RESPONSES)
async def my_consents(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    repo = _account(request)
    return JSONResponse(await repo.call(repo.consents_sync, principal.user_id), headers=_NO_STORE)


@router.put(
    "/consents/{provider}",
    summary="Agree to a source's purpose",
    description="Records agreement for one source, to the server's current purpose text, for metrics "
    "the source can supply. Refused while an account deletion is pending. Audited.",
    responses={
        **_RESULT_RESPONSES,
        409: {"description": "deletion_pending"},
        410: {"description": "provider_retired"},
        422: {"description": "Unsupported source, metrics or outdated purpose text."},
    },
)
async def grant_consent(
    request: Request, principal: CurrentPrincipal, provider: str, body: ConsentGrant
) -> JSONResponse:
    if provider in RETIRED_PROVIDERS:
        raise HTTPException(status.HTTP_410_GONE, detail="provider_retired")
    allowed = PROVIDER_METRICS.get(provider)
    if allowed is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="unknown_provider")
    if not allowed:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="provider_not_available")
    if body.purpose_version != CURRENT_PURPOSE_VERSION:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="purpose_version_not_current")
    metrics = sorted(set(body.metrics))
    if not set(metrics) <= allowed:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="metric_not_supplied_by_provider")
    repo = _account(request)
    granted_at = await repo.call(repo.grant_sync, principal.user_id, provider, metrics)
    return JSONResponse(
        {
            "provider": provider,
            "active": True,
            "metrics": metrics,
            "purpose_version": CURRENT_PURPOSE_VERSION,
            "granted_at": granted_at,
        },
        headers=_NO_STORE,
    )


@router.delete(
    "/consents/{provider}",
    summary="Withdraw a source's consent",
    description="Ends the active grant. The very next upload from that source is refused (403 "
    "consent_required) and nightly processing stops when no grant is left. Stored data is not "
    "deleted (use export and account deletion). Audited. Idempotent.",
    responses=_RESULT_RESPONSES,
)
async def withdraw_consent(request: Request, principal: CurrentPrincipal, provider: str) -> JSONResponse:
    repo = _account(request)
    withdrawn = await repo.call(repo.withdraw_sync, principal.user_id, provider)
    return JSONResponse({"provider": provider, "withdrawn": withdrawn}, headers=_NO_STORE)


@router.get("/deletion", summary="My account-deletion status", responses=_RESULT_RESPONSES)
async def deletion_status(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    repo = _account(request)
    return JSONResponse(await repo.call(repo.deletion_status_sync, principal.user_id), headers=_NO_STORE)


@router.post(
    "/deletion",
    status_code=status.HTTP_202_ACCEPTED,
    summary="Request account deletion",
    description="Schedules erasure after a 30-day grace period. Sharing stops and every consent is "
    "withdrawn at once, so nothing is uploaded or processed meanwhile; export stays available. Asking "
    "again while pending keeps the original date. Audited.",
    responses=_RESULT_RESPONSES,
)
async def request_deletion(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    repo = _account(request)
    purge_after = await repo.call(repo.request_deletion_sync, principal.user_id)
    return JSONResponse({"status": "pending", "purge_after": purge_after}, status_code=202, headers=_NO_STORE)


@router.delete(
    "/deletion",
    summary="Cancel account deletion",
    description="Cancels a pending deletion within the grace period. Consent is not restored; the "
    "person agrees again. Audited when something was cancelled.",
    responses=_RESULT_RESPONSES,
)
async def cancel_deletion(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    repo = _account(request)
    cancelled = await repo.call(repo.cancel_deletion_sync, principal.user_id)
    return JSONResponse({"cancelled": cancelled}, headers=_NO_STORE)


@router.get(
    "/devices", summary="My devices registered for notifications (no tokens)", responses=_RESULT_RESPONSES
)
async def my_devices(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    repo = _account(request)
    return JSONResponse({"devices": await repo.call(repo.devices_sync, principal.user_id)}, headers=_NO_STORE)


@router.post(
    "/push-tokens",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Register this device for notifications",
    description="Registers the device's Expo push token for the authenticated account. A token is a "
    "device: if it was registered to another account (the phone changed hands), it moves to this one. "
    "The token is never returned or logged.",
    responses={**_RESULT_RESPONSES, 422: {"description": "Invalid token or platform."}},
)
async def register_push_token(request: Request, principal: CurrentPrincipal, body: PushTokenIn) -> Response:
    repo = _account(request)
    await repo.call(repo.register_token_sync, principal.user_id, body.token, body.platform)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/push-tokens/remove",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Stop notifications on this device",
    description="Removes the token if it belongs to the authenticated account; another account's "
    "token is never touched (the answer is the same either way). Sent in the body, never the URL.",
    responses={**_RESULT_RESPONSES, 422: {"description": "Invalid token."}},
)
async def remove_push_token(request: Request, principal: CurrentPrincipal, body: PushTokenOut) -> Response:
    repo = _account(request)
    await repo.call(repo.remove_token_sync, principal.user_id, body.token)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
