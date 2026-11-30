"""Reading vocabulary shared with the mobile app.

The mobile repository is the source of truth for everything in this module:

* metric keys and units  - ``src/health/health-data.types.ts`` (``HealthMetricKey``, ``HEALTH_METRIC_INFO``)
* provenance rules        - ``src/health/normalize.ts`` (``provenanceFor``, ``isSyntheticOrigin``)
* stream identity         - ``src/health/intelligence/daily.ts`` (stream key, ``deviceKey``)

Values are copied, not reinterpreted. If the mobile definitions change, this module must change
with them; nothing here is a new physiological rule.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Literal

MetricKey = Literal[
    "restingHeartRate",
    "heartRate",
    "hrvRmssd",
    "respiratoryRate",
    "skinTemperature",
    "sleepSession",
    "steps",
]

#: Canonical unit per metric, exactly as HEALTH_METRIC_INFO spells it. A reading in any other unit
#: or representation is rejected rather than converted.
METRIC_UNITS: dict[str, str] = {
    "restingHeartRate": "bpm",
    "heartRate": "bpm",
    "hrvRmssd": "ms RMSSD",
    "respiratoryRate": "breaths/min",
    "skinTemperature": "°C change from device baseline",
    "sleepSession": "min",
    "steps": "steps",
}

#: Provenance values the mobile app can produce (``Provenance`` in health-data.types.ts).
ProvenanceValue = Literal["wearable", "unknown", "manual", "synthetic"]

#: Provenance values automatic ingestion accepts. ``unknown`` is accepted and stored as unknown.
INGESTIBLE_PROVENANCE: frozenset[str] = frozenset({"wearable", "unknown"})

#: Original provider of the readings. The mobile app reads Health Connect only.
SourceValue = Literal["health_connect"]

#: Health Connect Device.type values that count as a wearable sensor (normalize.ts).
WEARABLE_DEVICE_TYPES: frozenset[int] = frozenset({1, 4, 6, 7})

#: Health Connect Metadata.recordingMethod values.
RECORDING_METHOD_ACTIVE = 1
RECORDING_METHOD_AUTOMATIC = 2
RECORDING_METHOD_MANUAL = 3

#: Origins whose records are test data (normalize.ts SYNTHETIC_ORIGINS + the /toolbox/i fallback).
SYNTHETIC_ORIGINS: frozenset[str] = frozenset({"androidx.health.connect.client.devtool"})
_TOOLBOX = re.compile("toolbox", re.IGNORECASE)

#: Origin prefix reserved for this backend's own test fixtures. Outside the ``test`` environment a
#: reading with this origin is rejected as synthetic, so a fixture can never enter real ingestion.
TEST_FIXTURE_ORIGIN_PREFIX = "test-fixture.vitaliq."

SkinTemperatureLocation = Literal["Unknown", "Finger", "Toe", "Wrist"]


def is_synthetic_origin(origin: str | None) -> bool:
    if not origin:
        return False
    return origin in SYNTHETIC_ORIGINS or bool(_TOOLBOX.search(origin))


def is_test_fixture_origin(origin: str | None) -> bool:
    return bool(origin) and origin is not None and origin.startswith(TEST_FIXTURE_ORIGIN_PREFIX)


def supports_wearable_claim(device_type: int | None, recording_method: int | None) -> bool:
    """True when the metadata meets normalize.ts's bar for ``wearable``: a wearable device type
    that recorded the reading actively or automatically."""
    return (
        device_type is not None
        and device_type in WEARABLE_DEVICE_TYPES
        and recording_method in (RECORDING_METHOD_ACTIVE, RECORDING_METHOD_AUTOMATIC)
    )


def device_key(device_type: int | None, manufacturer: str | None, model: str | None, *, present: bool) -> str:
    """Same format as daily.ts ``deviceKey``."""
    if not present:
        return "no-device"
    t = "-" if device_type is None else str(device_type)
    return f"{t}/{manufacturer or '-'}/{model or '-'}"


def stream_key(
    *,
    metric: str,
    source: str,
    provenance: str,
    origin: str | None,
    device: str,
    location: str | None,
) -> str:
    """Stable identity of the stream a raw reading belongs to.

    Components match daily.ts (provenance, origin, device, skin-temperature location) plus the
    metric and the provider. daily.ts keys by measurement *basis*; at the raw-reading level the
    metric is used instead, because sleep splits into two bases (session / asleep minutes) only
    during daily aggregation. Every other metric maps to exactly one basis.
    """
    return "|".join([metric, source, provenance, origin or "no-origin", device, location or "-"])


#: Version of the fingerprint recipe. Changing the recipe means a new version, never a silent edit,
#: because stored fingerprints would stop matching.
FINGERPRINT_VERSION = 1


def _instant(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="microseconds")


def reading_fingerprint(
    *,
    stream_key: str,
    metric: str,
    unit: str,
    value: float | None,
    start: datetime,
    end: datetime,
    zone_offset_seconds: int | None,
    recording_method: int | None,
    external_id: str | None,
    detail: Mapping[str, str | float | int | bool],
) -> str:
    """Deterministic SHA-256 (hex) of one validated reading. Computed on the server only.

    The stream key is part of the input, so readings from different devices, origin apps,
    provenance or skin locations never share a fingerprint even with equal values and times.
    Timestamps are normalised to UTC, so the same instant written with different offsets is the
    same reading. The owner is not part of it; uniqueness is per user in the database.

    Limitation: the contract has no Health Connect record id (mobile NormalizedReading does not
    keep metadata.id), so two genuinely separate observations with identical stream, times, value
    and detail are indistinguishable and stored once.
    """
    payload = {
        "v": FINGERPRINT_VERSION,
        "stream_key": stream_key,
        "metric": metric,
        "unit": unit,
        # + 0.0 folds -0.0 into 0.0 so both serialise identically.
        "value": None if value is None else float(value) + 0.0,
        "start": _instant(start),
        "end": _instant(end),
        "zone_offset_seconds": zone_offset_seconds,
        "recording_method": recording_method,
        "external_id": external_id,
        "detail": dict(detail),
    }
    canonical = json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
