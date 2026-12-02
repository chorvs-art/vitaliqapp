/**
 * The Log tab's view model: one local day of what the chosen source actually recorded.
 *
 * Built from the same LiveResult every other screen reads. Values are the engine's daily
 * observations (IntelligenceReport streams), formatted with the Task 04 valueText helper, and a
 * row is marked as a change only when the engine scored a deviation for that stream on that day.
 * Times come from the source's own readings. Nothing is estimated, and a metric the source did
 * not send for the day has no row: no study blocks, workouts or walks are made up, because no
 * source in this build records them.
 *
 * Pure and free of React so it can run in Node.
 */
import type { HealthMetricKey, HealthReadReport, NormalizedReading } from './health-data.types';
import type { DateKey, DayEvaluation, IntelligenceReport, MeasurementBasis, StreamAnalysis } from './intelligence/types';
import { localDateOf } from './intelligence/stats';
import { valueText } from './interpretation/interpret';
import type { LiveResult } from './pipeline';

export type LogCategory = 'sleep' | 'movement' | 'body';

export type LogEntry = {
  id: string;
  /** ISO instant used for ordering. */
  at: string;
  /** Local clock time, HH:MM, in the reading's own UTC offset. */
  time: string;
  metric: HealthMetricKey;
  category: LogCategory;
  title: string;
  detail: string;
  /** Engine status for this stream on this day, or null when the day was not evaluated. */
  status: DayEvaluation['status'] | 'descriptive' | null;
  /** Comparison text when the engine scored a deviation, e.g. "Above your normal of 56 bpm". */
  change: string | null;
};

export type DayLog = {
  date: DateKey;
  /** True when `date` is the read's own today. */
  isToday: boolean;
  entries: LogEntry[];
  changes: number;
};

const CATEGORY: Record<HealthMetricKey, LogCategory> = {
  sleepSession: 'sleep',
  steps: 'movement',
  restingHeartRate: 'body',
  heartRate: 'body',
  hrvRmssd: 'body',
  respiratoryRate: 'body',
  skinTemperature: 'body',
};

const TITLE: Partial<Record<MeasurementBasis, string>> = {
  resting_bpm: 'Resting heart rate',
  rmssd_ms: 'Heart rate variability',
  breaths_per_min: 'Respiratory rate',
  skin_temp_delta_c: 'Skin temperature',
};

const pad = (n: number) => String(n).padStart(2, '0');

/** "7h 12m" from minutes. */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${pad(m % 60)}m` : `${m}m`;
}

/** HH:MM in the reading's own offset, or the phone's zone when it has none. */
function clock(iso: string, offsetSeconds: number | null): string {
  const ms = Date.parse(iso);
  if (offsetSeconds !== null && Number.isFinite(offsetSeconds)) {
    const d = new Date(ms + offsetSeconds * 1000);
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Same day assignment as the engine (daily.ts): sleep belongs to the day it ends on. */
export function dayOf(r: NormalizedReading): DateKey | null {
  return localDateOf(r.metric === 'sleepSession' ? r.end : r.start, r.zoneOffsetSeconds)?.date ?? null;
}

/** A reading's moment, never later than the read itself: today's step total is "so far". */
function momentOf(r: NormalizedReading, readAt: string): string {
  const at = r.metric === 'sleepSession' ? r.end : r.end || r.start;
  return Date.parse(at) > Date.parse(readAt) ? readAt : at;
}

function readingsOn(read: HealthReadReport, metric: HealthMetricKey, date: DateKey): NormalizedReading[] {
  return read.metrics[metric].readings.filter((r) => r.provenance !== 'synthetic' && dayOf(r) === date);
}

function latest(readings: readonly NormalizedReading[], readAt: string): NormalizedReading | null {
  let best: NormalizedReading | null = null;
  for (const r of readings) if (!best || Date.parse(momentOf(r, readAt)) > Date.parse(momentOf(best, readAt))) best = r;
  return best;
}

function statusOf(s: StreamAnalysis, date: DateKey): LogEntry['status'] {
  if (!s.stream.baselineEligible) return 'descriptive';
  return s.evaluation.find((e) => e.date === date)?.status ?? null;
}

function changeOf(analysis: IntelligenceReport, s: StreamAnalysis, date: DateKey): string | null {
  const d = analysis.deviations.find((x) => x.streamId === s.stream.id && x.date === date);
  if (!d) return null;
  const normal = d.basis === 'sleep_session_min' || d.basis === 'sleep_asleep_min' ? duration(d.baselineMedian) : valueText(d.basis, d.baselineMedian);
  return `${d.direction === 'above' ? 'Above' : 'Below'} your normal of ${normal}`;
}

function streamFor(analysis: IntelligenceReport, metric: HealthMetricKey, basis: MeasurementBasis): StreamAnalysis | undefined {
  return analysis.streams.find((s) => s.stream.metric === metric && s.stream.basis === basis);
}

function dayValue(s: StreamAnalysis | undefined, date: DateKey): number | null {
  return s?.stream.days.find((d) => d.date === date)?.value ?? null;
}

function sleepDetail(r: NormalizedReading, asleep: number | null): string {
  const d = r.detail ?? {};
  const parts: string[] = [];
  if (asleep !== null) parts.push(`${duration(asleep)} asleep`);
  if (typeof d.deep === 'number') parts.push(`${duration(d.deep)} deep`);
  if (typeof d.rem === 'number') parts.push(`${duration(d.rem)} REM`);
  if (typeof d.awake === 'number') parts.push(`${duration(d.awake)} awake`);
  if (!parts.length) parts.push(`${clock(r.start, r.zoneOffsetSeconds)}–${clock(r.end, r.zoneOffsetSeconds)}`);
  return parts.join(' · ');
}

/** Dates that have at least one row, newest first. */
export function logDates(live: LiveResult | null): DateKey[] {
  if (!live?.read || !live.analysis) return [];
  const dates = new Set<DateKey>();
  for (const s of live.analysis.streams) for (const d of s.stream.days) dates.add(d.date);
  return [...dates].sort().reverse();
}

/**
 * The log for one local day. Defaults to the read's today, falling back to the most recent day
 * with any reading (before this morning's sleep has synced, today is empty).
 */
export function dayLog(live: LiveResult | null, date?: DateKey): DayLog | null {
  if (!live?.read || !live.analysis) return null;
  const { read, analysis } = live;
  const readAt = read.readAt;
  const dates = logDates(live);
  const day = date ?? (dates.includes(analysis.today) ? analysis.today : dates[0] ?? analysis.today);
  const entries: LogEntry[] = [];

  // Sleep: one row per session stream, timed at wake-up.
  const session = streamFor(analysis, 'sleepSession', 'sleep_session_min');
  const asleepStream = streamFor(analysis, 'sleepSession', 'sleep_asleep_min');
  const sessionMin = dayValue(session, day);
  const asleepMin = dayValue(asleepStream, day);
  const lastSleep = latest(readingsOn(read, 'sleepSession', day), readAt);
  if (session && sessionMin !== null && lastSleep) {
    entries.push({
      id: `sleep-${day}`,
      at: lastSleep.end,
      time: clock(lastSleep.end, lastSleep.zoneOffsetSeconds),
      metric: 'sleepSession',
      category: 'sleep',
      title: `Woke up after ${duration(sessionMin)}`,
      detail: sleepDetail(lastSleep, asleepMin),
      status: statusOf(session, day),
      change: changeOf(analysis, session, day),
    });
  }

  // Overnight and daily single values: the engine's day value, timed at the latest reading.
  for (const s of analysis.streams) {
    const title = TITLE[s.stream.basis];
    if (!title) continue;
    const value = dayValue(s, day);
    const r = latest(readingsOn(read, s.stream.metric, day), readAt);
    if (value === null || !r) continue;
    const at = momentOf(r, readAt);
    entries.push({
      id: `${s.stream.id}-${day}`,
      at,
      time: clock(at, r.zoneOffsetSeconds),
      metric: s.stream.metric,
      category: CATEGORY[s.stream.metric],
      title,
      detail: [valueText(s.stream.basis, value), s.stream.device?.model].filter(Boolean).join(' · '),
      status: statusOf(s, day),
      change: changeOf(analysis, s, day),
    });
  }

  // Steps: the source's daily total, never re-summed from records.
  const steps = streamFor(analysis, 'steps', 'daily_steps');
  const stepCount = dayValue(steps, day);
  if (steps && stepCount !== null) {
    // Today is still being counted, so it is "so far" at the read time; a past day is its total
    // and sorts last.
    const soFar = day === analysis.today;
    const r = latest(readingsOn(read, 'steps', day), readAt);
    const at = soFar ? readAt : r ? momentOf(r, readAt) : readAt;
    entries.push({
      id: `steps-${day}`,
      at,
      time: soFar ? clock(readAt, r?.zoneOffsetSeconds ?? null) : 'Total',
      metric: 'steps',
      category: 'movement',
      title: soFar ? 'Steps so far' : 'Steps for the day',
      detail: valueText('daily_steps', stepCount),
      status: statusOf(steps, day),
      change: changeOf(analysis, steps, day),
    });
  }

  // Heart rate is descriptive only: how much the source recorded, and its last sample.
  const hr = readingsOn(read, 'heartRate', day);
  const lastHr = latest(hr, readAt);
  if (lastHr) {
    const samples = hr.reduce((n, r) => n + (typeof r.detail?.samples === 'number' ? r.detail.samples : 0), 0);
    const last = typeof lastHr.detail?.lastSampleBpm === 'number' ? lastHr.detail.lastSampleBpm : null;
    const at = momentOf(lastHr, readAt);
    entries.push({
      id: `hr-${day}`,
      at,
      time: clock(at, lastHr.zoneOffsetSeconds),
      metric: 'heartRate',
      category: 'body',
      title: last !== null ? `Heart rate ${Math.round(last)} bpm` : 'Heart rate recorded',
      detail: `${samples} samples across ${hr.length} series · descriptive only`,
      status: 'descriptive',
      change: null,
    });
  }

  entries.sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : Date.parse(a.at) - Date.parse(b.at)));

  return {
    date: day,
    isToday: day === analysis.today,
    entries,
    changes: entries.filter((e) => e.change).length,
  };
}

// ------------------------------------------------------------------ ranges

/** A stream averaged over a range. Heart rate is descriptive only and has no daily value. */
const AVERAGED: { metric: HealthMetricKey; basis: MeasurementBasis; title: string }[] = [
  { metric: 'sleepSession', basis: 'sleep_session_min', title: 'Sleep' },
  { metric: 'sleepSession', basis: 'sleep_asleep_min', title: 'Time asleep' },
  { metric: 'steps', basis: 'daily_steps', title: 'Steps' },
  { metric: 'restingHeartRate', basis: 'resting_bpm', title: 'Resting heart rate' },
  { metric: 'hrvRmssd', basis: 'rmssd_ms', title: 'Heart rate variability' },
  { metric: 'respiratoryRate', basis: 'breaths_per_min', title: 'Respiratory rate' },
  { metric: 'skinTemperature', basis: 'skin_temp_delta_c', title: 'Skin temperature' },
];

export type RangeAverage = {
  id: string;
  metric: HealthMetricKey;
  title: string;
  /** Mean of the engine's daily values in the range, formatted. */
  value: string;
  /** Days in the range that had a value for this stream. */
  days: number;
  /** Lowest and highest daily value, formatted. */
  low: string;
  high: string;
  /** Days in the range the engine scored this stream away from your normal. */
  changes: number;
};

export type RangeLog = {
  from: DateKey;
  to: DateKey;
  /** Days in the range with at least one value. */
  daysWithData: number;
  averages: RangeAverage[];
  changes: number;
};

function rangeText(basis: MeasurementBasis, v: number): string {
  if (basis === 'sleep_session_min' || basis === 'sleep_asleep_min') return duration(v);
  if (basis === 'daily_steps') return `${Math.round(v).toLocaleString()} steps`;
  return valueText(basis, v, true);
}

/** `days` back from `to`, inclusive: lastDays('2026-12-02', 7) starts on 2026-11-26. */
export function rangeStart(to: DateKey, days: number): DateKey {
  const d = new Date(`${to}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (days - 1));
  return d.toISOString().slice(0, 10);
}

/**
 * Averages of each stream's daily values from `from` to `to` (inclusive, either order). Today's
 * steps are still being counted, so they are left out of the step average.
 */
export function rangeLog(live: LiveResult | null, from: DateKey, to: DateKey): RangeLog | null {
  if (!live?.read || !live.analysis) return null;
  const { analysis } = live;
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  const inRange = (d: DateKey) => d >= lo && d <= hi;
  const covered = new Set<DateKey>();
  const averages: RangeAverage[] = [];
  for (const a of AVERAGED) {
    const s = streamFor(analysis, a.metric, a.basis);
    if (!s) continue;
    const values: number[] = [];
    for (const d of s.stream.days) {
      if (d.value === null || !inRange(d.date) || (a.basis === 'daily_steps' && d.date === analysis.today)) continue;
      covered.add(d.date);
      values.push(d.value);
    }
    if (!values.length) continue;
    const mean = values.reduce((n, v) => n + v, 0) / values.length;
    averages.push({
      id: s.stream.id,
      metric: a.metric,
      title: a.title,
      value: rangeText(a.basis, mean),
      days: values.length,
      low: rangeText(a.basis, Math.min(...values)),
      high: rangeText(a.basis, Math.max(...values)),
      changes: analysis.deviations.filter((x) => x.streamId === s.stream.id && inRange(x.date)).length,
    });
  }
  return {
    from: lo,
    to: hi,
    daysWithData: covered.size,
    averages,
    changes: averages.reduce((n, a) => n + a.changes, 0),
  };
}
