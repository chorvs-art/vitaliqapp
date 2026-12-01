"""Server deterministic engine: aggregation, 42-day mean/SD baselines, persistence, patterns,
explanations, safety gate and scheduling. Pure unit tests on in-memory values; no database."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.processing import explain as ex
from app.processing.daily import (
    SLEEP_ASLEEP_BASIS,
    SLEEP_SESSION_BASIS,
    DailyValue,
    RawReading,
    aggregate_daily,
    local_day,
    series_id,
)
from app.processing.engine import (
    BAND_Z,
    BASELINE_DAYS,
    DEFAULT_CONFIG,
    ENGINE,
    ENGINE_VERSION,
    MIN_VALID_DAYS,
    EngineConfig,
    baseline_for,
    classify_z,
    evaluate,
    score_day,
)
from app.processing.schedule import is_due, run_day, user_zone

RUN = date(2026, 11, 20)
MANILA = ZoneInfo("Asia/Manila")
UNITS = {
    "restingHeartRate": "bpm",
    "hrvRmssd": "ms RMSSD",
    "respiratoryRate": "breaths/min",
    "steps": "steps",
}


def daily(
    metric: str,
    values: dict[int, float],
    stream: str | None = None,
) -> list[DailyValue]:
    """values: {days_before_RUN: value}."""
    stream = stream or f"{metric}|health_connect|wearable|com.example.app|1/Ex/W|-"
    return [
        DailyValue(
            series_id(stream, metric),
            stream,
            metric,
            metric,
            UNITS.get(metric, "x"),
            RUN - timedelta(days=k),
            v,
            1,
        )
        for k, v in values.items()
    ]


def history(days: int = 40, start: int = 3, a: float = 60.0, b: float = 62.0) -> dict[int, float]:
    """Alternating stable history, mean (a+b)/2, from `start` days before RUN backwards."""
    return {k: (a if k % 2 else b) for k in range(start, start + days)}


def with_recent(hist: dict[int, float], recent: dict[int, float]) -> dict[int, float]:
    return {**hist, **recent}


# ------------------------------------------------------------------ baselines


def test_baseline_needs_min_valid_days() -> None:
    values = {RUN - timedelta(days=k): 60.0 + k % 2 for k in range(1, MIN_VALID_DAYS)}
    assert baseline_for(values, RUN).status == "insufficient_data"
    values[RUN - timedelta(days=MIN_VALID_DAYS)] = 61.0
    assert baseline_for(values, RUN).status == "baseline_ready"


def test_baseline_window_is_42_days_before_and_excludes_the_day() -> None:
    values = {RUN - timedelta(days=k): 60.0 + k % 2 for k in range(1, 60)}
    values[RUN] = 999.0
    b = baseline_for(values, RUN)
    assert b.valid_days == BASELINE_DAYS
    assert b.window_start == RUN - timedelta(days=BASELINE_DAYS)
    assert b.window_end == RUN - timedelta(days=1)
    assert b.mean == pytest.approx(60.5, abs=0.05)


def test_zero_spread_is_unscorable() -> None:
    values = {RUN - timedelta(days=k): 60.0 for k in range(1, 30)}
    values[RUN] = 80.0
    assert score_day(values, RUN).status == "not_scored"
    assert baseline_for(values, RUN).status == "unscorable_baseline"


def test_deviation_uses_mean_and_sample_sd() -> None:
    values = {RUN - timedelta(days=k): (60.0 if k % 2 else 62.0) for k in range(1, 41)}
    values[RUN] = 70.0
    s = score_day(values, RUN)
    assert s.status == "deviation"
    assert s.z is not None and s.z > BAND_Z
    values[RUN] = 61.5
    assert score_day(values, RUN).status == "within_baseline"


# ------------------------------------------------------------------ persistence


def test_three_day_persistence_raises_one_finding() -> None:
    rows = daily("restingHeartRate", with_recent(history(), {2: 70, 1: 71, 0: 72}))
    result = evaluate(rows, RUN)
    assert len(result.findings) == 1
    f = result.findings[0]
    assert f.kind == "persistence"
    assert f.metrics == ("restingHeartRate",)
    assert f.direction == "above"
    assert f.first_seen == RUN - timedelta(days=2)
    assert f.last_seen == RUN


def test_two_days_are_not_enough() -> None:
    rows = daily("restingHeartRate", with_recent(history(), {2: 61, 1: 71, 0: 72}))
    assert evaluate(rows, RUN).findings == ()


def test_missing_day_breaks_persistence_and_is_a_gap() -> None:
    rows = daily("restingHeartRate", with_recent(history(), {2: 70, 0: 72}))
    result = evaluate(rows, RUN)
    assert result.findings == ()
    rows = daily("restingHeartRate", with_recent(history(), {2: 70, 1: 71}))
    result = evaluate(rows, RUN)
    assert result.findings == ()
    assert [g.series.metric for g in result.gaps] == ["restingHeartRate"]


def test_mixed_directions_do_not_persist() -> None:
    rows = daily("restingHeartRate", with_recent(history(), {2: 70, 1: 50, 0: 72}))
    assert evaluate(rows, RUN).findings == ()


def test_run_start_is_followed_back_so_first_seen_is_stable() -> None:
    rows = daily(
        "restingHeartRate", with_recent(history(start=6), {5: 70, 4: 70, 3: 71, 2: 70, 1: 71, 0: 72})
    )
    f = evaluate(rows, RUN).findings[0]
    assert f.first_seen == RUN - timedelta(days=5)


def test_insufficient_history_never_judges() -> None:
    rows = daily("restingHeartRate", with_recent(history(days=10), {2: 90, 1: 90, 0: 90}))
    result = evaluate(rows, RUN)
    assert result.findings == ()
    assert result.series[0].baseline.status == "insufficient_data"


# ------------------------------------------------------------------ patterns


def _persistent(metric: str, up: bool = True) -> list[DailyValue]:
    level = 72.0 if up else 50.0
    return daily(metric, with_recent(history(), {2: level, 1: level, 0: level}))


def test_three_metrics_form_one_pattern() -> None:
    rows = (
        _persistent("restingHeartRate") + _persistent("hrvRmssd", up=False) + _persistent("respiratoryRate")
    )
    result = evaluate(rows, RUN)
    assert len(result.findings) == 1
    f = result.findings[0]
    assert f.kind == "co_occurrence"
    assert f.metrics == ("hrvRmssd", "respiratoryRate", "restingHeartRate")
    assert f.direction == "mixed"
    assert len(f.evidence) == 3


def test_two_metrics_stay_separate_findings() -> None:
    rows = _persistent("restingHeartRate") + _persistent("hrvRmssd", up=False)
    kinds = [(f.kind, f.metrics) for f in evaluate(rows, RUN).findings]
    assert kinds == [("persistence", ("hrvRmssd",)), ("persistence", ("restingHeartRate",))]


def test_two_streams_of_one_metric_count_as_one_metric_and_are_not_merged() -> None:
    a = daily("restingHeartRate", with_recent(history(), {2: 72, 1: 72, 0: 72}), stream="rhr|watch-a")
    b = daily(
        "restingHeartRate", with_recent(history(a=80, b=82), {2: 95, 1: 95, 0: 95}), stream="rhr|ring-b"
    )
    rows = a + b + _persistent("hrvRmssd", up=False)
    result = evaluate(rows, RUN)
    assert {s.series.stream_key for s in result.series} == {
        "rhr|watch-a",
        "rhr|ring-b",
        "hrvRmssd|health_connect|wearable|com.example.app|1/Ex/W|-",
    }
    # Each stream has its own baseline: different levels are never averaged together.
    means = sorted(s.baseline.mean or 0 for s in result.series if s.series.metric == "restingHeartRate")
    assert 60 < means[0] < 64 and 80 < means[1] < 84
    # rhr from two streams + hrv = 2 distinct metrics: no pattern.
    assert [f.kind for f in result.findings] == ["persistence", "persistence"]


# ------------------------------------------------------------------ aggregation


def _raw(metric: str, value: float | None, end: datetime, **kw: object) -> RawReading:
    defaults: dict[str, object] = {
        "stream_key": f"{metric}|s",
        "metric": metric,
        "value": value,
        "start": end,
        "end": end,
        "zone_offset_seconds": 8 * 3600,
        "provenance": "wearable",
        "quality": "unassessed",
        "detail": None,
    }
    defaults.update(kw)
    return RawReading(**defaults)  # type: ignore[arg-type]


def test_low_confidence_readings_are_dropped_and_counted() -> None:
    t = datetime(2026, 11, 19, 1, 0, tzinfo=UTC)
    readings = [
        _raw("restingHeartRate", 60, t),
        _raw("restingHeartRate", 62, t + timedelta(hours=1)),
        _raw("restingHeartRate", 300, t, stream_key="x"),
        _raw("restingHeartRate", None, t, stream_key="y"),
        _raw("restingHeartRate", 60, t, provenance="synthetic", stream_key="z"),
        _raw("restingHeartRate", 60, t, provenance="manual", stream_key="m"),
        _raw("restingHeartRate", 60, t, quality="off_wrist", stream_key="q"),
        _raw("heartRate", None, t),
    ]
    rows, excluded = aggregate_daily(readings, MANILA)
    assert len(rows) == 1
    assert rows[0].value == 61 and rows[0].sample_count == 2
    assert {e.reason for e in excluded} == {
        "implausible_value",
        "missing_value",
        "provenance_not_allowed",
        "low_quality",
        "series_not_scored",
    }


def test_phone_source_counts_for_steps_only_and_keeps_its_stream() -> None:
    t = datetime(2026, 11, 19, 1, 0, tzinfo=UTC)
    readings = [
        _raw("steps", 1000, t, provenance="phone", stream_key="steps|phone"),
        _raw("steps", 700, t, provenance="wearable", stream_key="steps|watch"),
        _raw("restingHeartRate", 60, t, provenance="phone", stream_key="rhr|phone"),
    ]
    rows, excluded = aggregate_daily(readings, MANILA)
    by_stream = {r.stream_key: r.value for r in rows}
    # Phone and watch steps are separate streams and never added together.
    assert by_stream == {"steps|phone": 1000, "steps|watch": 700}
    assert [(e.metric, e.reason) for e in excluded] == [("restingHeartRate", "provenance_not_allowed")]


def test_steps_are_summed_per_local_day_and_sleep_goes_to_the_wake_day() -> None:
    # 23:30 UTC on the 18th is 07:30 on the 19th at +08:00.
    wake = datetime(2026, 11, 18, 23, 30, tzinfo=UTC)
    readings = [
        _raw("steps", 1000, wake),
        _raw("steps", 500, wake + timedelta(hours=2)),
        _raw("sleepSession", 420, wake, detail={"stages_present": True, "asleep_minutes": 390}),
    ]
    rows, _ = aggregate_daily(readings, MANILA)
    by = {(r.metric, r.basis): r for r in rows}
    assert by[("steps", "steps")].value == 1500
    assert by[("steps", "steps")].day == date(2026, 11, 19)
    assert by[("sleepSession", SLEEP_SESSION_BASIS)].value == 420
    assert by[("sleepSession", SLEEP_ASLEEP_BASIS)].value == 390
    assert by[("sleepSession", SLEEP_SESSION_BASIS)].day == date(2026, 11, 19)


def test_local_day_falls_back_to_user_zone() -> None:
    end = datetime(2026, 11, 18, 20, 0, tzinfo=UTC)
    assert local_day(end, None, MANILA) == date(2026, 11, 19)
    assert local_day(end, 0, MANILA) == date(2026, 11, 18)


# ------------------------------------------------------------------ explanations and safety


def test_explanation_passes_gate_and_carries_boundary() -> None:
    rows = (
        _persistent("restingHeartRate") + _persistent("hrvRmssd", up=False) + _persistent("respiratoryRate")
    )
    f = evaluate(rows, RUN).findings[0]
    e = ex.explain(f)
    assert e.gate_verdict == "passed", e.violations
    assert ex.BOUNDARY in e.text and ex.ESCALATION in e.text
    assert "resting heart rate" in e.text and "3 of your readings" in e.text


@pytest.mark.parametrize(
    "bad",
    ["This may be an infection.", "You have a heart disorder.", "Consider medication.", "a diagnosis"],
)
def test_gate_refuses_diagnostic_language(bad: str) -> None:
    text = f"{bad} {ex.BOUNDARY} {ex.ESCALATION}"
    assert ex.safety_gate(text)


def test_gate_requires_boundary_and_escalation() -> None:
    assert set(ex.safety_gate("Your sleep changed.")) == {"missing_boundary", "missing_escalation"}
    assert ex.safety_gate(ex.WITHHELD_TEXT) == []


def test_failing_template_is_withheld_with_safe_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    f = evaluate(_persistent("restingHeartRate"), RUN).findings[0]
    monkeypatch.setattr(ex, "build_text", lambda _f: "You are sick.")
    e = ex.explain(f)
    assert e.gate_verdict == "withheld"
    assert e.text == ex.WITHHELD_TEXT


def test_notification_has_no_values_or_metric_names() -> None:
    f = evaluate(_persistent("restingHeartRate"), RUN).findings[0]
    title, body = ex.notification_for(f)
    text = f"{title} {body}".lower()
    assert "72" not in text and "heart" not in text and "bpm" not in text


# ------------------------------------------------------------------ schedule


def test_due_after_three_local_once_per_day() -> None:
    tz = user_zone("Asia/Manila")
    before = datetime(2026, 11, 20, 18, 59, tzinfo=UTC)  # 02:59 on the 21st in Manila
    after = datetime(2026, 11, 20, 19, 0, tzinfo=UTC)  # 03:00
    assert not is_due(before, tz, None)
    assert is_due(after, tz, None)
    assert run_day(after, tz) == date(2026, 11, 20)
    assert not is_due(after, tz, date(2026, 11, 20))
    assert is_due(after, tz, date(2026, 11, 18))  # a missed night is caught up


def test_unknown_zone_falls_back() -> None:
    assert str(user_zone("Not/AZone")) == "Asia/Manila"
    assert str(user_zone(None)) == "Asia/Manila"


# ------------------------------------------------------------------ band threshold (BAND_Z = 2.0)


def test_engine_defaults_are_the_agreed_rules() -> None:
    # System Map rules plus the developer's provisional band (2026-12-01). Changing any of these
    # changes what is detected and needs a new ENGINE_VERSION and evidence, not a quiet edit.
    assert (
        EngineConfig(
            baseline_days=42, min_valid_days=14, band_z=2.0, persistence_days=3, pattern_min_metrics=3
        )
        == DEFAULT_CONFIG
    )
    assert BAND_Z == 2.0 and BASELINE_DAYS == 42 and MIN_VALID_DAYS == 14


@pytest.mark.parametrize(
    "z,expected",
    [
        (1.99, "within_baseline"),
        (1.999999, "within_baseline"),
        (2.0, "deviation"),
        (2.000001, "deviation"),
        (2.01, "deviation"),
        (-1.99, "within_baseline"),
        (-1.999999, "within_baseline"),
        (-2.0, "deviation"),
        (-2.000001, "deviation"),
        (-2.01, "deviation"),
        (0.0, "within_baseline"),
    ],
)
def test_band_rule_at_the_boundary(z: float, expected: str) -> None:
    assert classify_z(z) == expected


#: 15 valid baseline days with mean exactly 10 and sample SD exactly 1.0:
#: seven 11s and seven 9s (deviations +-1) and one 10; sum of squares 14, divisor n - 1 = 14.
EXACT_BASELINE = {k: (11.0 if k <= 7 else 9.0 if k <= 14 else 10.0) for k in range(1, 16)}


def test_sd_convention_is_sample_standard_deviation() -> None:
    values = {RUN - timedelta(days=k): v for k, v in EXACT_BASELINE.items()}
    b = baseline_for(values, RUN)
    assert b.status == "baseline_ready"
    assert b.valid_days == 15
    assert b.mean == 10.0
    # Sample SD (n - 1) is exactly 1.0 here; the population SD (n) would be sqrt(14/15) ~ 0.966.
    assert b.sd == 1.0


@pytest.mark.parametrize(
    "value,status,direction",
    [
        (11.99, "within_baseline", None),  # z = +1.99
        (12.0, "deviation", "above"),  # z = +2.00 exactly
        (12.01, "deviation", "above"),  # z = +2.01
        (8.01, "within_baseline", None),  # z = -1.99
        (8.0, "deviation", "below"),  # z = -2.00 exactly
        (7.99, "deviation", "below"),  # z = -2.01
    ],
)
def test_day_score_just_below_at_and_above_two_sd(value: float, status: str, direction: str | None) -> None:
    values = {RUN - timedelta(days=k): v for k, v in EXACT_BASELINE.items()}
    values[RUN] = value
    s = score_day(values, RUN)
    assert s.status == status
    assert s.direction == direction
    assert s.z is not None and abs(abs(s.z) - abs(value - 10.0)) < 1e-9


def test_three_days_just_inside_the_band_never_raise_a_finding() -> None:
    # Values just under 2 SD above the stable history, three days running: no finding at all.
    hist = history()
    hb = baseline_for({RUN - timedelta(days=k): v for k, v in hist.items()}, RUN - timedelta(days=2))
    assert hb.mean is not None and hb.sd is not None
    near = hb.mean + 1.9 * hb.sd
    result = evaluate(daily("restingHeartRate", with_recent(hist, {0: near, 1: near, 2: near})), RUN)
    assert result.findings == ()


def test_every_finding_records_its_rules_for_reproducibility() -> None:
    rhr = daily("restingHeartRate", with_recent(history(), {0: 72, 1: 72, 2: 72}))
    (finding,) = evaluate(rhr, RUN).findings
    p = finding.parameters
    assert p["engine"] == ENGINE and p["engine_version"] == ENGINE_VERSION
    assert p["band_z"] == 2.0 and p["band_rule"] == "abs_z_gte" and p["sd_method"] == "sample_n_minus_1"
    assert (p["baseline_days"], p["min_valid_days"], p["persistence_days"], p["pattern_min_metrics"]) == (
        42,
        14,
        3,
        3,
    )
    assert p["band_z_status"] == "provisional_not_clinically_validated"


def test_a_stricter_config_is_honoured_and_recorded() -> None:
    # The threshold is configuration, not a scattered constant: a wider band suppresses a
    # finding the default band raises, and the finding states the band it used.
    hist = history()
    rhr = daily("restingHeartRate", with_recent(hist, {0: 63.4, 1: 63.4, 2: 63.4}))
    default = evaluate(rhr, RUN)
    assert [f.kind for f in default.findings] == ["persistence"]
    assert default.findings[0].parameters["band_z"] == 2.0
    assert evaluate(rhr, RUN, EngineConfig(band_z=10.0)).findings == ()


@pytest.mark.parametrize(
    "kwargs",
    [
        {"band_z": 0.0},
        {"band_z": -2.0},
        {"band_z": float("nan")},
        {"min_valid_days": 1},
        {"min_valid_days": 50},
    ],
)
def test_invalid_engine_config_is_refused(kwargs: dict[str, float]) -> None:
    with pytest.raises(ValueError):
        EngineConfig(**kwargs)  # type: ignore[arg-type]
