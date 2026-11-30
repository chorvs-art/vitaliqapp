"""Baselines, deviations, persistence and multi-metric patterns (server algorithm).

For a series (one stream and basis) and a day D:

* Baseline: the valid daily values in the 42 days before D (D-42 .. D-1; D itself is never part
  of its own baseline). At least 14 distinct valid days are required, otherwise the day is not
  judged. Mean and sample standard deviation (n - 1). A standard deviation of 0 cannot score.
* Deviation: z = (value - mean) / sd outside the band |z| >= ``BAND_Z``.
* Persistence (FR-7): a deviation is only raised once the last ``PERSISTENCE_DAYS`` consecutive
  days all deviate in the same direction. A missing day breaks the run; nothing is interpolated.
* Pattern (FR-8): when ``PATTERN_MIN_METRICS`` or more distinct metrics hold a persistent deviation
  on the same evaluated day, they are reported as one pattern, not as separate findings.

``BAND_Z`` is a documented prototype choice: the System Map says "outside the band" without a
width. 2.0 standard deviations is used and stored with every finding, so it can be changed later
without losing what an old finding was judged against. This is not a medical threshold.
"""

from __future__ import annotations

import math
import statistics
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Literal

from app.processing.daily import DailyValue

ENGINE = "server_mean_sd_42d"
ENGINE_VERSION = "1.0.0"
BASELINE_DAYS = 42
MIN_VALID_DAYS = 14
BAND_Z = 2.0
PERSISTENCE_DAYS = 3
PATTERN_MIN_METRICS = 3
#: How far back a persistent run is followed to find where it started.
MAX_RUN_LOOKBACK_DAYS = BASELINE_DAYS

BaselineStatus = Literal["baseline_ready", "insufficient_data", "unscorable_baseline"]
DayStatus = Literal["deviation", "within_baseline", "missing", "not_scored"]
Direction = Literal["above", "below"]


@dataclass(frozen=True)
class Baseline:
    status: BaselineStatus
    mean: float | None
    sd: float | None
    valid_days: int
    window_start: date
    window_end: date


@dataclass(frozen=True)
class DayScore:
    day: date
    status: DayStatus
    value: float | None
    baseline: Baseline
    z: float | None = None

    @property
    def direction(self) -> Direction | None:
        if self.status != "deviation" or self.z is None:
            return None
        return "above" if self.z > 0 else "below"


@dataclass(frozen=True)
class Series:
    series_id: str
    stream_key: str
    metric: str
    basis: str
    unit: str
    values: dict[date, float]


@dataclass(frozen=True)
class SeriesResult:
    series: Series
    baseline: Baseline
    """Baseline for the evaluated day."""
    recent: tuple[DayScore, ...]
    """The last PERSISTENCE_DAYS days, oldest first."""
    persistent: Direction | None
    run_start: date | None
    gap: bool
    """True when the evaluated day has no valid value."""


@dataclass(frozen=True)
class Finding:
    kind: Literal["persistence", "co_occurrence"]
    metrics: tuple[str, ...]
    direction: Literal["above", "below", "mixed"]
    magnitude: float
    """Largest |z| on the evaluated day among the series involved."""
    first_seen: date
    last_seen: date
    evidence: tuple[SeriesResult, ...]
    parameters: dict[str, float | int | str] = field(
        default_factory=lambda: {
            "engine": ENGINE,
            "engine_version": ENGINE_VERSION,
            "baseline_days": BASELINE_DAYS,
            "min_valid_days": MIN_VALID_DAYS,
            "band_z": BAND_Z,
            "persistence_days": PERSISTENCE_DAYS,
            "pattern_min_metrics": PATTERN_MIN_METRICS,
        }
    )


@dataclass(frozen=True)
class EngineResult:
    run_day: date
    series: tuple[SeriesResult, ...]
    findings: tuple[Finding, ...]

    @property
    def gaps(self) -> tuple[SeriesResult, ...]:
        return tuple(s for s in self.series if s.gap)


def build_series(daily: Iterable[DailyValue]) -> list[Series]:
    grouped: dict[str, list[DailyValue]] = defaultdict(list)
    for d in daily:
        grouped[d.series_id].append(d)
    out = []
    for sid, rows in sorted(grouped.items()):
        first = rows[0]
        out.append(
            Series(
                sid, first.stream_key, first.metric, first.basis, first.unit, {r.day: r.value for r in rows}
            )
        )
    return out


def baseline_for(values: dict[date, float], day: date) -> Baseline:
    start, end = day - timedelta(days=BASELINE_DAYS), day - timedelta(days=1)
    window = [v for d, v in values.items() if start <= d <= end and math.isfinite(v)]
    n = len(window)
    if n < MIN_VALID_DAYS:
        return Baseline("insufficient_data", None, None, n, start, end)
    mean = statistics.fmean(window)
    sd = statistics.stdev(window)
    if sd <= 0:
        return Baseline("unscorable_baseline", mean, sd, n, start, end)
    return Baseline("baseline_ready", mean, sd, n, start, end)


def score_day(values: dict[date, float], day: date) -> DayScore:
    baseline = baseline_for(values, day)
    value = values.get(day)
    if value is None:
        return DayScore(day, "missing", None, baseline)
    if baseline.status != "baseline_ready" or baseline.mean is None or not baseline.sd:
        return DayScore(day, "not_scored", value, baseline)
    z = (value - baseline.mean) / baseline.sd
    return DayScore(day, "deviation" if abs(z) >= BAND_Z else "within_baseline", value, baseline, z)


def _run_start(values: dict[date, float], day: date, direction: Direction) -> date:
    start = day
    for back in range(1, MAX_RUN_LOOKBACK_DAYS + 1):
        prev = score_day(values, day - timedelta(days=back))
        if prev.direction != direction:
            break
        start = prev.day
    return start


def evaluate_series(series: Series, run_day: date) -> SeriesResult:
    recent = tuple(
        score_day(series.values, run_day - timedelta(days=k)) for k in reversed(range(PERSISTENCE_DAYS))
    )
    directions = {s.direction for s in recent}
    persistent: Direction | None = None
    if len(directions) == 1:
        only = next(iter(directions))
        persistent = only
    run_start = _run_start(series.values, run_day, persistent) if persistent else None
    return SeriesResult(
        series=series,
        baseline=recent[-1].baseline,
        recent=recent,
        persistent=persistent,
        run_start=run_start,
        gap=recent[-1].status == "missing",
    )


def _direction(results: Iterable[SeriesResult]) -> Literal["above", "below", "mixed"]:
    dirs = {r.persistent for r in results}
    if dirs == {"above"}:
        return "above"
    if dirs == {"below"}:
        return "below"
    return "mixed"


def _magnitude(results: Iterable[SeriesResult]) -> float:
    return round(max(abs(r.recent[-1].z or 0.0) for r in results), 3)


def evaluate(daily: Iterable[DailyValue], run_day: date) -> EngineResult:
    """Judge ``run_day`` (a complete local day) for every series of one user."""
    results = tuple(evaluate_series(s, run_day) for s in build_series(daily))
    persistent = [r for r in results if r.persistent]
    by_metric: dict[str, list[SeriesResult]] = defaultdict(list)
    for r in persistent:
        by_metric[r.series.metric].append(r)

    findings: list[Finding] = []
    if len(by_metric) >= PATTERN_MIN_METRICS:
        members = tuple(r for rs in by_metric.values() for r in rs)
        findings.append(
            Finding(
                kind="co_occurrence",
                metrics=tuple(sorted(by_metric)),
                direction=_direction(members),
                magnitude=_magnitude(members),
                first_seen=min(r.run_start or run_day for r in members),
                last_seen=run_day,
                evidence=members,
            )
        )
    else:
        for metric, rs in sorted(by_metric.items()):
            findings.append(
                Finding(
                    kind="persistence",
                    metrics=(metric,),
                    direction=_direction(rs),
                    magnitude=_magnitude(rs),
                    first_seen=min(r.run_start or run_day for r in rs),
                    last_seen=run_day,
                    evidence=tuple(rs),
                )
            )
    return EngineResult(run_day=run_day, series=results, findings=tuple(findings))
