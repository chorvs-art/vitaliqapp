/**
 * Deterministic on-device analysis: personal baselines, modified Z-score deviations, persistence
 * and same-day co-occurrence. Pure functions; no React, no native calls, no network, no storage.
 *
 * Statistical heuristics for a prototype, not medical thresholds. Wording never says diagnosed,
 * abnormal or disease, and co-occurrence describes timing only, never cause.
 */
import {
  HEALTH_METRIC_INFO,
  HEALTH_METRICS,
  type DailySteps,
  type HealthMetricKey,
  type HealthReadReport,
  type NormalizedReading,
} from '../health-data.types';
import { INTELLIGENCE_CONFIG, type IntelligenceConfig } from './config';
import { buildDailyObservations } from './daily';
import { addDays, deviceDateKey, mad, median, modifiedZScore } from './stats';
import type {
  Baseline,
  CoOccurrence,
  DateKey,
  DayEvaluation,
  Deviation,
  Direction,
  IntelligenceReport,
  MetricAvailability,
  ObservationStream,
  Persistence,
  StreamAnalysis,
} from './types';

export type AnalysisInput = {
  readings: readonly NormalizedReading[];
  dailySteps: readonly DailySteps[] | null;
  /** The current local date. Only days before it are complete, so today is never evaluated. */
  today: DateKey;
  /** Metrics whose read stopped at the page limit, so recent days may be missing. */
  truncated?: readonly HealthMetricKey[];
};

const NOT_MEDICAL = 'A statistical comparison with your own history, not a medical assessment.';

export const fmt = (n: number) => (Number.isInteger(n) ? String(n) : Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2));

export function computeBaseline(
  stream: ObservationStream,
  window: { start: DateKey; end: DateKey },
  config: IntelligenceConfig = INTELLIGENCE_CONFIG,
): Baseline {
  const base = {
    streamId: stream.id,
    metric: stream.metric,
    basis: stream.basis,
    unit: stream.unit,
    requiredDays: config.minBaselineDays,
    window,
  };
  if (!stream.baselineEligible) {
    return { ...base, status: 'not_baseline_eligible', median: null, mad: null, validDays: 0, observedRange: null, reason: stream.ineligibleReason };
  }
  // Evaluation days are after window.end, so they never enter their own baseline.
  const days = stream.days.filter((d) => d.date >= window.start && d.date <= window.end && d.value !== null);
  const values = days.map((d) => d.value as number);
  const observedRange = days.length ? { first: days[0].date, last: days[days.length - 1].date } : null;
  if (days.length < config.minBaselineDays) {
    return {
      ...base,
      status: 'insufficient_data',
      median: null,
      mad: null,
      validDays: days.length,
      observedRange,
      reason: `${days.length} of the ${config.minBaselineDays} days needed have a valid observation between ${window.start} and ${window.end}. No baseline is formed until there are enough.`,
    };
  }
  const m = median(values) as number;
  const v = mad(values) as number;
  if (!(v > 0)) {
    return {
      ...base,
      status: 'unscorable_baseline',
      median: m,
      mad: v,
      validDays: days.length,
      observedRange,
      reason:
        'The median absolute deviation is 0: at least half of the baseline days have the same value. Deviations cannot be scored robustly, so none are reported.',
    };
  }
  return { ...base, status: 'baseline_ready', median: m, mad: v, validDays: days.length, observedRange, reason: null };
}

export function evaluateDays(
  stream: ObservationStream,
  baseline: Baseline,
  dates: readonly DateKey[],
  config: IntelligenceConfig = INTELLIGENCE_CONFIG,
): DayEvaluation[] {
  return dates.map((date) => {
    const obs = stream.days.find((d) => d.date === date);
    const observed = obs?.value ?? null;
    const none = { date, observed, difference: null, direction: null, modifiedZ: null };
    // A day with no observation is missing. It is never counted as normal.
    if (observed === null) return { ...none, status: 'missing' };
    if (baseline.status !== 'baseline_ready' || baseline.median === null) return { ...none, status: 'not_scored' };
    const z = modifiedZScore(observed, baseline.median, baseline.mad, config.modifiedZConstant);
    if (z === null) return { ...none, status: 'not_scored' };
    const difference = observed - baseline.median;
    const direction: Direction | null = difference > 0 ? 'above' : difference < 0 ? 'below' : null;
    return {
      date,
      observed,
      difference,
      direction,
      modifiedZ: z,
      status: Math.abs(z) >= config.modifiedZThreshold && direction ? 'deviation' : 'within_baseline',
    };
  });
}

function deviationOf(stream: ObservationStream, baseline: Baseline, e: DayEvaluation, config: IntelligenceConfig): Deviation {
  const observed = e.observed as number;
  const med = baseline.median as number;
  const difference = e.difference as number;
  const direction = e.direction as Direction;
  const z = e.modifiedZ as number;
  const from = baseline.observedRange ? `${baseline.observedRange.first} to ${baseline.observedRange.last}` : '';
  return {
    streamId: stream.id,
    metric: stream.metric,
    basis: stream.basis,
    label: stream.label,
    unit: stream.unit,
    date: e.date,
    observed,
    baselineMedian: med,
    mad: baseline.mad as number,
    difference,
    direction,
    modifiedZ: z,
    provenance: stream.provenance,
    origins: stream.origins,
    device: stream.device,
    explanation:
      `${stream.label} on ${e.date} was ${fmt(observed)} ${stream.unit}, ${fmt(Math.abs(difference))} ${stream.unit} ${direction} ` +
      `the median of ${fmt(med)} ${stream.unit} from ${baseline.validDays} days (${from}). ` +
      `Modified Z-score ${z.toFixed(2)}; flagged at |${config.modifiedZThreshold}| or more. ${NOT_MEDICAL}`,
  };
}

export function classifyPersistence(
  stream: ObservationStream,
  baseline: Baseline,
  evaluation: readonly DayEvaluation[],
  config: IntelligenceConfig = INTELLIGENCE_CONFIG,
): Persistence {
  const observed = evaluation.filter((e) => e.status !== 'missing');
  const missingDays = evaluation.length - observed.length;
  const base = { streamId: stream.id, metric: stream.metric, observedDays: observed.length, missingDays, evaluationDays: evaluation.length };
  if (baseline.status !== 'baseline_ready') {
    return { ...base, classification: 'not_scored', direction: null, dates: [], explanation: 'No usable baseline, so the recent days are not scored.' };
  }
  const devs = evaluation.filter((e) => e.status === 'deviation');
  const above = devs.filter((e) => e.direction === 'above');
  const below = devs.filter((e) => e.direction === 'below');
  const same = above.length >= below.length ? above : below;
  const dir: Direction | null = same.length ? (same === above ? 'above' : 'below') : null;
  const gap = missingDays ? ` ${missingDays} of ${evaluation.length} days had no observation and are not counted as normal.` : '';
  if (same.length >= config.persistenceMinDays) {
    return {
      ...base,
      classification: 'repeated',
      direction: dir,
      dates: same.map((e) => e.date),
      explanation: `${dir === 'above' ? 'Above' : 'Below'} the personal baseline on ${same.length} of the last ${evaluation.length} complete days (${same.map((e) => e.date).join(', ')}).${gap}`,
    };
  }
  if (observed.length < config.persistenceMinDays) {
    return {
      ...base,
      classification: 'insufficient_observations',
      direction: dir,
      dates: devs.map((e) => e.date),
      explanation: `Only ${observed.length} of the last ${evaluation.length} complete days have an observation, fewer than the ${config.persistenceMinDays} needed to judge persistence.${gap}`,
    };
  }
  if (above.length && below.length) {
    return {
      ...base,
      classification: 'mixed_directions',
      direction: null,
      dates: devs.map((e) => e.date),
      explanation: `Deviations in opposite directions (${devs.map((e) => `${e.date} ${e.direction}`).join(', ')}); not a repeated change.${gap}`,
    };
  }
  if (devs.length === 1) {
    return {
      ...base,
      classification: 'single_day',
      direction: dir,
      dates: [devs[0].date],
      explanation: `${dir === 'above' ? 'Above' : 'Below'} the personal baseline on one day only (${devs[0].date}).${gap}`,
    };
  }
  return { ...base, classification: 'no_deviation', direction: null, dates: [], explanation: `No deviation on the observed days.${gap}` };
}

/** Subsets of the dates with at least `min` members, largest first. */
function dateSubsets(dates: readonly DateKey[], min: number): DateKey[][] {
  const out: DateKey[][] = [];
  for (let mask = 1; mask < 1 << dates.length; mask++) {
    const s = dates.filter((_, i) => mask & (1 << i));
    if (s.length >= min) out.push(s);
  }
  return out.sort((a, b) => b.length - a.length);
}

/**
 * Same-date deviations in at least two distinct metrics. A repeated co-occurrence is the same
 * metrics deviating in the same directions on at least two evaluation days. Two sleep bases count
 * as one metric. The wording describes timing only.
 */
export function detectCoOccurrences(
  deviations: readonly Deviation[],
  evaluationDates: readonly DateKey[],
  config: IntelligenceConfig = INTELLIGENCE_CONFIG,
): CoOccurrence[] {
  // Signature of a date: the set of "basis:direction" keys that deviated that day.
  const sig = new Map<DateKey, Map<string, Deviation[]>>();
  for (const d of deviations) {
    const m = sig.get(d.date) ?? new Map<string, Deviation[]>();
    const k = `${d.basis}:${d.direction}`;
    m.set(k, [...(m.get(k) ?? []), d]);
    sig.set(d.date, m);
  }
  const distinctMetrics = (keys: Iterable<string>, date: DateKey) => {
    const ms = new Set<HealthMetricKey>();
    for (const k of keys) for (const d of sig.get(date)?.get(k) ?? []) ms.add(d.metric);
    return ms;
  };

  const build = (kind: CoOccurrence['kind'], dates: DateKey[], keys: string[]): CoOccurrence => {
    const members = dates.flatMap((date) =>
      keys.flatMap((k) =>
        (sig.get(date)?.get(k) ?? []).map((d) => ({
          date,
          streamId: d.streamId,
          metric: d.metric,
          basis: d.basis,
          label: d.label,
          unit: d.unit,
          observed: d.observed,
          baselineMedian: d.baselineMedian,
          difference: d.difference,
          direction: d.direction,
          modifiedZ: d.modifiedZ,
        })),
      ),
    );
    const phrases = keys.map((k) => {
      const first = members.find((m) => `${m.basis}:${m.direction}` === k);
      return first ? `${first.label} was ${first.direction} its personal baseline` : k;
    });
    const joined = phrases.length === 2 ? phrases.join(' while ') : `${phrases.slice(0, -1).join(', ')}, and ${phrases[phrases.length - 1]}`;
    return {
      kind,
      dates,
      metrics: [...new Set(members.map((m) => m.metric))],
      members,
      explanation:
        `${joined} on ${dates.length === 1 ? 'the same date' : 'the same dates'} (${dates.join(', ')}). ` +
        'This describes timing only. It does not show that one change caused another, and it is not a medical assessment.',
    };
  };

  const repeated: { dates: DateKey[]; keys: string[] }[] = [];
  for (const subset of dateSubsets(evaluationDates, config.coOccurrenceRepeatMinDays)) {
    const sets = subset.map((d) => new Set(sig.get(d)?.keys() ?? []));
    const shared = [...sets[0]].filter((k) => sets.every((s) => s.has(k)));
    if (shared.length < 2) continue;
    if (subset.some((d) => distinctMetrics(shared, d).size < config.coOccurrenceMinMetrics)) continue;
    const covered = repeated.some((r) => subset.every((d) => r.dates.includes(d)) && shared.every((k) => r.keys.includes(k)));
    if (!covered) repeated.push({ dates: subset, keys: shared.sort() });
  }

  const singles: CoOccurrence[] = [];
  for (const date of evaluationDates) {
    const keys = [...(sig.get(date)?.keys() ?? [])].sort();
    if (distinctMetrics(keys, date).size < config.coOccurrenceMinMetrics) continue;
    if (repeated.some((r) => r.dates.includes(date) && keys.every((k) => r.keys.includes(k)))) continue;
    singles.push(build('single_day', [date], keys));
  }

  return [...repeated.map((r) => build('repeated', r.dates, r.keys)), ...singles];
}

export function analyzeHealth(input: AnalysisInput, config: IntelligenceConfig = INTELLIGENCE_CONFIG): IntelligenceReport {
  const { streams, exclusions } = buildDailyObservations(input.readings, input.dailySteps, config);
  const evaluationDates = Array.from({ length: config.evaluationDays }, (_, i) => addDays(input.today, i - config.evaluationDays));
  const baselineWindow = {
    start: addDays(evaluationDates[0], -config.baselineDays),
    end: addDays(evaluationDates[0], -1),
  };

  const analyses: StreamAnalysis[] = streams.map((stream) => {
    const baseline = computeBaseline(stream, baselineWindow, config);
    const evaluation = evaluateDays(stream, baseline, evaluationDates, config);
    return { stream, baseline, evaluation, persistence: classifyPersistence(stream, baseline, evaluation, config) };
  });

  const deviations = analyses.flatMap((a) =>
    a.evaluation.filter((e) => e.status === 'deviation').map((e) => deviationOf(a.stream, a.baseline, e, config)),
  );

  const availability: MetricAvailability[] = HEALTH_METRICS.map((metric) => {
    const mine = analyses.filter((a) => a.stream.metric === metric);
    const eligible = mine.filter((a) => a.stream.baselineEligible);
    const notes: string[] = [];
    const sources = new Set(eligible.map((a) => a.stream.id.split('|').slice(1).join('|')));
    if (sources.size > 1) notes.push(`${sources.size} sources are analysed separately and are not merged into one baseline.`);
    if (input.truncated?.includes(metric)) notes.push('The read stopped at the page limit, so the most recent days may be missing.');
    if (metric === 'heartRate') notes.push('Descriptive only. Resting heart rate is never derived from these series.');
    if (metric === 'steps') notes.push('Daily totals from Health Connect aggregation. Raw step records are not summed.');
    if (metric === 'sleepSession') notes.push('Session length and stage-derived time asleep are separate streams and baselines.');
    if (metric === 'skinTemperature') notes.push('Values are changes from the device baseline, not body temperature.');
    return {
      metric,
      readings:
        metric === 'steps'
          ? (input.dailySteps?.filter((d) => d.count !== null).length ?? 0)
          : input.readings.filter((r) => r.metric === metric).length,
      streams: mine.length,
      eligibleStreams: eligible.length,
      notes,
    };
  });

  return {
    today: input.today,
    evaluationDates,
    baselineWindow,
    availability,
    streams: analyses,
    deviations,
    coOccurrences: detectCoOccurrences(deviations, evaluationDates, config),
    exclusions,
  };
}

/** Runs the analysis on a Task 02 read. "Today" is the device's current local date. */
export function analyzeReadReport(report: HealthReadReport, now: Date = new Date()): IntelligenceReport {
  const readings = HEALTH_METRICS.flatMap((m) => report.metrics[m].readings);
  const truncated = HEALTH_METRICS.filter((m) => report.metrics[m].truncated);
  return analyzeHealth({ readings, dailySteps: report.dailySteps, today: deviceDateKey(now), truncated });
}

export const metricLabel = (m: HealthMetricKey) => HEALTH_METRIC_INFO[m].label;
