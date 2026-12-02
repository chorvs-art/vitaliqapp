"""The simulated watch: the only thing the phone ever talks to.

This object stands where a real paired wearable would stand. It owns its readings, its
battery, whether it is being worn, and a revision number that advances whenever any of that
changes. The operator console mutates it; the phone reads it. Neither can reach the other.

That is what makes the chain demonstrable. Close the console mid-presentation and the watch
keeps serving the last readings it was given, exactly as a watch out of Bluetooth range would.
Take the watch off (``worn = False``) and the phone stops receiving new readings while the
console carries on pushing, because an unworn watch has nothing to measure.
"""

from __future__ import annotations

import math
import secrets
import threading
from collections import deque
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Literal

from . import physiology as phys
from .scenarios import DEFAULT_SCENARIO_ID, Scenario, scenario

#: Identity the phone is shown. A real paired device reports a model and a maker, and the app's
#: provenance rules read them, so the simulator has to supply them too.
DEVICE_NAME = "VITALIQ Band"
DEVICE_MODEL = "VQ-B2"
DEVICE_MANUFACTURER = "VITALIQ"
DEVICE_FIRMWARE = "2.4.1"

#: Health Connect's Device.type for a watch, and its recordingMethod for an automatic reading.
#: Both are what the app's normalizer expects before it will call a reading `wearable`.
DEVICE_TYPE_WATCH = 1
RECORDING_METHOD_AUTOMATIC = 2

#: Package name the readings are attributed to, mirroring how a vendor app writes records.
ORIGIN = "com.vitaliq.band"

#: Wrong pairing codes tolerated before pairing locks. A six-digit code is only safe to expose
#: on a shared network if guessing it is not free.
PAIR_ATTEMPT_LIMIT = 6
PAIR_LOCKOUT = timedelta(minutes=2)

#: Entries kept in the link log shown on the console.
LOG_LIMIT = 220

LogSource = Literal["console", "watch", "phone"]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


@dataclass
class LogEntry:
    at: str
    source: LogSource
    text: str

    def as_json(self) -> dict[str, str]:
        return {"at": self.at, "source": self.source, "text": self.text}


@dataclass
class PairedPhone:
    token: str
    label: str
    paired_at: datetime
    last_poll_at: datetime | None = None
    polls: int = 0
    #: Highest revision the phone has confirmed it holds.
    acked_revision: int = 0


@dataclass
class WatchDevice:
    """Mutable device state. Every public method takes the lock; callers never touch fields."""

    #: UTC offset the simulated wrist is in, in seconds. Philippine Standard Time by default,
    #: because the local day boundary decides which readings fall in which day.
    zone_offset_seconds: int = 8 * 3600

    scenario_id: str = DEFAULT_SCENARIO_ID
    #: Operator overrides, metric -> value. These replace the recent days for that metric only.
    overrides: dict[str, float] = field(default_factory=dict)

    worn: bool = True
    charging: bool = False
    battery: int = 78

    revision: int = 1
    changed_at: datetime = field(default_factory=_now)
    #: Set when the operator pushes; the watch reports "syncing" until the phone has read it.
    pending_since: datetime | None = None

    pairing_code: str = field(default_factory=lambda: f"{secrets.randbelow(900000) + 100000}")
    phones: dict[str, PairedPhone] = field(default_factory=dict)
    failed_pairings: int = 0
    locked_until: datetime | None = None

    log: deque[LogEntry] = field(default_factory=lambda: deque(maxlen=LOG_LIMIT))
    _lock: threading.RLock = field(default_factory=threading.RLock, repr=False)

    # ---------------------------------------------------------------- internals

    def _note(self, source: LogSource, text: str) -> None:
        self.log.appendleft(LogEntry(at=_iso(_now()), source=source, text=text))

    def _bump(self, source: LogSource, text: str) -> None:
        """Advance the revision and mark the new readings as not yet collected."""
        self.revision += 1
        self.changed_at = _now()
        self.pending_since = self.changed_at
        self._note(source, text)

    def _scenario(self) -> Scenario:
        return scenario(self.scenario_id)

    def _local_today(self) -> date:
        return (_now() + timedelta(seconds=self.zone_offset_seconds)).date()

    def _local_now(self) -> datetime:
        return _now() + timedelta(seconds=self.zone_offset_seconds)

    def _series(self, metric: str) -> list[float]:
        effect = self._scenario().effects.get(metric)
        return phys.daily_values(metric, effect, self.overrides.get(metric))

    def _baseline_median(self, metric: str) -> float:
        values = self._series(metric)[: phys.BASELINE_DAYS]
        return phys.median(values)

    # ------------------------------------------------------------- live readings

    def _day_fraction(self) -> float:
        """How far through the local day it is, 0 at midnight to 1 just before the next."""
        local = self._local_now()
        return (local.hour * 3600 + local.minute * 60 + local.second) / 86400

    def live_heart_rate(self) -> int | None:
        """What the wrist reads right now. ``None`` when the watch is not being worn.

        It moves, because a static number on a heart-rate face is the first thing that gives a
        demonstration away. The movement is a slow cycle driven by the clock, not random, so
        two browsers looking at the same watch agree.
        """
        if not self.worn:
            return None
        resting = self._series("restingHeartRate")[-1]
        seconds = self._local_now().timestamp()
        # Two cycles of different lengths, so the trace never looks like a sine wave.
        wobble = 3.4 * math.sin(seconds / 11.0) + 1.8 * math.sin(seconds / 4.3)
        return max(35, int(round(resting + self._scenario().live_lift + wobble)))

    def steps_so_far(self) -> int:
        """Today's steps accumulated to this point in the local day."""
        total = self._series("steps")[-1]
        # Movement is not uniform: a cubic easing puts most steps in the waking hours.
        fraction = self._day_fraction()
        shaped = fraction ** 1.35
        return int(round(total * shaped))

    # ---------------------------------------------------------------- operator

    def set_scenario(self, scenario_id: str) -> Scenario:
        with self._lock:
            chosen = scenario(scenario_id)
            self.scenario_id = chosen.id
            self.overrides.clear()
            self._bump("console", f"Scenario set to {chosen.label}")
            return chosen

    def set_override(self, metric: str, value: float | None) -> None:
        with self._lock:
            if metric not in phys.METRICS:
                raise KeyError(metric)
            if value is None:
                if self.overrides.pop(metric, None) is not None:
                    self._bump("console", f"{metric} returned to the scenario value")
                return
            shape = phys.SHAPES[metric]
            clamped = min(shape.ceiling, max(shape.floor, float(value)))
            self.overrides[metric] = clamped
            self._bump("console", f"{metric} held at {clamped:g} {phys.UNITS[metric]}")

    def clear_overrides(self) -> None:
        with self._lock:
            if not self.overrides:
                return
            self.overrides.clear()
            self._bump("console", "All held values released")

    def set_worn(self, worn: bool) -> None:
        with self._lock:
            if worn == self.worn:
                return
            self.worn = worn
            self._bump("watch", "Watch put on" if worn else "Watch taken off the wrist")

    def set_battery(self, percent: int) -> None:
        with self._lock:
            self.battery = min(100, max(0, int(percent)))
            self._note("watch", f"Battery {self.battery}%")

    def set_charging(self, charging: bool) -> None:
        with self._lock:
            self.charging = charging
            self._note("watch", "On the charger" if charging else "Off the charger")

    def push(self) -> int:
        """Operator pushes the current readings to the watch. Returns the new revision."""
        with self._lock:
            self._bump("console", "Readings written to the watch")
            return self.revision

    def play_step(self, scenario_id: str, *, worn: bool, charging: bool, title: str) -> None:
        """Set a demo step's take, wrist and charger at once, as one revision.

        One bump rather than three, so the phone collects the step once and the link log
        reads as one event the room can follow.
        """
        with self._lock:
            chosen = scenario(scenario_id)
            self.scenario_id = chosen.id
            self.overrides.clear()
            self.worn = worn
            self.charging = charging
            self._bump("console", f"Demo step: {title} ({chosen.label})")

    def reset(self) -> None:
        with self._lock:
            self.scenario_id = DEFAULT_SCENARIO_ID
            self.overrides.clear()
            self.worn = True
            self.charging = False
            self.battery = 78
            self._bump("console", "Watch reset to the ordinary week")

    def unpair_all(self) -> None:
        with self._lock:
            count = len(self.phones)
            self.phones.clear()
            self.failed_pairings = 0
            self.locked_until = None
            self.pairing_code = f"{secrets.randbelow(900000) + 100000}"
            self._note("watch", f"{count} phone(s) unpaired, new pairing code issued")

    # ----------------------------------------------------------------- pairing

    def pair(self, code: str, label: str) -> str:
        """Exchange the code shown on the watch for a bearer token. Raises on refusal."""
        with self._lock:
            now = _now()
            if self.locked_until and now < self.locked_until:
                self._note("watch", "Pairing refused: locked after repeated wrong codes")
                raise PermissionError("pairing_locked")
            # Constant-time comparison: the code is short, so a timing oracle would matter.
            if not secrets.compare_digest(str(code), self.pairing_code):
                self.failed_pairings += 1
                if self.failed_pairings >= PAIR_ATTEMPT_LIMIT:
                    self.locked_until = now + PAIR_LOCKOUT
                    self.failed_pairings = 0
                self._note("watch", "Pairing refused: wrong code")
                raise PermissionError("wrong_code")
            self.failed_pairings = 0
            self.locked_until = None
            token = secrets.token_urlsafe(32)
            clean = (label or "Phone").strip()[:40] or "Phone"
            self.phones[token] = PairedPhone(token=token, label=clean, paired_at=now)
            self._note("watch", f"Paired with {clean}")
            return token

    def phone_for(self, token: str | None) -> PairedPhone | None:
        if not token:
            return None
        with self._lock:
            # Lookup by digest comparison so an unknown token cannot be distinguished by timing.
            for known, phone in self.phones.items():
                if secrets.compare_digest(known, token):
                    return phone
            return None

    def note_poll(self, phone: PairedPhone, revision: int | None) -> None:
        with self._lock:
            phone.last_poll_at = _now()
            phone.polls += 1
            if revision is not None and revision >= self.revision:
                phone.acked_revision = revision
                self.pending_since = None

    def note_phone_event(self, phone: PairedPhone, text: str) -> None:
        with self._lock:
            self._note("phone", f"{phone.label}: {text}")

    # ---------------------------------------------------------------- payloads

    def _reading(
        self,
        metric: str,
        day: date,
        value: float | None,
        *,
        at: time,
        duration_minutes: int | None = None,
        detail: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        offset = self.zone_offset_seconds
        end = phys.instant(day, at, offset)
        start = end
        if duration_minutes:
            start = (
                datetime.fromisoformat(end.replace("Z", "+00:00")) - timedelta(minutes=duration_minutes)
            ).isoformat(timespec="seconds").replace("+00:00", "Z")
        return {
            "metric": metric,
            "value": value,
            "unit": phys.UNITS[metric],
            "start": start,
            "end": end,
            "zoneOffsetSeconds": offset,
            "origin": ORIGIN,
            "device": {
                "type": DEVICE_TYPE_WATCH,
                "typeLabel": "Watch",
                "manufacturer": DEVICE_MANUFACTURER,
                "model": DEVICE_MODEL,
            },
            "recordingMethod": RECORDING_METHOD_AUTOMATIC,
            "recordingMethodLabel": "Automatically recorded",
            "provenance": "wearable",
            **({"detail": detail} if detail else {}),
        }

    def readings_payload(self) -> dict[str, Any]:
        """Everything the phone needs to rebuild a 30-day read, in the app's own reading shape.

        An unworn watch returns no readings at all rather than zeros: a watch on a desk has
        not measured anything, and the app's rule is that a missing measurement stays missing.
        """
        with self._lock:
            days = phys.local_days(self._local_today())
            readings: list[dict[str, Any]] = []
            daily_steps: list[dict[str, Any]] = []

            if self.worn:
                for metric in ("restingHeartRate", "hrvRmssd", "respiratoryRate", "skinTemperature"):
                    values = self._series(metric)
                    for day, value in zip(days, values, strict=True):
                        readings.append(self._reading(metric, day, value, at=phys.RECORDED_AT[metric]))

                sleep = self._series("sleepSession")
                for day, minutes in zip(days, sleep, strict=True):
                    readings.append(
                        self._reading(
                            "sleepSession",
                            day,
                            minutes,
                            at=phys.RECORDED_AT["sleepSession"],
                            duration_minutes=int(minutes),
                            detail=phys.sleep_stages(minutes),
                        )
                    )

                steps = self._series("steps")
                for index, (day, count) in enumerate(zip(days, steps, strict=True)):
                    # Today is still being counted, so it reports the running total.
                    total = self.steps_so_far() if index == len(days) - 1 else int(count)
                    readings.append(self._reading("steps", day, total, at=phys.RECORDED_AT["steps"]))
                    daily_steps.append(
                        {
                            "dayStart": phys.instant(day, time(0, 0), self.zone_offset_seconds),
                            "dayEnd": phys.instant(day + timedelta(days=1), time(0, 0), self.zone_offset_seconds),
                            "count": total,
                            "origins": [ORIGIN],
                        }
                    )

                # Heart rate is a series, not a daily figure: the app treats it descriptively
                # and only reports how many samples each day carried.
                live = self.live_heart_rate()
                for day in days:
                    readings.append(
                        self._reading(
                            "heartRate",
                            day,
                            None,
                            at=time(12, 0),
                            detail={"series": 1, "samples": 288, "lastSampleBpm": live},
                        )
                    )

            return {
                "revision": self.revision,
                "readings": readings,
                "dailySteps": daily_steps,
                "windowDays": phys.DAYS_TOTAL,
                "zoneOffsetSeconds": self.zone_offset_seconds,
            }

    def status_payload(self) -> dict[str, Any]:
        """Device state. Safe for both the watch page and the phone to see."""
        with self._lock:
            pending = self.pending_since is not None
            return {
                "name": DEVICE_NAME,
                "model": DEVICE_MODEL,
                "manufacturer": DEVICE_MANUFACTURER,
                "firmware": DEVICE_FIRMWARE,
                "battery": self.battery,
                "charging": self.charging,
                "worn": self.worn,
                "revision": self.revision,
                "changedAt": _iso(self.changed_at),
                "syncing": pending,
                "pairedPhones": [
                    {
                        "label": p.label,
                        "pairedAt": _iso(p.paired_at),
                        "lastPollAt": _iso(p.last_poll_at) if p.last_poll_at else None,
                        "polls": p.polls,
                        "holdsRevision": p.acked_revision,
                    }
                    for p in self.phones.values()
                ],
            }

    def face_payload(self) -> dict[str, Any]:
        """The six faces, already formatted. The watch page renders this and nothing else."""
        with self._lock:
            sc = self._scenario()
            series = {m: self._series(m) for m in phys.METRICS if m != "heartRate"}
            today = {m: values[-1] for m, values in series.items()}
            medians = {m: phys.median(values[: phys.BASELINE_DAYS]) for m, values in series.items()}
            stages = phys.sleep_stages(today["sleepSession"])

            moved = [
                {
                    "metric": metric,
                    "delta": round(today[metric] - medians[metric], 2),
                    "flagged": abs(today[metric] - medians[metric]) >= phys.flag_delta(series[metric][: phys.BASELINE_DAYS]),
                }
                for metric in series
                if abs(today[metric] - medians[metric]) > 0.0001
            ]
            flagged = [m for m in moved if m["flagged"]]

            return {
                "worn": self.worn,
                "scenario": {"id": sc.id, "label": sc.label, "expect": sc.expect},
                "liveHeartRate": self.live_heart_rate(),
                "stepsSoFar": self.steps_so_far() if self.worn else None,
                "today": today,
                "medians": {m: round(v, 2) for m, v in medians.items()},
                "sleepStages": stages,
                "moved": sorted(moved, key=lambda m: -abs(m["delta"])),
                "flaggedCount": len(flagged),
                "overrides": dict(self.overrides),
            }

    def console_payload(self) -> dict[str, Any]:
        """Everything the operator panel shows, in one read."""
        with self._lock:
            channels = []
            for metric in phys.METRICS:
                if metric == "heartRate":
                    continue
                values = self._series(metric)
                baseline = values[: phys.BASELINE_DAYS]
                median = phys.median(baseline)
                delta = phys.flag_delta(baseline)
                shape = phys.SHAPES[metric]
                channels.append(
                    {
                        "metric": metric,
                        "unit": phys.UNITS[metric],
                        "precision": phys.PRECISION[metric],
                        "value": values[-1],
                        "median": round(median, 2),
                        "flagDelta": round(delta, 2) if delta != float("inf") else None,
                        "flagged": abs(values[-1] - median) >= delta,
                        "min": shape.floor,
                        "max": shape.ceiling,
                        "held": metric in self.overrides,
                        "evaluation": values[phys.BASELINE_DAYS : phys.BASELINE_DAYS + phys.EVALUATION_DAYS],
                        "history": [round(v, 2) for v in values],
                    }
                )
            return {
                "pairingCode": self.pairing_code,
                "scenarioId": self.scenario_id,
                "status": self.status_payload(),
                "channels": channels,
                "log": [entry.as_json() for entry in self.log],
            }
