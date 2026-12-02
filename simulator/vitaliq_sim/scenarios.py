"""The six takes an operator can run, and what each one should make the app say.

Each scenario is written against the app's engine rules, not against a screen. ``expect`` is
the operator's assertion: if the phone shows something else, either the scenario or the engine
has drifted, and the demonstration should be stopped rather than explained away.

The set deliberately includes two cases that produce *no* alarm:

- ``ordinary`` - nothing moves, so nothing is reported.
- ``late-night`` - one metric leaves the range on one day only. The app shows that one day,
  marked "Once only", and links nothing to it: the persistence rule needs two of three days
  and co-occurrence needs two metrics. This is the most common real result after a bad night,
  and it is the scenario worth showing to anyone who suspects the app turns everything into
  a pattern.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from .physiology import Effect, MetricKey


@dataclass(frozen=True)
class Scenario:
    id: str
    label: str
    #: One line for the operator panel: what the app should end up reporting.
    expect: str
    effects: dict[MetricKey, Effect]
    #: How far above the day's resting heart rate the live wrist reading sits, in bpm.
    live_lift: int = 14


SCENARIOS: Final[tuple[Scenario, ...]] = (
    Scenario(
        id="ordinary",
        label="Ordinary week",
        expect="No findings. Every reading sits inside the personal range.",
        effects={},
        live_lift=12,
    ),
    Scenario(
        id="late-night",
        label="One late night",
        expect="Sleep flagged on one day only, marked Once only. No repeated deviation and no pattern.",
        effects={
            # Yesterday alone: one of three days never satisfies persistence.
            "sleepSession": Effect(strength=1.6, direction=-1, days=(3,)),
        },
        live_lift=13,
    ),
    Scenario(
        id="hard-training",
        label="Hard training block",
        expect="Resting heart rate up and HRV down together on three days. Steps far above normal.",
        effects={
            "restingHeartRate": Effect(strength=1.45, direction=+1),
            "hrvRmssd": Effect(strength=1.5, direction=-1),
            "steps": Effect(strength=1.8, direction=+1),
            # Sleep untouched on purpose: it is what separates training from illness.
        },
        live_lift=22,
    ),
    Scenario(
        id="illness-onset",
        label="Illness onset",
        expect="Five readings move together on two days: skin temperature, respiratory rate, resting heart rate, HRV and steps.",
        effects={
            "skinTemperature": Effect(strength=2.1, direction=+1, days=(2, 3)),
            "respiratoryRate": Effect(strength=1.8, direction=+1, days=(2, 3)),
            "restingHeartRate": Effect(strength=1.7, direction=+1, days=(2, 3)),
            "hrvRmssd": Effect(strength=1.6, direction=-1, days=(2, 3)),
            "steps": Effect(strength=1.5, direction=-1, days=(2, 3)),
        },
        live_lift=26,
    ),
    Scenario(
        id="exam-week",
        label="Exam week",
        expect="HRV down with short sleep across three days. Resting heart rate rises but stays under the threshold.",
        effects={
            "hrvRmssd": Effect(strength=1.5, direction=-1),
            "sleepSession": Effect(strength=1.4, direction=-1),
            # Below 1.0 on purpose: it must move on the chart and not be flagged.
            "restingHeartRate": Effect(strength=0.65, direction=+1),
            "steps": Effect(strength=1.3, direction=-1),
        },
        live_lift=18,
    ),
    Scenario(
        id="recovery",
        label="Returning to normal",
        expect="Sleep, resting heart rate and HRV all move back towards the personal range.",
        effects={
            # The history is the strained part; the recent days are this person's real centre.
            "sleepSession": Effect(strength=0, direction=-1, baseline_strength=1.5),
            "restingHeartRate": Effect(strength=0, direction=+1, baseline_strength=1.5),
            "hrvRmssd": Effect(strength=0, direction=-1, baseline_strength=1.5),
        },
        live_lift=11,
    ),
)

BY_ID: Final[dict[str, Scenario]] = {s.id: s for s in SCENARIOS}

DEFAULT_SCENARIO_ID: Final = "ordinary"


def scenario(scenario_id: str) -> Scenario:
    """The named scenario, or the ordinary week when the name is not one we define."""
    return BY_ID.get(scenario_id, BY_ID[DEFAULT_SCENARIO_ID])
