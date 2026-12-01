"""Raw readings -> one value per stream, measurement basis and local day.

Rules:

* Streams are never merged. A series is one ``stream_key`` (metric, provider, provenance, origin
  app, device, skin location) and one measurement basis.
* Low-confidence readings are dropped before anything is computed: missing values, values outside
  the plausible range, provenance other than ``wearable`` / ``unknown`` / ``phone`` (synthetic and
  manual are already refused at ingestion; this is defence in depth), ``phone`` (the phone's own
  step counter) on any metric but steps, and a stored quality other than
  ``ok`` / ``unassessed``.
* Heart-rate series records carry no value (``value`` is null by contract), so they are not
  baseline-scored; they are counted as excluded, not as zero.
* A day with no valid reading has no value. Nothing is interpolated (FR-4).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.domain.readings import METRIC_UNITS, PHONE_SOURCE_METRICS

#: Plausible ranges, copied from the mobile engine (src/health/intelligence/config.ts). A value
#: outside them is a sensor or transfer error, not a physiological finding.
PLAUSIBLE_RANGE: dict[str, tuple[float, float]] = {
    "restingHeartRate": (20, 250),
    "heartRate": (20, 300),
    "hrvRmssd": (1, 500),
    "respiratoryRate": (3, 60),
    "skinTemperature": (-10, 10),
    "sleepSession": (1, 1440),
    "steps": (0, 200000),
}

ACCEPTED_PROVENANCE = frozenset({"wearable", "unknown", "phone"})
ACCEPTED_QUALITY = frozenset({"ok", "unassessed"})

#: Metrics whose daily value is a total; the rest are a daily mean.
SUMMED_METRICS = frozenset({"steps", "sleepSession"})

SLEEP_SESSION_BASIS = "sleep_session_min"
SLEEP_ASLEEP_BASIS = "sleep_asleep_min"


@dataclass(frozen=True)
class RawReading:
    stream_key: str
    metric: str
    value: float | None
    start: datetime
    end: datetime
    zone_offset_seconds: int | None
    provenance: str
    quality: str = "unassessed"
    detail: Mapping[str, Any] | None = None


@dataclass(frozen=True)
class DailyValue:
    series_id: str
    stream_key: str
    metric: str
    basis: str
    unit: str
    day: date
    value: float
    sample_count: int


@dataclass(frozen=True)
class Exclusion:
    stream_key: str
    metric: str
    reason: str
    count: int


def series_id(stream_key: str, basis: str) -> str:
    return f"{stream_key}#{basis}"


def local_day(end: datetime, zone_offset_seconds: int | None, fallback_tz: ZoneInfo) -> date:
    """The local calendar day of a reading: its own recorded offset, else the user's time zone.
    A sleep session belongs to the day it ended (the wake day)."""
    if zone_offset_seconds is not None:
        return (end.astimezone(UTC) + timedelta(seconds=zone_offset_seconds)).date()
    return end.astimezone(fallback_tz).date()


def _exclusion_reason(r: RawReading) -> str | None:
    if r.provenance not in ACCEPTED_PROVENANCE:
        return "provenance_not_allowed"
    if r.provenance == "phone" and r.metric not in PHONE_SOURCE_METRICS:
        return "provenance_not_allowed"
    if r.quality not in ACCEPTED_QUALITY:
        return "low_quality"
    if r.metric == "heartRate":
        return "series_not_scored"
    if r.value is None:
        return "missing_value"
    low, high = PLAUSIBLE_RANGE[r.metric]
    if not low <= r.value <= high:
        return "implausible_value"
    return None


def _bases(r: RawReading) -> list[tuple[str, float]]:
    assert r.value is not None  # noqa: S101 - guaranteed by _exclusion_reason
    if r.metric != "sleepSession":
        return [(r.metric, r.value)]
    out = [(SLEEP_SESSION_BASIS, r.value)]
    asleep = (r.detail or {}).get("asleep_minutes")
    if (r.detail or {}).get("stages_present") and isinstance(asleep, int | float) and asleep >= 0:
        out.append((SLEEP_ASLEEP_BASIS, float(asleep)))
    return out


def aggregate_daily(readings: Iterable[RawReading], tz: ZoneInfo) -> tuple[list[DailyValue], list[Exclusion]]:
    buckets: dict[tuple[str, str, str, date], list[float]] = defaultdict(list)
    #: Vendor daily totals (detail.daily_total): one value per day, possibly revised by a later
    #: pull. Revisions must not be summed or averaged together; the largest is kept.
    totals: set[tuple[str, str, str, date]] = set()
    excluded: dict[tuple[str, str, str], int] = defaultdict(int)
    # The same vendor data point stored twice (a revised value) counts once: the largest is kept.
    latest: dict[tuple[str, str], RawReading] = {}
    plain: list[RawReading] = []
    for r in readings:
        point = (r.detail or {}).get("source_point")
        if isinstance(point, str):
            k = (r.stream_key, point)
            prev = latest.get(k)
            if prev is None or (r.value is not None and (prev.value is None or r.value > prev.value)):
                latest[k] = r
        else:
            plain.append(r)
    for r in [*plain, *latest.values()]:
        reason = _exclusion_reason(r)
        if reason:
            excluded[(r.stream_key, r.metric, reason)] += 1
            continue
        day = local_day(r.end, r.zone_offset_seconds, tz)
        for basis, value in _bases(r):
            buckets[(r.stream_key, r.metric, basis, day)].append(value)
            if (r.detail or {}).get("daily_total") is True:
                totals.add((r.stream_key, r.metric, basis, day))

    daily = [
        DailyValue(
            series_id=series_id(stream, basis),
            stream_key=stream,
            metric=metric,
            basis=basis,
            unit=METRIC_UNITS[metric],
            day=day,
            value=max(values)
            if (stream, metric, basis, day) in totals
            else sum(values)
            if metric in SUMMED_METRICS
            else sum(values) / len(values),
            sample_count=1 if (stream, metric, basis, day) in totals else len(values),
        )
        for (stream, metric, basis, day), values in buckets.items()
    ]
    daily.sort(key=lambda d: (d.series_id, d.day))
    exclusions = [Exclusion(s, m, reason, n) for (s, m, reason), n in sorted(excluded.items())]
    return daily, exclusions
