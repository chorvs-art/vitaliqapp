"""The watch-to-phone link: the only surface the VITALIQ app is allowed to reach.

It is deliberately narrow. The phone can discover the device, pair with the code shown on the
watch, pull readings, and confirm what it holds. It cannot change a scenario, hold a value, or
see the operator's log, because a real watch offers a phone none of those things. Keeping the
split honest is what makes the demonstration worth watching: every number on the phone got
there by being measured by the watch and collected over the network.

Transport note: this runs over plain HTTP on a local network, which is right for a rig that has
to work on hackathon Wi-Fi with no certificate, and wrong for anything carrying a real person's
readings. Nothing here ever holds real readings - see ``physiology.py``.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, Header, HTTPException, Request, status

from .device import WatchDevice

router = APIRouter(prefix="/link/v1", tags=["link"])


def _device(request: Request) -> WatchDevice:
    return request.app.state.watch


def _bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    return token.strip() if scheme.lower() == "bearer" and token.strip() else None


def _authorised(request: Request, authorization: str | None):
    watch = _device(request)
    phone = watch.phone_for(_bearer(authorization))
    if phone is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "pair_required")
    return watch, phone


@router.get("/hello")
def hello(request: Request) -> dict[str, Any]:
    """Unauthenticated discovery, as a watch advertising itself would be.

    It reveals the model and firmware and nothing measured. A phone uses it to show "found a
    VITALIQ Band" before anyone has typed a pairing code.
    """
    watch = _device(request)
    status_payload = watch.status_payload()
    return {
        "protocol": "vitaliq-link/1",
        "name": status_payload["name"],
        "model": status_payload["model"],
        "manufacturer": status_payload["manufacturer"],
        "firmware": status_payload["firmware"],
        "pairingOpen": True,
        "revision": status_payload["revision"],
    }


@router.post("/pair", status_code=status.HTTP_201_CREATED)
def pair(request: Request, body: Annotated[dict[str, Any], Body()]) -> dict[str, Any]:
    """Exchange the six-digit code on the watch for a bearer token."""
    watch = _device(request)
    code = str(body.get("code", "")).strip()
    label = str(body.get("label", "Phone"))
    if not code.isdigit() or len(code) != 6:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "code_format")
    try:
        token = watch.pair(code, label)
    except PermissionError as exc:
        reason = str(exc)
        if reason == "pairing_locked":
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, reason) from exc
        raise HTTPException(status.HTTP_403_FORBIDDEN, reason) from exc
    return {"token": token, "device": watch.status_payload()}


@router.get("/status")
def device_status(
    request: Request,
    authorization: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    watch, phone = _authorised(request, authorization)
    watch.note_poll(phone, None)
    return watch.status_payload()


@router.get("/sync")
def sync(
    request: Request,
    since: int = 0,
    authorization: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    """Readings the watch holds, or a bare "nothing new" when the phone is already current.

    ``since`` is the revision the phone last stored. Returning no readings when it matches is
    what lets the phone poll every couple of seconds without re-parsing 175 readings each time.
    """
    watch, phone = _authorised(request, authorization)
    payload = watch.readings_payload()
    current = payload["revision"]
    watch.note_poll(phone, since if since >= current else None)
    if since == current:
        return {"revision": current, "changed": False, "device": watch.status_payload()}
    watch.note_phone_event(phone, f"collected revision {current}")
    return {
        "revision": current,
        "changed": True,
        "device": watch.status_payload(),
        "readings": payload["readings"],
        "dailySteps": payload["dailySteps"],
        "windowDays": payload["windowDays"],
        "zoneOffsetSeconds": payload["zoneOffsetSeconds"],
    }


@router.post("/ack")
def ack(
    request: Request,
    body: Annotated[dict[str, Any], Body()],
    authorization: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    """The phone confirms which revision it has stored, which clears the watch's sync light."""
    watch, phone = _authorised(request, authorization)
    try:
        revision = int(body.get("revision", 0))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "revision_format") from exc
    watch.note_poll(phone, revision)
    watch.note_phone_event(phone, f"holds revision {revision}")
    return {"ok": True, "revision": watch.status_payload()["revision"]}
