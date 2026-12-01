"""What a person can agree to, per source (FR-1, NFR-13; migrations 0017, 0026).

The server decides which purpose text is current and which metrics a source can supply, so the
app cannot record agreement to a wording it never showed or to metrics a source cannot provide.
These values mirror ``src/sync/consent-text.ts`` (``CONSENT_PURPOSE_VERSION`` and each provider's
``metrics``); ``tests/test_account_contract.py`` fails if the two drift apart.
"""

from __future__ import annotations

from typing import Literal

#: Version of the purpose text the app shows before asking for agreement. A grant for any other
#: version is refused; when the wording changes, both sides change together and people are asked
#: again (an active grant for an older version is reported as ``outdated``).
CURRENT_PURPOSE_VERSION = "2026-11-30.2"

ConsentProvider = Literal["health_connect", "healthkit", "google_health", "garmin", "oura"]

_ALL = (
    "restingHeartRate",
    "heartRate",
    "hrvRmssd",
    "respiratoryRate",
    "skinTemperature",
    "sleepSession",
    "steps",
)

#: Metrics each source can supply. An empty set means the source cannot be agreed to yet
#: (Garmin and Oura need developer approval first).
PROVIDER_METRICS: dict[str, frozenset[str]] = {
    "health_connect": frozenset(_ALL),
    "healthkit": frozenset(_ALL),
    "google_health": frozenset(
        {"restingHeartRate", "hrvRmssd", "respiratoryRate", "skinTemperature", "sleepSession", "steps"}
    ),
    "garmin": frozenset(),
    "oura": frozenset(),
}

#: The Fitbit Web API was turned off; its old grants stay in history but cannot be renewed.
RETIRED_PROVIDERS = frozenset({"fitbit"})
