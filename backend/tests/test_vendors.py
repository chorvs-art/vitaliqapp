"""Vendor connections without network or database: token encryption, PKCE, the Google Health
adapter against fixtures shaped after the documented v4 schemas, and how vendor data aggregates.
Nothing here proves compatibility with the live Google Health API."""

from __future__ import annotations

import base64
import hashlib
import os
import urllib.parse
import uuid
from collections.abc import Mapping
from datetime import UTC, date, datetime
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from app.processing.daily import RawReading, aggregate_daily
from app.services.vendors import vendor_to_ingest
from app.vendors import google_health as gh
from app.vendors.base import VendorError, pkce_pair
from app.vendors.crypto import TokenCipher, TokenCryptoError

KEY = base64.b64encode(os.urandom(32)).decode()
USER = uuid.UUID(int=1)
MANILA = ZoneInfo("Asia/Manila")
ALL_SCOPES = f"{gh.SCOPE_ACTIVITY} {gh.SCOPE_METRICS} {gh.SCOPE_SLEEP}"

WATCH = {
    "recordingMethod": "PASSIVELY_MEASURED",
    "platform": "FITBIT",
    "device": {"manufacturer": "Google", "displayName": "Pixel Watch 3", "formFactor": "WATCH"},
}
PHONE = {
    "recordingMethod": "PASSIVELY_MEASURED",
    "platform": "HEALTH_CONNECT",
    "application": {"packageName": "com.example.phone"},
}
MANUAL = {"recordingMethod": "MANUAL", "platform": "FITBIT"}


def civil(y: int, m: int, d: int) -> dict[str, int]:
    return {"year": y, "month": m, "day": d}


class FakeGoogle:
    """Stands in for accounts.google.com, oauth2.googleapis.com and health.googleapis.com/v4."""

    def __init__(
        self,
        *,
        scope: str = ALL_SCOPES,
        linked: bool = True,
        signup: str = "https://fitbit.google.com/auth/signup",
    ) -> None:
        self.scope = scope
        self.linked = linked
        self.signup = signup
        self.calls: list[tuple[str, str, dict[str, str], bytes | None]] = []
        self.fail_with: int | None = None

    def __call__(
        self, method: str, url: str, headers: Mapping[str, str], body: bytes | None
    ) -> tuple[int, Any]:
        self.calls.append((method, url, dict(headers), body))
        if url == gh.TOKEN_URL:
            form = urllib.parse.parse_qs((body or b"").decode())
            if form.get("code") == ["bad"]:
                return 400, {"error": "invalid_grant"}
            return 200, {
                "access_token": "acc-1",
                "refresh_token": "ref-1",
                "expires_in": 3599,
                "scope": self.scope,
                "token_type": "Bearer",
            }
        if url == gh.REVOKE_URL:
            return 200, {}
        if self.fail_with:
            return self.fail_with, {"error": {"code": self.fail_with, "status": "X"}}
        parsed = urllib.parse.urlparse(url)
        path, query = parsed.path, urllib.parse.parse_qs(parsed.query)
        if path == "/v4/users/me/identity":
            if self.linked:
                return 200, {
                    "name": "users/me/identity",
                    "legacyUserId": "A1B2C3",
                    "healthUserId": "111111256096816351",
                }
            return 400, {
                "error": {
                    "code": 400,
                    "status": "FAILED_PRECONDITION",
                    "message": "The account is not linked to Google Health.",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                            "reason": "ACCOUNT_NOT_LINKED",
                            "domain": "health.googleapis.com",
                            "metadata": {"redirect_uri": self.signup},
                        }
                    ],
                }
            }
        data_type = path.split("/dataTypes/")[1].split("/")[0]
        pages = FIXTURES.get(data_type, [[]])
        page = int(query.get("pageToken", ["0"])[0])
        nxt = str(page + 1) if page + 1 < len(pages) else ""
        return 200, {"dataPoints": pages[page], "nextPageToken": nxt}


FIXTURES: dict[str, list[list[dict[str, Any]]]] = {
    "daily-resting-heart-rate": [
        [
            {
                "name": "users/me/dataTypes/daily-resting-heart-rate/dataPoints/r1",
                "dataSource": WATCH,
                "dailyRestingHeartRate": {
                    "date": civil(2026, 11, 18),
                    "beatsPerMinute": "61",
                    "dailyRestingHeartRateMetadata": {"calculationMethod": "WITH_SLEEP"},
                },
            },
            {
                "name": "users/me/dataTypes/daily-resting-heart-rate/dataPoints/r2",
                "dataSource": MANUAL,
                "dailyRestingHeartRate": {"date": civil(2026, 11, 18), "beatsPerMinute": "50"},
            },
        ]
    ],
    "heart-rate-variability": [
        [
            {
                "name": "users/me/dataTypes/heart-rate-variability/dataPoints/h1",
                "dataSource": WATCH,
                "heartRateVariability": {
                    "sampleTime": {"physicalTime": "2026-11-17T20:00:00Z", "utcOffset": "28800s"},
                    "rootMeanSquareOfSuccessiveDifferencesMilliseconds": 42.5,
                },
            },
        ]
    ],
    "daily-respiratory-rate": [
        [
            {
                "name": "users/me/dataTypes/daily-respiratory-rate/dataPoints/b1",
                "dataSource": WATCH,
                "dailyRespiratoryRate": {"date": civil(2026, 11, 18), "breathsPerMinute": 14.6},
            },
        ]
    ],
    "daily-sleep-temperature-derivations": [
        [
            {
                "name": "users/me/dataTypes/daily-sleep-temperature-derivations/dataPoints/t1",
                "dataSource": WATCH,
                "dailySleepTemperatureDerivations": {
                    "date": civil(2026, 11, 18),
                    "nightlyTemperatureCelsius": 33.1,
                    "baselineTemperatureCelsius": 33.5,
                },
            },
            {
                "name": "users/me/dataTypes/daily-sleep-temperature-derivations/dataPoints/t2",
                "dataSource": WATCH,
                "dailySleepTemperatureDerivations": {
                    "date": civil(2026, 11, 17),
                    "nightlyTemperatureCelsius": 33.0,
                },
            },
        ]
    ],
    "sleep": [
        [
            {
                "name": "users/me/dataTypes/sleep/dataPoints/s1",
                "dataSource": WATCH,
                "sleep": {
                    "interval": {
                        "startTime": "2026-11-17T15:00:00Z",
                        "startUtcOffset": "28800s",
                        "endTime": "2026-11-17T22:50:00Z",
                        "endUtcOffset": "28800s",
                    },
                    "type": "STAGES",
                    "metadata": {"mainSleep": True, "nap": False},
                    "summary": {"minutesAsleep": "431", "minutesAwake": "39"},
                },
            },
            {
                "name": "users/me/dataTypes/sleep/dataPoints/s2",
                "dataSource": WATCH,
                "sleep": {
                    "interval": {"startTime": "2026-11-18T05:00:00Z", "endTime": "2026-11-18T05:30:00Z"},
                    "type": "CLASSIC",
                    "metadata": {"mainSleep": False, "nap": True},
                },
            },
        ]
    ],
    "steps": [
        [
            {
                "name": "users/me/dataTypes/steps/dataPoints/p1",
                "dataSource": WATCH,
                "steps": {
                    "interval": {
                        "startTime": "2026-11-18T01:00:00Z",
                        "startUtcOffset": "28800s",
                        "endTime": "2026-11-18T01:01:00Z",
                        "endUtcOffset": "28800s",
                    },
                    "count": "120",
                },
            },
            {
                "name": "users/me/dataTypes/steps/dataPoints/p2",
                "dataSource": WATCH,
                "steps": {
                    "interval": {
                        "startTime": "2026-11-18T01:01:00Z",
                        "startUtcOffset": "28800s",
                        "endTime": "2026-11-18T01:02:00Z",
                        "endUtcOffset": "28800s",
                    },
                    "count": "80",
                },
            },
        ],
        [
            {
                "name": "users/me/dataTypes/steps/dataPoints/q1",
                "dataSource": PHONE,
                "steps": {
                    "interval": {
                        "startTime": "2026-11-18T01:00:00Z",
                        "startUtcOffset": "28800s",
                        "endTime": "2026-11-18T02:00:00Z",
                        "endUtcOffset": "28800s",
                    },
                    "count": "900",
                },
            },
        ],
    ],
}


def adapter(fake: FakeGoogle | None = None) -> gh.GoogleHealthAdapter:
    return gh.GoogleHealthAdapter("client-1", "secret-1", fake or FakeGoogle(), sleep=lambda _s: None)


# ------------------------------------------------------------------ crypto and PKCE


def test_tokens_round_trip_and_are_bound_to_their_row() -> None:
    c = TokenCipher(KEY)
    blob = c.encrypt("secret-access", user_id=USER, provider="google_health", field="access")
    assert b"secret-access" not in blob
    assert c.decrypt(blob, user_id=USER, provider="google_health", field="access") == "secret-access"
    for kwargs in (
        {"user_id": uuid.UUID(int=2), "provider": "google_health", "field": "access"},
        {"user_id": USER, "provider": "oura", "field": "access"},
        {"user_id": USER, "provider": "google_health", "field": "refresh"},
    ):
        with pytest.raises(TokenCryptoError):
            c.decrypt(blob, **kwargs)  # type: ignore[arg-type]
    with pytest.raises(TokenCryptoError):
        TokenCipher(base64.b64encode(b"short").decode())


def test_pkce_is_s256() -> None:
    verifier, challenge = pkce_pair()
    assert 43 <= len(verifier) <= 128
    assert (
        challenge
        == base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    )


# ------------------------------------------------------------------ OAuth


def test_authorize_url_requests_offline_access_and_only_read_scopes() -> None:
    url = adapter().authorize_url(
        state="st", code_challenge="ch", redirect_uri="https://api.example/cb", force_consent=False
    )
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    assert url.startswith("https://accounts.google.com/o/oauth2/v2/auth?")
    assert q["access_type"] == ["offline"] and q["include_granted_scopes"] == ["true"]
    assert (
        q["response_type"] == ["code"]
        and q["state"] == ["st"]
        and q["redirect_uri"] == ["https://api.example/cb"]
    )
    assert q["code_challenge_method"] == ["S256"]
    scopes = q["scope"][0].split()
    assert set(scopes) == {gh.SCOPE_ACTIVITY, gh.SCOPE_METRICS, gh.SCOPE_SLEEP}
    assert all(s.endswith(".readonly") for s in scopes)
    assert "prompt" not in q and "secret-1" not in url
    forced = adapter().authorize_url(state="s", code_challenge="c", redirect_uri="r", force_consent=True)
    assert urllib.parse.parse_qs(urllib.parse.urlparse(forced).query)["prompt"] == ["consent"]


def test_code_exchange_and_granted_scopes() -> None:
    fake = FakeGoogle(scope=gh.SCOPE_SLEEP)
    t = adapter(fake).exchange_code(code="c", code_verifier="v", redirect_uri="r")
    assert (t.access_token, t.refresh_token) == ("acc-1", "ref-1")
    form = urllib.parse.parse_qs((fake.calls[0][3] or b"").decode())
    assert form["grant_type"] == ["authorization_code"] and form["code_verifier"] == ["v"]
    assert form["client_secret"] == ["secret-1"]  # server-side only, in the POST body
    assert adapter().metrics_for(t.scopes) == ["sleepSession"]  # partial consent
    assert adapter().metrics_for(()) == []
    with pytest.raises(VendorError) as info:
        adapter().exchange_code(code="bad", code_verifier="v", redirect_uri="r")
    assert info.value.code == "token_invalid_grant"


# ------------------------------------------------------------------ identity


def test_identity_linked_and_not_linked() -> None:
    linked = adapter().identity(access_token="a")
    assert linked.linked and linked.user_id == "111111256096816351"
    nl = adapter(FakeGoogle(linked=False)).identity(access_token="a")
    assert not nl.linked and nl.signup_url == "https://fitbit.google.com/auth/signup"
    evil = adapter(FakeGoogle(linked=False, signup="https://evil.example/google.com/")).identity(
        access_token="a"
    )
    assert not evil.linked and evil.signup_url is None
    with pytest.raises(VendorError) as info:
        f = FakeGoogle()
        f.fail_with = 401
        adapter(f).identity(access_token="a")
    assert info.value.code == "unauthorized"


# ------------------------------------------------------------------ data


def fetch(fake: FakeGoogle | None = None, scopes: str = ALL_SCOPES) -> list[Any]:
    return adapter(fake).fetch(
        access_token="acc",
        start=date(2026, 11, 1),
        end=date(2026, 11, 18),
        tz=MANILA,
        granted_scopes=tuple(scopes.split()),
    )


def test_fetch_uses_stable_v4_list_with_civil_date_filters_and_pages() -> None:
    fake = FakeGoogle()
    fetch(fake)
    urls = [c[1] for c in fake.calls]
    assert all(u.startswith("https://health.googleapis.com/v4/users/me/dataTypes/") for u in urls)
    assert not any("v4beta" in u or "skin-temperature-sensors" in u or ":reconcile" in u for u in urls)
    steps = [urllib.parse.parse_qs(urllib.parse.urlparse(u).query) for u in urls if "/steps/" in u]
    assert steps[0]["filter"] == [
        'steps.interval.civil_start_time >= "2026-11-01" AND steps.interval.civil_start_time < "2026-11-19"'
    ]
    assert len(steps) == 2 and steps[1]["pageToken"] == ["1"]
    sleep_q = next(urllib.parse.parse_qs(urllib.parse.urlparse(u).query) for u in urls if "/sleep/" in u)
    assert sleep_q["pageSize"] == ["25"] and sleep_q["filter"][0].startswith(
        "sleep.interval.civil_end_time >="
    )


def test_normalisation_values_units_and_exclusions() -> None:
    got = fetch()
    by = {}
    for r in got:
        by.setdefault(r.metric, []).append(r)
    assert [r.value for r in by["restingHeartRate"]] == [61]  # manual entry dropped
    rhr = by["restingHeartRate"][0]
    assert rhr.daily_total and rhr.end == datetime(2026, 11, 18, 4, 0, tzinfo=UTC)  # local noon, Manila
    assert by["hrvRmssd"][0].value == 42.5 and by["hrvRmssd"][0].zone_offset_seconds == 28800
    assert by["respiratoryRate"][0].value == 14.6
    temps = sorted(by["skinTemperature"], key=lambda r: r.end)
    assert temps[0].value is None and "baseline_celsius" not in temps[0].detail  # no baseline: missing
    assert temps[1].value == pytest.approx(-0.4) and temps[1].detail["baseline_celsius"] == 33.5
    assert len(by["sleepSession"]) == 1  # nap excluded
    s = by["sleepSession"][0]
    assert s.value == 470 and s.detail == {"stages_present": True, "asleep_minutes": 431}
    assert sorted(r.value for r in by["steps"]) == [80, 120, 900]
    assert {r.origin for r in by["steps"]} == {
        "google_health:FITBIT",
        "google_health:HEALTH_CONNECT:com.example.phone",
    }


def test_only_granted_scopes_are_fetched() -> None:
    fake = FakeGoogle()
    got = fetch(fake, scopes=gh.SCOPE_ACTIVITY)
    assert {r.metric for r in got} == {"steps"}
    assert all("/steps/" in c[1] for c in fake.calls)


def test_rate_limit_is_retried_then_reported() -> None:
    fake = FakeGoogle()
    fake.fail_with = 429
    with pytest.raises(VendorError) as info:
        fetch(fake)
    assert info.value.code == "rate_limited"
    assert len(fake.calls) == gh.RETRIES  # retried with backoff before giving up


def test_sources_stay_separate_and_revisions_are_not_double_counted() -> None:
    steps = [r for r in fetch() if r.metric == "steps"]
    ingest = [vendor_to_ingest("google_health", r) for r in steps]
    assert all(r.provenance == "unknown" and r.source == "google_health" for r in ingest)
    assert len({r.stream_key for r in ingest}) == 2
    revised = vendor_to_ingest("google_health", steps[0].__class__(**{**steps[0].__dict__, "value": 150.0}))
    raw = [
        RawReading(
            r.stream_key,
            r.metric,
            r.value,
            r.start,
            r.end,
            r.zone_offset_seconds,
            r.provenance,
            "unassessed",
            r.detail,
        )
        for r in [*ingest, revised]
    ]
    rows, _ = aggregate_daily(raw, MANILA)
    totals = sorted((r.stream_key.split("|")[3], r.value) for r in rows)
    # Watch: 150 (revised p1, not 120 + 150) + 80; phone: 900, in its own stream.
    assert totals == [("google_health:FITBIT", 230), ("google_health:HEALTH_CONNECT:com.example.phone", 900)]
