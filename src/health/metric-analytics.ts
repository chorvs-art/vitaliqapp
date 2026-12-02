/**
 * What the Metrics sheet charts for one stream, picked by data type:
 * - steps: a running total through today, and daily totals as bars against your usual;
 * - heart rate (descriptive): today's readings as a time series, and samples per day;
 * - sleep: nights as bars against your usual, and the last night's stages when the source sends them;
 * - resting heart rate, HRV, respiratory rate: daily values as a line inside your usual band;
 * - skin temperature: daily change from the device's usual, as bars above and below zero.
 *
 * Everything comes from the live read and the engine's report. Nothing is estimated: a day with
 * no value is a gap, not a zero. Pure and free of React so it can run in Node.
 */
import { dayOf } from './day-log';
import type { HealthMetricKey } from './health-data.types';
import { INTELLIGENCE_CONFIG } from './intelligence/config';
import type { DateKey, MeasurementBasis, StreamAnalysis } from './intelligence/types';
import type { LiveResult } from './pipeline';

export type ChartKind = 'bars' | 'band-line' | 'diverging';
export type TimePoint = { at: number; value: number };
export type DayPoint = { date: DateKey; value: number | null; deviation: boolean };
export type SleepStages = { deep: number; rem: number; light: number; awake: number };

export function chartKind(basis: MeasurementBasis): ChartKind {
  if (basis === 'skin_temp_delta_c') return 'diverging';
  if (basis === 'resting_bpm' || basis === 'rmssd_ms' || basis === 'breaths_per_min') return 'band-line';
  return 'bars';
}

/** Metrics that change through the day, so today gets its own time series. */
export function hasToday(basis: MeasurementBasis): boolean {
  return basis === 'daily_steps' || basis === 'hr_series';
}

/** Daily values for the chart, oldest first, with the engine's deviations marked. hr_series charts samples per day. */
export function dayPoints(a: StreamAnalysis, days = 30): DayPoint[] {
  const flagged = new Set(a.evaluation.filter((e) => e.status === 'deviation').map((e) => e.date));
  return a.stream.days.slice(-days).map((d) => ({
    date: d.date,
    value: a.stream.basis === 'hr_series' ? (typeof d.detail?.samples === 'number' ? d.detail.samples : null) : d.value,
    deviation: flagged.has(d.date),
  }));
}

/**
 * The engine's "usual" range in the metric's own units: the values whose modified Z stays inside
 * the threshold. Null until the baseline is ready.
 */
export function usualBand(a: StreamAnalysis): { low: number; high: number; median: number } | null {
  const { median, mad, status } = a.baseline;
  if (status !== 'baseline_ready' || median === null || mad === null || mad <= 0) return null;
  const half = (INTELLIGENCE_CONFIG.modifiedZThreshold * mad) / INTELLIGENCE_CONFIG.modifiedZConstant;
  return { low: median - half, high: median + half, median };
}

const METRIC_OF: Partial<Record<MeasurementBasis, HealthMetricKey>> = { daily_steps: 'steps', hr_series: 'heartRate' };

/**
 * Today's readings as points in time. Steps become a running total of the source's records; heart
 * rate is each series' last sample. Readings the source marks synthetic are left out.
 */
export function todayPoints(live: LiveResult | null, basis: MeasurementBasis): TimePoint[] {
  const metric = METRIC_OF[basis];
  const today = live?.analysis?.today;
  if (!metric || !today || !live?.read) return [];
  const readAt = Date.parse(live.read.readAt);
  const rows = live.read.metrics[metric].readings
    .filter((r) => r.provenance !== 'synthetic' && dayOf(r) === today)
    .map((r) => ({ at: Math.min(Date.parse(r.end || r.start), readAt), r }))
    .filter((x) => Number.isFinite(x.at))
    .sort((x, y) => x.at - y.at);
  if (basis === 'hr_series') {
    return rows.flatMap(({ at, r }) => (typeof r.detail?.lastSampleBpm === 'number' ? [{ at, value: r.detail.lastSampleBpm }] : []));
  }
  let total = 0;
  return rows.flatMap(({ at, r }) => {
    if (r.value === null) return [];
    total += r.value;
    return [{ at, value: total }];
  });
}

/**
 * Today's value at each read while the app is open. The band reports a running step total each
 * time it is collected, so these points draw the curve its single daily record cannot.
 * In memory only, at most one point a minute per stream, cleared when the day changes.
 */
const sessions = new Map<string, { date: DateKey; points: TimePoint[] }>();

export function recordToday(live: LiveResult | null, a: StreamAnalysis): void {
  const today = live?.analysis?.today;
  if (!today || !live?.read || !hasToday(a.stream.basis)) return;
  const day = a.stream.days.find((d) => d.date === today);
  const value =
    a.stream.basis === 'hr_series'
      ? todayPoints(live, 'hr_series').at(-1)?.value ?? null
      : (day?.value ?? null);
  if (value === null) return;
  const at = Date.parse(live.read.readAt);
  let s = sessions.get(a.stream.id);
  if (!s || s.date !== today) sessions.set(a.stream.id, (s = { date: today, points: [] }));
  const last = s.points.at(-1);
  if (last && Math.floor(last.at / 60000) === Math.floor(at / 60000)) last.value = value;
  else if (!last || at > last.at) s.points.push({ at, value });
}

/** Today's series: the source's own timed records, joined with the values collected this session. */
export function todaySeries(live: LiveResult | null, a: StreamAnalysis): TimePoint[] {
  const fromRecords = todayPoints(live, a.stream.basis);
  const today = live?.analysis?.today;
  const s = sessions.get(a.stream.id);
  const collected = s && s.date === today ? s.points : [];
  // Collected totals already include every record, so for steps they win wherever they exist.
  const firstCollected = collected[0]?.at ?? Infinity;
  const merged = [...fromRecords.filter((p) => a.stream.basis === 'hr_series' || p.at < firstCollected), ...collected];
  merged.sort((x, y) => x.at - y.at);
  return merged.filter((p, i) => i === 0 || p.at !== merged[i - 1].at);
}

/** The latest night's stages, when the source sent them (the band does; Health Connect totals may not). */
export function lastNightStages(live: LiveResult | null, a: StreamAnalysis): { date: DateKey; stages: SleepStages } | null {
  if (a.stream.metric !== 'sleepSession' || !live?.read) return null;
  const last = [...a.stream.days].reverse().find((d) => d.value !== null);
  if (!last) return null;
  const night = live.read.metrics.sleepSession.readings
    .filter((r) => r.provenance !== 'synthetic' && dayOf(r) === last.date)
    .sort((x, y) => Date.parse(y.end) - Date.parse(x.end))[0];
  const d = night?.detail;
  const n = (k: string) => (typeof d?.[k] === 'number' ? (d[k] as number) : null);
  const [deep, rem, light, awake] = [n('deep'), n('rem'), n('light'), n('awake')];
  if (deep === null || rem === null || light === null || awake === null) return null;
  return { date: last.date, stages: { deep, rem, light, awake } };
}
