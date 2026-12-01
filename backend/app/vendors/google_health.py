"""Google Health API (v4, stable) adapter: Fitbit and Pixel Watch data after the Fitbit Web API
was turned off (2 November 2026).

Sources: developers.google.com/health (about, setup, migration, scopes, data-types, filters,
reference/rest/v4). Read against those pages, but **never exercised against Google here**: tests
use fixtures shaped after the documented schemas. Verify with a test user before real use.

OAuth: Google OAuth 2.0 authorisation code for a server ("Web Server") client, opened in the
system browser. access_type=offline for a refresh token; include_granted_scopes=true; state
checked on the callback (server-side, single use); prompt=consent only when a new refresh token is
needed. PKCE (S256) is sent as well; Google's web-server guide does not mention it, so confirm it
is accepted when testing with a real client.

Granted scopes come back in the token response ``scope`` field. A person may grant only some of
the requested scopes; each VITALIQ metric needs exactly one scope and is pulled only if granted.

Identity: GET /v4/users/me/identity must succeed before a connection counts as linked. HTTP 400
FAILED_PRECONDITION with ErrorInfo reason ACCOUNT_NOT_LINKED means the Google Account has no
Google Health profile; ErrorInfo metadata.redirect_uri is where to link one.

Data: stable v4 only (never v4beta). ``list`` with an AIP-160 ``filter`` on civil dates, following
``nextPageToken``. ``list`` (not ``reconcile``) is used on purpose: reconcile merges overlapping
sources into one stream, while VITALIQ keeps every source separate; each data point's
``dataSource`` (platform, application, device) becomes part of its stream identity.

Metric mapping (VITALIQ metric <- data type . field, scope):

* restingHeartRate <- daily-resting-heart-rate . dailyRestingHeartRate.beatsPerMinute
  (Daily, int64 as string; health_metrics_and_measurements.readonly)
* hrvRmssd <- heart-rate-variability . heartRateVariability.rootMeanSquareOfSuccessiveDifferences-
  Milliseconds (Sample; health_metrics). The daily-heart-rate-variability field
  averageHeartRateVariabilityMilliseconds is not stated to be RMSSD, so it is not used.
* respiratoryRate <- daily-respiratory-rate . dailyRespiratoryRate.breathsPerMinute (Daily; health_metrics)
* skinTemperature <- daily-sleep-temperature-derivations . nightlyTemperatureCelsius minus
  baselineTemperatureCelsius (Daily; health_metrics). Stored as a delta with the baseline kept;
  a night without a baseline is missing, never estimated. Raw skin-temperature-sensors is
  v4beta-only and not used.
* sleepSession <- sleep . interval (start/end), summary.minutesAsleep, type STAGES/CLASSIC,
  metadata.mainSleep (Session; sleep.readonly). Naps are not counted.
* steps <- steps . steps.count per interval (Interval, int64 as string; activity_and_fitness.readonly)

Not mapped: heart-rate (VITALIQ does not score heart-rate series), active-minutes and
active-zone-minutes (no VITALIQ metric), sleep consistency (no data type).
"""

from __future__ import annotations

import random
import re
import time as _time
import urllib.parse
from collections.abc import Callable, Iterator
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.vendors.base import Identity, Provider, TokenSet, Transport, VendorError, VendorReading, form

AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - endpoint, not a secret
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
API = "https://health.googleapis.com/v4"

_P = "https://www.googleapis.com/auth/googlehealth."
SCOPE_ACTIVITY = _P + "activity_and_fitness.readonly"
SCOPE_METRICS = _P + "health_metrics_and_measurements.readonly"
SCOPE_SLEEP = _P + "sleep.readonly"

#: VITALIQ metric -> (data type, filter field, scope). Only stable-v4 types.
METRIC_SOURCES: dict[str, tuple[str, str, str]] = {
    "restingHeartRate": ("daily-resting-heart-rate", "daily_resting_heart_rate.date", SCOPE_METRICS),
    "hrvRmssd": ("heart-rate-variability", "heart_rate_variability.sample_time.civil_time", SCOPE_METRICS),
    "respiratoryRate": ("daily-respiratory-rate", "daily_respiratory_rate.date", SCOPE_METRICS),
    "skinTemperature": (
        "daily-sleep-temperature-derivations",
        "daily_sleep_temperature_derivations.date",
        SCOPE_METRICS,
    ),
    "sleepSession": ("sleep", "sleep.interval.civil_end_time", SCOPE_SLEEP),
    "steps": ("steps", "steps.interval.civil_start_time", SCOPE_ACTIVITY),
}

PAGE_SIZE = {"sleep": 25}
DEFAULT_PAGE_SIZE = 10000
MAX_PAGES = 200
RETRIES = 3
_RECORDING = {"ACTIVELY_MEASURED": 1, "PASSIVELY_MEASURED": 2, "MANUAL": 3}
_SIGNUP = re.compile(r"^https://([a-z0-9-]+\.)*google\.com/")


def _obj(v: Any) -> dict[str, Any]:
    """The value if it is a JSON object, else an empty one."""
    return v if isinstance(v, dict) else {}


def _num(v: Any) -> float | None:
    if isinstance(v, bool):
        return None
    if isinstance(v, int | float):
        return float(v)
    if isinstance(v, str):
        try:
            return float(v)
        except ValueError:
            return None
    return None


def _offset(v: Any) -> int | None:
    """Duration string like "3600s" -> seconds."""
    if isinstance(v, str) and v.endswith("s"):
        try:
            return int(float(v[:-1]))
        except ValueError:
            return None
    return None


def _instant(v: Any) -> datetime | None:
    if not isinstance(v, str):
        return None
    try:
        t = datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else None


def _civil_date(v: Any) -> date | None:
    if isinstance(v, dict):
        try:
            return date(int(v["year"]), int(v["month"]), int(v["day"]))
        except (KeyError, TypeError, ValueError):
            return None
    return None


class GoogleHealthAdapter:
    provider: Provider = "google_health"
    scopes: tuple[str, ...] = (SCOPE_ACTIVITY, SCOPE_METRICS, SCOPE_SLEEP)

    def __init__(
        self,
        client_id: str,
        client_secret: str,
        transport: Transport,
        sleep: Callable[[float], None] = _time.sleep,
    ) -> None:
        self._id = client_id
        self._secret = client_secret
        self._http = transport
        self._sleep = sleep

    # ------------------------------------------------------------------ OAuth

    def authorize_url(
        self, *, state: str, code_challenge: str, redirect_uri: str, force_consent: bool
    ) -> str:
        query = {
            "client_id": self._id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": " ".join(self.scopes),
            "access_type": "offline",
            "include_granted_scopes": "true",
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        if force_consent:
            query["prompt"] = "consent"
        return f"{AUTHORIZE_URL}?{urllib.parse.urlencode(query, quote_via=urllib.parse.quote)}"

    def _token_call(self, data: dict[str, str]) -> TokenSet:
        status, body = self._http(
            "POST",
            TOKEN_URL,
            {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
            form({**data, "client_id": self._id, "client_secret": self._secret}),
        )
        if status != 200 or not isinstance(body, dict) or not isinstance(body.get("access_token"), str):
            reason = (
                body.get("error") if isinstance(body, dict) and isinstance(body.get("error"), str) else None
            )
            raise VendorError(
                f"token_{reason}" if reason in ("invalid_grant", "invalid_client") else f"token_http_{status}"
            )
        expires_in = _num(body.get("expires_in"))
        return TokenSet(
            access_token=body["access_token"],
            refresh_token=body.get("refresh_token") if isinstance(body.get("refresh_token"), str) else None,
            expires_at=datetime.now(UTC) + timedelta(seconds=expires_in) if expires_in else None,
            scopes=tuple(sorted(set(str(body.get("scope", "")).split()))),
            external_user_id=None,
        )

    def exchange_code(self, *, code: str, code_verifier: str, redirect_uri: str) -> TokenSet:
        return self._token_call(
            {
                "grant_type": "authorization_code",
                "code": code,
                "code_verifier": code_verifier,
                "redirect_uri": redirect_uri,
            }
        )

    def refresh(self, *, refresh_token: str) -> TokenSet:
        return self._token_call({"grant_type": "refresh_token", "refresh_token": refresh_token})

    def revoke(self, *, token: str) -> None:
        self._http(
            "POST", REVOKE_URL, {"Content-Type": "application/x-www-form-urlencoded"}, form({"token": token})
        )

    def metrics_for(self, granted_scopes: tuple[str, ...]) -> list[str]:
        return [m for m, (_, _, scope) in METRIC_SOURCES.items() if scope in granted_scopes]

    # ------------------------------------------------------------------ API calls

    def _get(self, access_token: str, url: str) -> tuple[int, Any]:
        """GET with retries for 429/503/504 (exponential backoff with jitter, as documented)."""
        headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/json"}
        for attempt in range(RETRIES):
            status, body = self._http("GET", url, headers, None)
            if status not in (429, 503, 504) or attempt == RETRIES - 1:
                return status, body
            self._sleep((2**attempt) + random.random())  # noqa: S311 - jitter, not security
        return status, body

    @staticmethod
    def _error_info(body: Any) -> tuple[str | None, dict[str, Any]]:
        details = _obj(_obj(body).get("error")).get("details")
        for d in details if isinstance(details, list) else []:
            if isinstance(d, dict) and str(d.get("@type", "")).endswith("google.rpc.ErrorInfo"):
                reason = d.get("reason")
                return (reason if isinstance(reason, str) else None), _obj(d.get("metadata"))
        return None, {}

    def _raise(self, status: int, body: Any) -> None:
        reason, _ = self._error_info(body)
        if status == 400 and reason == "ACCOUNT_NOT_LINKED":
            raise VendorError("account_not_linked")
        if status == 401:
            raise VendorError("unauthorized")
        if status == 403:
            raise VendorError("missing_scope" if reason == "MISSING_OAUTH_SCOPE" else "forbidden")
        if status == 429:
            raise VendorError("rate_limited")
        raise VendorError(f"http_{status}")

    def identity(self, *, access_token: str) -> Identity:
        status, body = self._get(access_token, f"{API}/users/me/identity")
        if status == 200 and isinstance(body, dict):
            uid = body.get("healthUserId")
            return Identity(linked=True, user_id=uid if isinstance(uid, str) else None)
        reason, meta = self._error_info(body)
        if status == 400 and reason == "ACCOUNT_NOT_LINKED":
            url = meta.get("redirect_uri")
            return Identity(
                linked=False, signup_url=url if isinstance(url, str) and _SIGNUP.match(url) else None
            )
        self._raise(status, body)
        raise AssertionError("unreachable")  # pragma: no cover

    def _points(
        self, access_token: str, data_type: str, field: str, start: date, end: date
    ) -> Iterator[dict[str, Any]]:
        flt = f'{field} >= "{start.isoformat()}" AND {field} < "{(end + timedelta(days=1)).isoformat()}"'
        token = ""
        for _ in range(MAX_PAGES):
            query = {"filter": flt, "pageSize": str(PAGE_SIZE.get(data_type, DEFAULT_PAGE_SIZE))}
            if token:
                query["pageToken"] = token
            url = f"{API}/users/me/dataTypes/{data_type}/dataPoints?{urllib.parse.urlencode(query)}"
            status, body = self._get(access_token, url)
            if status != 200 or not isinstance(body, dict):
                self._raise(status, body)
            for p in body.get("dataPoints", []) or []:
                if isinstance(p, dict):
                    yield p
            token = body.get("nextPageToken") or ""
            if not token:
                return
        raise VendorError("too_many_pages")

    # ------------------------------------------------------------------ normalisation

    @staticmethod
    def _source(p: dict[str, Any]) -> tuple[str, str | None, str | None, int | None] | None:
        """(origin, manufacturer, model, recording method); None for manual entries, which are
        never used in automatic baselines (same rule as Health Connect)."""
        ds = _obj(p.get("dataSource"))
        method = str(ds.get("recordingMethod") or "")
        if method == "MANUAL":
            return None
        app = _obj(ds.get("application"))
        dev = _obj(ds.get("device"))
        platform = str(ds.get("platform") or "PLATFORM_UNSPECIFIED")
        package = app.get("packageName") if isinstance(app.get("packageName"), str) else None
        origin = f"google_health:{platform}" + (f":{package}" if package else "")
        manufacturer = dev.get("manufacturer") if isinstance(dev.get("manufacturer"), str) else None
        model = dev.get("displayName") if isinstance(dev.get("displayName"), str) else None
        return origin, manufacturer, model, _RECORDING.get(method)

    @staticmethod
    def _noon(day: date, tz: ZoneInfo) -> tuple[datetime, int | None]:
        at = datetime.combine(day, time(12, 0), tzinfo=tz)
        off = at.utcoffset()
        return at, int(off.total_seconds()) if off is not None else None

    def _normalise(self, metric: str, p: dict[str, Any], tz: ZoneInfo) -> VendorReading | None:
        src = self._source(p)
        if src is None:
            return None
        origin, manufacturer, model, method = src
        name = p.get("name") if isinstance(p.get("name"), str) else None

        def make(
            start: datetime,
            end: datetime,
            off: int | None,
            value: float | None,
            detail: dict[str, str | float | int | bool] | None = None,
            daily_total: bool = False,
        ) -> VendorReading:
            return VendorReading(
                metric,
                start,
                end,
                off,
                value,
                origin,
                manufacturer,
                model,
                method,
                name,
                detail or {},
                daily_total,
            )

        if metric in ("restingHeartRate", "respiratoryRate", "skinTemperature"):
            key = {
                "restingHeartRate": "dailyRestingHeartRate",
                "respiratoryRate": "dailyRespiratoryRate",
                "skinTemperature": "dailySleepTemperatureDerivations",
            }[metric]
            body = p.get(key) if isinstance(p.get(key), dict) else None
            day = _civil_date(body.get("date")) if body else None
            if body is None or day is None:
                return None
            detail: dict[str, str | float | int | bool] = {}
            if metric == "restingHeartRate":
                value = _num(body.get("beatsPerMinute"))
            elif metric == "respiratoryRate":
                value = _num(body.get("breathsPerMinute"))
            else:
                nightly, baseline = (
                    _num(body.get("nightlyTemperatureCelsius")),
                    _num(body.get("baselineTemperatureCelsius")),
                )
                value = nightly - baseline if nightly is not None and baseline is not None else None
                detail = {"representation": "delta"}
                if baseline is not None:
                    detail["baseline_celsius"] = baseline
            at, off = self._noon(day, tz)
            return make(at, at, off, value, detail, daily_total=True)
        if metric == "hrvRmssd":
            body = p.get("heartRateVariability") if isinstance(p.get("heartRateVariability"), dict) else None
            st = body.get("sampleTime") if body and isinstance(body.get("sampleTime"), dict) else None
            sampled = _instant(st.get("physicalTime")) if st else None
            if body is None or st is None or sampled is None:
                return None
            value = _num(body.get("rootMeanSquareOfSuccessiveDifferencesMilliseconds"))
            return make(sampled, sampled, _offset(st.get("utcOffset")), value, {"method": "RMSSD"})
        if metric == "sleepSession":
            body = p.get("sleep") if isinstance(p.get("sleep"), dict) else None
            if body is None:
                return None
            meta = _obj(body.get("metadata"))
            if meta.get("nap") is True or meta.get("mainSleep") is False:
                return None
            iv = _obj(body.get("interval"))
            s, e = _instant(iv.get("startTime")), _instant(iv.get("endTime"))
            if s is None or e is None or e < s:
                return None
            summary = _obj(body.get("summary"))
            asleep = _num(summary.get("minutesAsleep"))
            sd: dict[str, str | float | int | bool] = {"stages_present": body.get("type") == "STAGES"}
            if asleep is not None and asleep >= 0:
                sd["asleep_minutes"] = asleep
            return make(s, e, _offset(iv.get("endUtcOffset")), (e - s).total_seconds() / 60, sd)
        if metric == "steps":
            body = p.get("steps") if isinstance(p.get("steps"), dict) else None
            if body is None:
                return None
            step_iv = _obj(body.get("interval"))
            s, e = _instant(step_iv.get("startTime")), _instant(step_iv.get("endTime"))
            if s is None or e is None or e < s:
                return None
            return make(s, e, _offset(step_iv.get("startUtcOffset")), _num(body.get("count")))
        return None

    def fetch(
        self, *, access_token: str, start: date, end: date, tz: ZoneInfo, granted_scopes: tuple[str, ...]
    ) -> list[VendorReading]:
        out: list[VendorReading] = []
        for metric in self.metrics_for(granted_scopes):
            data_type, field, _ = METRIC_SOURCES[metric]
            for p in self._points(access_token, data_type, field, start, end):
                r = self._normalise(metric, p, tz)
                if r is not None:
                    out.append(r)
        return out
