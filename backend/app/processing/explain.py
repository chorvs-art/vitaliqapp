"""Deterministic explanations, the safety gate, and notification text (no language model).

Every explanation is built from a template and then checked by ``safety_gate``. It must carry the
boundary ("not a medical assessment") and the escalation line, and must not contain diagnostic or
treatment language. A failing text is withheld and replaced by a fixed, generic text that has
itself passed the gate (FR-10, NFR-15). Notification text never contains values or metric names,
because it can show on a lock screen.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from app.processing.engine import ENGINE_VERSION, PERSISTENCE_DAYS, Finding

EXPLANATION_ENGINE = "deterministic"

METRIC_LABEL: dict[str, str] = {
    "restingHeartRate": "resting heart rate",
    "heartRate": "heart rate",
    "hrvRmssd": "heart rate variability (RMSSD)",
    "respiratoryRate": "breathing rate",
    "skinTemperature": "skin temperature change",
    "sleepSession": "sleep duration",
    "steps": "daily steps",
}

BOUNDARY = (
    "This compares you only with your own recent history. It is not a medical assessment and "
    "cannot tell why the change happened."
)
ESCALATION = "If you feel unwell or are worried, talk to a health professional."
FACTORS = (
    "Short or late sleep, hard training, travel, stress, alcohol or a change in routine can all "
    "move these readings."
)

#: Language the gate refuses: diagnosis, disease naming, treatment and certainty claims.
_BANNED = [
    r"\bdiagnos",
    r"\bdisease",
    r"\bdisorder",
    r"\binfection",
    r"\bcovid",
    r"\bflu\b",
    r"\bfever\b",
    r"\bsick\b",
    r"\byou have (an?|the)\b",
    r"\byou are (ill|sick)\b",
    r"\btreat(ment)?\b",
    r"\bcure\b",
    r"\bmedication",
    r"\bprescri",
    r"\bdefinitely\b",
    r"\bproves?\b",
    r"\bnormal range\b",
]
_BANNED_RE = re.compile("|".join(_BANNED), re.IGNORECASE)

WITHHELD_TEXT = (
    f"Some of your readings have been outside your usual range for several days. {BOUNDARY} {ESCALATION}"
)


@dataclass(frozen=True)
class Explanation:
    text: str
    gate_verdict: Literal["passed", "withheld"]
    violations: tuple[str, ...]
    engine: str = EXPLANATION_ENGINE
    engine_version: str = ENGINE_VERSION


def safety_gate(text: str) -> list[str]:
    problems = [f"banned:{m.group(0).lower()}" for m in _BANNED_RE.finditer(text)]
    if BOUNDARY not in text:
        problems.append("missing_boundary")
    if ESCALATION not in text:
        problems.append("missing_escalation")
    return problems


def _num(x: float) -> str:
    return f"{x:.0f}" if abs(x) >= 10 else f"{x:.1f}"


def _describe(f: Finding) -> str:
    parts = []
    for r in f.evidence:
        latest = r.recent[-1]
        b = latest.baseline
        if latest.value is None or b.mean is None or b.sd is None:
            continue
        label = METRIC_LABEL.get(r.series.metric, r.series.metric)
        word = "above" if r.persistent == "above" else "below"
        parts.append(
            f"Your {label} was {_num(latest.value)} {r.series.unit} on {latest.day.isoformat()}, "
            f"{word} your {b.valid_days}-day average of {_num(b.mean)} "
            f"(typical day-to-day spread {_num(b.sd)})."
        )
    return " ".join(parts)


def build_text(f: Finding) -> str:
    days = (f.last_seen - f.first_seen).days + 1
    span = f"since {f.first_seen.isoformat()} ({days} days in a row)"
    if f.kind == "co_occurrence":
        names = ", ".join(METRIC_LABEL.get(m, m) for m in f.metrics)
        head = (
            f"{len(f.metrics)} of your readings have moved outside your usual range together {span}: {names}."
        )
    else:
        name = METRIC_LABEL.get(f.metrics[0], f.metrics[0])
        head = f"Your {name} has been outside your usual range {span}."
    return " ".join(p for p in (head, _describe(f), FACTORS, BOUNDARY, ESCALATION) if p)


def explain(f: Finding) -> Explanation:
    text = build_text(f)
    problems = safety_gate(text)
    if problems:
        return Explanation(WITHHELD_TEXT, "withheld", tuple(problems))
    return Explanation(text, "passed", ())


def notification_for(f: Finding) -> tuple[str, str]:
    """Title and body for a health-change notification. Never switched off or paywalled (FR-14,
    NFR-29); contains no values or metric names."""
    if f.kind == "co_occurrence":
        body = (
            f"{len(f.metrics)} of your readings have been outside your usual range together for "
            f"{PERSISTENCE_DAYS} or more days. Open VITALIQ to see what changed."
        )
    else:
        body = (
            f"One of your readings has been outside your usual range for {PERSISTENCE_DAYS} or "
            "more days. Open VITALIQ to see what changed."
        )
    return "A change in your readings", body
