"""What every vendor adapter provides, and the shared HTTP and PKCE helpers."""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Literal, Protocol
from zoneinfo import ZoneInfo

Provider = Literal["google_health", "garmin", "oura"]
PROVIDERS: tuple[Provider, ...] = ("google_health", "garmin", "oura")

#: Providers that existed but must never be connected again. Value: the reason given to clients.
RETIRED_PROVIDERS: dict[str, str] = {
    # The Fitbit Web API was turned off on 2 November 2026 (HTTP 410). Fitbit and Pixel Watch data
    # now comes through the Google Health API ('google_health').
    "fitbit": "provider_retired_use_google_health",
}


class VendorError(Exception):
    """A vendor call failed. ``code`` is short and safe to log; it never contains tokens."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class TokenSet:
    access_token: str
    refresh_token: str | None
    expires_at: datetime | None
    scopes: tuple[str, ...]
    external_user_id: str | None


@dataclass(frozen=True)
class Identity:
    """Result of the vendor's account check. ``linked`` False means signed in but no health
    profile behind the account (Google: ACCOUNT_NOT_LINKED)."""

    linked: bool
    user_id: str | None = None
    signup_url: str | None = None


@dataclass(frozen=True)
class VendorReading:
    """One vendor observation, before it becomes a stored reading. ``value`` None means missing."""

    metric: str
    start: datetime
    end: datetime
    zone_offset_seconds: int | None
    value: float | None
    origin: str
    device_manufacturer: str | None
    device_model: str | None
    recording_method: int | None
    #: The vendor's own id for the data point, so a revised value replaces rather than adds.
    external_id: str | None
    detail: dict[str, str | float | int | bool] = field(default_factory=dict)
    #: True for vendor-computed daily values (one per day, may be revised).
    daily_total: bool = False


#: (method, url, headers, body) -> (status, parsed JSON). Injected so tests never touch the network.
Transport = Callable[[str, str, Mapping[str, str], bytes | None], tuple[int, Any]]


def urllib_transport(timeout: float = 20.0) -> Transport:
    def call(method: str, url: str, headers: Mapping[str, str], body: bytes | None) -> tuple[int, Any]:
        request = urllib.request.Request(url, data=body, headers=dict(headers), method=method)  # noqa: S310
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - https only
                raw = response.read()
                status = response.status
        except urllib.error.HTTPError as exc:
            status, raw = exc.code, exc.read()
        except (urllib.error.URLError, TimeoutError):
            raise VendorError("unreachable") from None
        try:
            return status, json.loads(raw.decode() or "null")
        except ValueError:
            return status, None

    return call


def form(data: Mapping[str, str]) -> bytes:
    return urllib.parse.urlencode(data).encode()


def new_state() -> str:
    return secrets.token_urlsafe(32)


def pkce_pair() -> tuple[str, str]:
    """(verifier, S256 challenge), RFC 7636."""
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


class VendorAdapter(Protocol):
    provider: Provider
    scopes: tuple[str, ...]

    def authorize_url(
        self, *, state: str, code_challenge: str, redirect_uri: str, force_consent: bool
    ) -> str: ...

    def exchange_code(self, *, code: str, code_verifier: str, redirect_uri: str) -> TokenSet: ...

    def refresh(self, *, refresh_token: str) -> TokenSet: ...

    def revoke(self, *, token: str) -> None: ...

    def identity(self, *, access_token: str) -> Identity: ...

    def metrics_for(self, granted_scopes: tuple[str, ...]) -> list[str]: ...

    def fetch(
        self, *, access_token: str, start: date, end: date, tz: ZoneInfo, granted_scopes: tuple[str, ...]
    ) -> list[VendorReading]: ...
