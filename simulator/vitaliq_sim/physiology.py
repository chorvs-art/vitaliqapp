"""Generates the readings the simulated watch holds.

The numbers are shaped to be *scored* by the app's own on-device engine rather than to look
right on a screen. That engine (src/health/intelligence) works like this:

    21 completed days   ->  personal baseline (median and MAD)
    3 completed days    ->  evaluation window, compared against that baseline
    today               ->  never evaluated

    flagged when   |0.6745 * (x - median) / MAD|  >= 3.5
    repeated when  the same direction appears on >= 2 of the 3 evaluation days
    co-occurring   when >= 2 metrics are flagged on the same local date

So a scenario does not state "resting heart rate 64". It states a strength in multiples of
that flagging threshold, and this module works out the value from the baseline it just
generated. A scenario therefore keeps its meaning even if the engine's constants change:
strength 1.4 is flagged, strength 0.6 is not, by construction.

Jitter comes from fixed cycles, never from random(), so the same scenario produces the same
readings on every run. A demonstration that differs between the rehearsal and the stage is
worse than no demonstration.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Final

# Engine constants, mirrored from src/health/intelligence/config.ts. Kept as literals with the
# source named, because the simulator must not pretend to read the app's TypeScript.
BASELINE_DAYS: Final = 21
EVALUATION_DAYS: Final = 3
MODIFIED_Z_CONSTANT: Final = 0.6745
MODIFIED_Z_THRESHOLD: Final = 3.5

#: Completed days generated, plus today, which the engine keeps out of the evaluation window.
DAYS_TOTAL: Final = BASELINE_DAYS + EVALUATION_DAYS + 1

MetricKey = str

#: The seven record types the app reads, spelled as src/health/health-data.types.ts spells them.
METRICS: Final[tuple[MetricKey, ...]] = (
    "restingHeartRate",
    "heartRate",
    "hrvRmssd",
    "respiratoryRate",
    "skinTemperature",
    "sleepSession",
    "steps",
)

UNITS: Final[dict[MetricKey, str]] = {
    "restingHeartRate": "bpm",
    "heartRate": "bpm",
    "hrvRmssd": "ms RMSSD",
    "respiratoryRate": "breaths/min",
    "skinTemperature": "°C change from device baseline",
    "sleepSession": "min",
    "steps": "steps",
}

#: Decimal places each metric is reported to, so a value never arrives as 54.300000000000004.
PRECISION: Final[dict[MetricKey, int]] = {
    "restingHeartRate": 0,
    "heartRate": 0,
    "hrvRmssd": 0,
    "respiratoryRate": 1,
    "skinTemperature": 2,
    "sleepSession": 0,
    "steps": 0,
}

#: Local wall-clock time each overnight metric is recorded at, as a worn watch would write it.
RECORDED_AT: Final[dict[MetricKey, time]] = {
    "restingHeartRate": time(6, 48),
    "hrvRmssd": time(6, 52),
    "respiratoryRate": time(6, 50),
    "skinTemperature": time(5, 30),
    "sleepSession": time(7, 12),
    "steps": time(23, 59),
}


@dataclass(frozen=True)
class MetricShape:
    """The resting behaviour of one metric over an unremarkable 21 days.

    ``center`` is where the person's own median sits; ``cycle`` is added to it in order and
    repeats, which gives a stable MAD without randomness. ``floor`` and ``ceiling`` are
    physiological sanity rails, well inside the engine's own plausible range.
    """

    center: float
    cycle: tuple[float, ...]
    floor: float
    ceiling: float


#: Resting values of a healthy person in their twenties. The cycles are hand-tuned so each
#: metric has a small but non-zero MAD: a zero MAD makes deviations unscorable by design.
SHAPES: Final[dict[MetricKey, MetricShape]] = {
    "restingHeartRate": MetricShape(
        center=55,
        cycle=(0, 1, -1, 2, 0, -2, 1, 3, -1, 0, 2, 1, -1, 0, -2, 1, 2, 0, -1, 1, 0),
        floor=35,
        ceiling=120,
    ),
    "hrvRmssd": MetricShape(
        center=50,
        cycle=(0, 2, -2, 1, -1, 3, -3, 0, 2, -2, 0, 4, -4, 0, 1, -1, 2, -2, 0, 3, -3),
        floor=8,
        ceiling=180,
    ),
    "respiratoryRate": MetricShape(
        center=14.4,
        cycle=(
            0, 0.3, -0.3, 0.5, -0.2, 0.2, -0.5, 0.4, -0.4, 0.1, -0.1,
            0.3, -0.3, 0, 0.2, -0.2, 0.4, -0.4, 0.1, -0.1, 0,
        ),
        floor=8,
        ceiling=34,
    ),
    "skinTemperature": MetricShape(
        center=0.0,
        cycle=(
            0, 0.1, -0.1, 0.2, -0.15, 0.05, -0.2, 0.15, -0.05, 0.1, -0.1,
            0.2, -0.2, 0, 0.1, -0.15, 0.15, -0.1, 0.05, -0.05, 0,
        ),
        floor=-4,
        ceiling=4,
    ),
    "sleepSession": MetricShape(
        center=428,
        cycle=(0, 14, -12, 22, -8, 6, -20, 16, -16, 4, -4, 18, -18, 0, 10, -10, 20, -14, 8, -6, 2),
        floor=120,
        ceiling=720,
    ),
    "steps": MetricShape(
        center=8200,
        cycle=(
            0, 420, -380, 640, -240, 180, -620, 520, -500, 120, -120,
            560, -560, 0, 300, -300, 600, -440, 240, -180, 60,
        ),
        floor=200,
        ceiling=40000,
    ),
}


def median(values: list[float]) -> float:
    """Middle value, averaging the two middle values for an even count."""
    ordered = sorted(values)
    n = len(ordered)
    if n == 0:
        raise ValueError("median of an empty list")
    mid = n // 2
    return ordered[mid] if n % 2 else (ordered[mid - 1] + ordered[mid]) / 2


def _mad(values: list[float]) -> float:
    """Median absolute deviation, as the engine computes it."""
    med = median(values)
    return median([abs(v - med) for v in values])


def flag_delta(values: list[float]) -> float:
    """Smallest distance from the median that the engine flags, for this baseline.

    Inverting ``|0.6745 * (x - median) / MAD| >= 3.5`` gives
    ``|x - median| >= 3.5 * MAD / 0.6745``. A scenario strength of 1.0 lands exactly there,
    which is why scenarios use 1.3 and above for "must flag" and 0.7 and below for "must not".
    """
    mad = _mad(values)
    if mad <= 0:
        # A flat baseline is unscorable; no delta can produce a deviation.
        return math.inf
    return MODIFIED_Z_THRESHOLD * mad / MODIFIED_Z_CONSTANT


@dataclass(frozen=True)
class Effect:
    """What a scenario does to one metric inside the evaluation window.

    ``strength`` is in multiples of :func:`flag_delta`: above 1.0 is flagged, below is not.
    ``days`` are 1-based positions in the 3-day evaluation window, oldest first, so ``(3,)``
    is yesterday alone and ``(1, 2, 3)`` is all three. Persistence needs at least two.
    """

    strength: float
    direction: int  # +1 raises the value, -1 lowers it
    days: tuple[int, ...] = (1, 2, 3)
    #: Shifts the whole 21-day baseline the *other* way instead, for scenarios where the
    #: recent days are the ordinary ones and it is the history that was strained.
    baseline_strength: float = 0.0


def _round(metric: MetricKey, value: float) -> float:
    places = PRECISION[metric]
    shaped = round(value, places)
    return int(shaped) if places == 0 else shaped


def _clamp(shape: MetricShape, value: float) -> float:
    return min(shape.ceiling, max(shape.floor, value))


def baseline_series(metric: MetricKey, effect: Effect | None) -> list[float]:
    """The 21 completed days that form the personal baseline, oldest first."""
    shape = SHAPES[metric]
    values = [shape.center + shape.cycle[i % len(shape.cycle)] for i in range(BASELINE_DAYS)]
    if effect and effect.baseline_strength:
        # Worked out from the unshifted series, then applied to it: the shift must not change
        # the spread it was derived from.
        # Towards the strain (``direction``), so the history is the strained part and the recent
        # ordinary days read as a return: resting heart rate down, HRV and sleep back up.
        shift = flag_delta(values) * effect.baseline_strength * effect.direction
        values = [v + shift for v in values]
    return values


def daily_values(metric: MetricKey, effect: Effect | None, override: float | None = None) -> list[float]:
    """The metric's value for each of the 25 generated local days, oldest first.

    ``override`` replaces the evaluation window and today with a value the operator dialled in
    by hand, leaving the 21 baseline days untouched so the person's own normal still stands.
    """
    shape = SHAPES[metric]
    baseline = baseline_series(metric, effect)
    delta = flag_delta(baseline)
    # Where an unaffected recent day sits. For a shifted baseline that is the person's real
    # centre, which is what makes the recent days read as a return rather than a departure.
    resting = shape.center

    recent: list[float] = []
    for position in range(1, EVALUATION_DAYS + 2):  # the 3 evaluation days, then today
        if override is not None:
            recent.append(override)
            continue
        value = resting
        if effect:
            # Today carries the same offset as the last affected evaluation day, so the wrist
            # and the findings tell the same story while the operator is on stage.
            affected = position in effect.days or position == EVALUATION_DAYS + 1
            if affected and not effect.baseline_strength:
                value = resting + delta * effect.strength * effect.direction
        recent.append(value)

    return [_round(metric, _clamp(shape, v)) for v in baseline + recent]


def local_days(today: date) -> list[date]:
    """The 25 local dates the readings cover, oldest first, ending on ``today``."""
    return [today - timedelta(days=DAYS_TOTAL - 1 - i) for i in range(DAYS_TOTAL)]


def instant(day: date, at: time, offset_seconds: int) -> str:
    """ISO instant for a local wall-clock time on ``day`` at a fixed UTC offset."""
    naive = datetime.combine(day, at)
    aware = naive.replace(tzinfo=timezone(timedelta(seconds=offset_seconds)))
    return aware.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def sleep_stages(total_minutes: float) -> dict[str, int]:
    """Deep, REM, light and awake minutes that add up to ``total_minutes``.

    The proportions are fixed, ordinary ones. They are presentation detail for the watch's
    sleep face: the engine only ever uses the total, so nothing is inferred from them.
    """
    total = max(0, int(round(total_minutes)))
    deep = int(round(total * 0.22))
    rem = int(round(total * 0.24))
    awake = int(round(total * 0.04))
    return {"deep": deep, "rem": rem, "awake": awake, "light": max(0, total - deep - rem - awake)}
