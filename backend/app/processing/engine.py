"""Baselines, deviations, persistence and multi-metric patterns (server algorithm).

For a series (one stream and basis) and a day D, with the parameters in ``EngineConfig``:

* Baseline: the valid daily values in the ``baseline_days`` (42) days before D (D-42 .. D-1; D
  itself is never part of its own baseline). At least ``min_valid_days`` (14) distinct valid days
  are required, otherwise the day is not judged. A missing day is simply absent; nothing is
  interpolated.
* Standard-deviation convention: the arithmetic mean and the *sample* standard deviation
  (Bessel's correction, divisor n - 1; ``statistics.stdev``) of those daily values. A standard
  deviation of 0 cannot score, so the baseline is ``unscorable_baseline``.
* Deviation: z = (value - mean) / sd. A day deviates when |z| >= ``band_z`` (2.0): exactly 2.0
  standard deviations counts as outside the band, in either direction (``classify_z``).
* Persistence (FR-7): a deviation is only raised once the last ``persistence_days`` (3)
  consecutive days all deviate in the same direction. A missing day breaks the run.
* Pattern (FR-8): when ``pattern_min_metrics`` (3) or more *distinct* metrics hold a persistent
  deviation on the same evaluated day, they are reported as one pattern, not as separate findings.
  Two streams of one metric count as one metric. Fewer metrics give single-metric findings, which
  are notes, never alerts (repositories/processing.py).

``band_z = 2.0`` is a provisional engineering threshold chosen by the developer (2026-12-01),
because the System Map says "outside the band" without giving a width. It is NOT clinically
validated, it does not indicate a diagnosis or a medical condition, and a deviation only means
"unusual compared with this person's own recent history". It must not be lowered (made more
aggressive) without evidence. Every finding stores the full parameter set together with the engine
name and rule version (``EngineConfig.parameters``), and every run stores ``ENGINE_VERSION``, so a
stored finding can always be reproduced against the rules it was judged with.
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
#: Rule version. Bump on any change that can alter what is detected, stored or alerted.
#: 1.0.0 - first server engine. 1.1.0 - findings end (0023); single-metric findings never alert;
#: thresholds moved into EngineConfig (values unchanged).
ENGINE_VERSION = "1.1.0"


@dataclass(frozen=True)
class EngineConfig:
    """Every threshold of the server engine, in one place. Immutable; the defaults are the
    System Map values plus the provisional ``band_z``."""

    baseline_days: int = 42
    min_valid_days: int = 14
    #: Provisional, not clinically validated. |z| >= band_z is outside the band.
    band_z: float = 2.0
    persistence_days: int = 3
    pattern_min_metrics: int = 3

    def __post_init__(self) -> None:
        if not (self.baseline_days > 0 and 2 <= self.min_valid_days <= self.baseline_days):
            raise ValueError("min_valid_days must be between 2 and baseline_days")
        if not (math.isfinite(self.band_z) and self.band_z > 0):
            raise ValueError("band_z must be a positive finite number")
        if self.persistence_days < 1 or self.pattern_min_metrics < 2:
            raise ValueError("persistence_days must be >= 1 and pattern_min_metrics >= 2")

    @property
    def max_run_lookback_days(self) -> int:
        """How far back a persistent run is followed to find where it started."""
        return self.baseline_days

    def parameters(self) -> dict[str, float | int | str]:
        """What a finding was judged with, stored on every finding for reproducibility."""
        return {
            "engine": ENGINE,
            "engine_version": ENGINE_VERSION,
            "baseline_days": self.baseline_days,
            "min_valid_days": self.min_valid_days,
            "band_z": self.band_z,
            "band_rule": "abs_z_gte",
            "sd_method": "sample_n_minus_1",
            "persistence_days": self.persistence_days,
            "pattern_min_metrics": self.pattern_min_metrics,
            "band_z_status": "provisional_not_clinically_validated",
        }


DEFAULT_CONFIG = EngineConfig()

# Read-only aliases of the defaults, for callers that only need the numbers.
BASELINE_DAYS = DEFAULT_CONFIG.baseline_days
MIN_VALID_DAYS = DEFAULT_CONFIG.min_valid_days
BAND_Z = DEFAULT_CONFIG.band_z
PERSISTENCE_DAYS = DEFAULT_CONFIG.persistence_days
PATTERN_MIN_METRICS = DEFAULT_CONFIG.pattern_min_metrics
MAX_RUN_LOOKBACK_DAYS = DEFAULT_CONFIG.max_run_lookback_days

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
    """The last ``persistence_days`` days, oldest first."""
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
    parameters: dict[str, float | int | str] = field(default_factory=DEFAULT_CONFIG.parameters)


@dataclass(frozen=True)
class EngineResult:
    run_day: date
    series: tuple[SeriesResult, ...]
    findings: tuple[Finding, ...]

    @property
    def gaps(self) -> tuple[SeriesResult, ...]:
        return tuple(s for s in self.series if s.gap)


def classify_z(z: float, config: EngineConfig = DEFAULT_CONFIG) -> Literal["deviation", "within_baseline"]:
    """The band rule on its own: |z| >= band_z deviates, in either direction."""
    return "deviation" if abs(z) >= config.band_z else "within_baseline"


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


def baseline_for(values: dict[date, float], day: date, config: EngineConfig = DEFAULT_CONFIG) -> Baseline:
    start, end = day - timedelta(days=config.baseline_days), day - timedelta(days=1)
    window = [v for d, v in values.items() if start <= d <= end and math.isfinite(v)]
    n = len(window)
    if n < config.min_valid_days:
        return Baseline("insufficient_data", None, None, n, start, end)
    mean = statistics.fmean(window)
    sd = statistics.stdev(window)  # sample standard deviation, divisor n - 1
    if sd <= 0:
        return Baseline("unscorable_baseline", mean, sd, n, start, end)
    return Baseline("baseline_ready", mean, sd, n, start, end)


def score_day(values: dict[date, float], day: date, config: EngineConfig = DEFAULT_CONFIG) -> DayScore:
    baseline = baseline_for(values, day, config)
    value = values.get(day)
    if value is None:
        return DayScore(day, "missing", None, baseline)
    if baseline.status != "baseline_ready" or baseline.mean is None or not baseline.sd:
        return DayScore(day, "not_scored", value, baseline)
    z = (value - baseline.mean) / baseline.sd
    return DayScore(day, classify_z(z, config), value, baseline, z)


def _run_start(values: dict[date, float], day: date, direction: Direction, config: EngineConfig) -> date:
    start = day
    for back in range(1, config.max_run_lookback_days + 1):
        prev = score_day(values, day - timedelta(days=back), config)
        if prev.direction != direction:
            break
        start = prev.day
    return start


def evaluate_series(series: Series, run_day: date, config: EngineConfig = DEFAULT_CONFIG) -> SeriesResult:
    recent = tuple(
        score_day(series.values, run_day - timedelta(days=k), config)
        for k in reversed(range(config.persistence_days))
    )
    directions = {s.direction for s in recent}
    persistent: Direction | None = None
    if len(directions) == 1:
        only = next(iter(directions))
        persistent = only
    run_start = _run_start(series.values, run_day, persistent, config) if persistent else None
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


def evaluate(
    daily: Iterable[DailyValue], run_day: date, config: EngineConfig = DEFAULT_CONFIG
) -> EngineResult:
    """Judge ``run_day`` (a complete local day) for every series of one user."""
    results = tuple(evaluate_series(s, run_day, config) for s in build_series(daily))
    persistent = [r for r in results if r.persistent]
    by_metric: dict[str, list[SeriesResult]] = defaultdict(list)
    for r in persistent:
        by_metric[r.series.metric].append(r)

    parameters = config.parameters()
    findings: list[Finding] = []
    if len(by_metric) >= config.pattern_min_metrics:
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
                parameters=parameters,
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
                    parameters=parameters,
                )
            )
    return EngineResult(run_day=run_day, series=results, findings=tuple(findings))
