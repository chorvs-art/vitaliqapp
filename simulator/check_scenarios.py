"""Checks each scenario against the engine rules it claims to satisfy.

Run it before a presentation: ``python simulator/check_scenarios.py``. It re-implements only
the three decision rules (flag, persistence, co-occurrence) from
src/health/intelligence/config.ts, so a scenario whose ``expect`` line has gone stale fails
here rather than on stage.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from vitaliq_sim import physiology as phys  # noqa: E402
from vitaliq_sim.scenarios import SCENARIOS  # noqa: E402

PERSISTENCE_MIN_DAYS = 2
CO_OCCURRENCE_MIN_METRICS = 2

EVAL_SLICE = slice(phys.BASELINE_DAYS, phys.BASELINE_DAYS + phys.EVALUATION_DAYS)


def analyse(scenario) -> dict[str, object]:
    """Which metrics the engine would flag, on which evaluation days."""
    per_day: list[set[str]] = [set() for _ in range(phys.EVALUATION_DAYS)]
    repeated: dict[str, int] = {}

    for metric in phys.METRICS:
        if metric == "heartRate":
            continue
        effect = scenario.effects.get(metric)
        values = phys.daily_values(metric, effect)
        baseline = values[: phys.BASELINE_DAYS]
        median = phys.median(baseline)
        delta = phys.flag_delta(baseline)
        hits = 0
        for index, value in enumerate(values[EVAL_SLICE]):
            if abs(value - median) >= delta:
                per_day[index].add(metric)
                hits += 1
        if hits:
            repeated[metric] = hits

    co_days = [day for day in per_day if len(day) >= CO_OCCURRENCE_MIN_METRICS]
    return {
        "flagged": repeated,
        "persistent": {m: n for m, n in repeated.items() if n >= PERSISTENCE_MIN_DAYS},
        "co_occurrence_days": len(co_days),
        "co_occurrence_metrics": sorted(set().union(*co_days)) if co_days else [],
    }


#: What each scenario must produce. Keys: persistent metric count, co-occurrence day count.
EXPECTED: dict[str, dict[str, object]] = {
    "ordinary": {"persistent": 0, "co_days": 0},
    "late-night": {"persistent": 0, "co_days": 0, "flagged_at_least": 1},
    "hard-training": {"persistent": 3, "co_days": 3},
    "illness-onset": {"persistent": 5, "co_days": 2},
    "exam-week": {"persistent": 3, "co_days": 3, "not_flagged": ["restingHeartRate"]},
    "recovery": {"persistent": 3, "co_days": 3},
}


def main() -> int:
    failures = 0
    for scenario in SCENARIOS:
        result = analyse(scenario)
        want = EXPECTED[scenario.id]
        problems: list[str] = []

        if len(result["persistent"]) != want["persistent"]:
            problems.append(
                f"persistent metrics {sorted(result['persistent'])} "
                f"({len(result['persistent'])}), expected {want['persistent']}"
            )
        if result["co_occurrence_days"] != want["co_days"]:
            problems.append(
                f"co-occurrence on {result['co_occurrence_days']} day(s), expected {want['co_days']}"
            )
        if "flagged_at_least" in want and len(result["flagged"]) < want["flagged_at_least"]:
            problems.append(f"nothing flagged at all; expected at least {want['flagged_at_least']}")
        for metric in want.get("not_flagged", []):
            if metric in result["flagged"]:
                problems.append(f"{metric} was flagged but must stay under the threshold")

        mark = "FAIL" if problems else "ok  "
        print(f"{mark} {scenario.id:<14} {scenario.label}")
        print(f"       expect: {scenario.expect}")
        print(
            f"       engine: flagged={sorted(result['flagged'])} "
            f"persistent={sorted(result['persistent'])} "
            f"co-occurrence days={result['co_occurrence_days']} {result['co_occurrence_metrics']}"
        )
        for problem in problems:
            print(f"       -> {problem}")
            failures += 1
        print()

    print(f"{len(SCENARIOS)} scenarios checked, {failures} problem(s).")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
