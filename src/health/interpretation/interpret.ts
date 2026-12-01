/**
 * Evidence-grounded interpretation of Task 03 results. Deterministic templates only: no LLM,
 * no network, no React, no native calls. Nothing is recalculated here: every number shown comes
 * from the IntelligenceReport (baselines, deviations, persistence, co-occurrences), and each
 * interpretation keeps a reference to the objects it explains.
 *
 * A future optional LLM could rephrase these structured results, but nothing here depends on one.
 */
import {
  HEALTH_METRIC_INFO,
  HEALTH_METRICS,
  type HealthMetricKey,
  type HealthReadReport,
  type PermissionReport,
  type PermissionState,
} from '../health-data.types';
import { fmt } from '../intelligence/analyze';
import { INTELLIGENCE_CONFIG } from '../intelligence/config';
import type {
  CoOccurrence,
  Deviation,
  Direction,
  IntelligenceReport,
  MeasurementBasis,
  ObservationStream,
  Persistence,
  StreamAnalysis,
  StreamProvenance,
} from '../intelligence/types';
import { BASIS_CONTEXT, CO_OCCURRENCE_LIMITATIONS, GENERAL_NOTES, type EvidenceStatement } from './metric-context';
import type { ReferenceId } from './references';
import { checkText, validateInterpretation } from './safety';
import type { DataQualityWarning, Interpretation, InterpretationReport, SourceContext } from './types';

/** Read-level facts the analysis does not carry: permissions and pagination limits. */
export type DataContext = {
  truncated?: readonly HealthMetricKey[];
  permissions?: Record<HealthMetricKey, PermissionState> | null;
};

export function dataContextFromRead(report: HealthReadReport, permissions: PermissionReport | null): DataContext {
  return {
    truncated: HEALTH_METRICS.filter((m) => report.metrics[m].truncated),
    permissions: permissions?.states ?? null,
  };
}

const PROVENANCE_LABEL: Record<StreamProvenance, string> = {
  wearable: 'Wearable (the record metadata says a wearable recorded it)',
  unknown: 'Unknown source (not confirmed to be a wearable)',
  phone: "This phone's built-in step counter (not a wearable)",
  manual: 'Manual entry',
  synthetic: 'Synthetic test data',
  aggregate: 'Health Connect daily total across apps',
};

/** A value in the representation it was recorded in. */
export function valueText(basis: MeasurementBasis, v: number): string {
  switch (basis) {
    case 'skin_temp_delta_c':
      return `${v > 0 ? '+' : ''}${v.toFixed(2)} °C from the device baseline`;
    case 'sleep_session_min':
    case 'sleep_asleep_min':
      return `${Math.round(v)} min`;
    case 'daily_steps':
      return `${Math.round(v)} steps`;
    case 'rmssd_ms':
      return `${fmt(v)} ms RMSSD`;
    case 'breaths_per_min':
      return `${fmt(v)} breaths/min`;
    default:
      return `${fmt(v)} bpm`;
  }
}

function differenceText(basis: MeasurementBasis, d: number): string {
  const sign = d > 0 ? '+' : d < 0 ? '−' : '';
  const a = Math.abs(d);
  if (basis === 'skin_temp_delta_c') return `${sign}${a.toFixed(2)} °C`;
  return `${sign}${valueText(basis, a)}`;
}

function sourceOf(s: ObservationStream): SourceContext {
  return {
    provenance: s.provenance,
    provenanceLabel: PROVENANCE_LABEL[s.provenance],
    origins: s.origins,
    device: s.device
      ? [s.device.typeLabel, s.device.manufacturer, s.device.model].filter(Boolean).join(' ')
      : s.provenance === 'aggregate'
        ? 'Several apps (aggregate)'
        : 'Device not given',
    location: s.location,
  };
}

const dateList = (dates: readonly string[]) => dates.join(', ');
const label = (m: HealthMetricKey) => HEALTH_METRIC_INFO[m].label;

export function persistenceText(p: Persistence): string {
  const n = p.evaluationDays;
  const gap = p.missingDays
    ? ` ${p.missingDays} of the ${n} evaluated days had no observation; missing days are not treated as normal.`
    : '';
  switch (p.classification) {
    case 'repeated':
      return `Repeated: ${p.direction} the personal baseline on ${p.dates.length} of the last ${n} complete days (${dateList(p.dates)}).${gap}`;
    case 'single_day':
      return `Single day: ${p.direction} the personal baseline on one of the last ${n} complete days (${dateList(p.dates)}).${gap}`;
    case 'mixed_directions':
      return `Mixed directions: deviations above and below the baseline on different days (${dateList(p.dates)}), so this is not treated as a repeated change.${gap}`;
    case 'no_deviation':
      return `No deviation was detected on the ${p.observedDays} evaluated days that had observations.${gap}`;
    case 'insufficient_observations':
      return `Insufficient observations: only ${p.observedDays} of the last ${n} complete days had an observation, so persistence cannot be judged.${gap}`;
    default:
      return 'Not scored: there is no usable baseline, so the recent days were not compared.';
  }
}

function contextFor(bases: readonly MeasurementBasis[]): { evidence: EvidenceStatement[]; referenceIds: ReferenceId[] } {
  const seen = new Set<string>();
  const evidence: EvidenceStatement[] = [];
  for (const b of bases) {
    for (const e of BASIS_CONTEXT[b].evidence) {
      const key = `${e.referenceId}:${e.text}`;
      if (!seen.has(key)) {
        seen.add(key);
        evidence.push(e);
      }
    }
  }
  return { evidence, referenceIds: [...new Set(evidence.map((e) => e.referenceId))].sort() };
}

function streamWarnings(a: StreamAnalysis, report: IntelligenceReport, ctx: DataContext): DataQualityWarning[] {
  const { stream, baseline, evaluation } = a;
  const metric = stream.metric;
  const w: DataQualityWarning[] = [];
  if (stream.provenance === 'unknown') {
    w.push({
      code: 'unknown_provenance',
      metric,
      message: 'The source of these readings is unknown. They are not confirmed to come from a wearable and are analysed as their own stream.',
    });
  }
  if (!stream.device && stream.provenance !== 'aggregate') {
    w.push({ code: 'unknown_device', metric, message: 'The records do not say which device recorded them.' });
  }
  if (stream.provenance === 'aggregate') {
    w.push({
      code: 'aggregate_source',
      metric,
      message: 'Daily totals combine every app that wrote steps, with overlaps removed by Health Connect. Entries typed in by hand in other apps cannot be separated out.',
    });
  }
  const span = stream.days.filter((d) => d.date >= report.baselineWindow.start && d.date <= report.today);
  if (span.some((d) => d.dateBasis.includes('device-timezone'))) {
    w.push({
      code: 'timezone_fallback',
      metric,
      message: 'Some records had no UTC offset, so their local date was taken from this phone’s current time zone.',
    });
  }
  if (stream.baselineEligible) {
    const missing = evaluation.filter((e) => e.status === 'missing').length;
    if (missing) {
      w.push({
        code: 'missing_observations',
        metric,
        message: `${missing} of the ${evaluation.length} evaluated days had no observation. Missing days are left missing and are not treated as normal.`,
      });
    }
    if (baseline.validDays < INTELLIGENCE_CONFIG.baselineDays) {
      w.push({
        code: 'incomplete_history',
        metric,
        message: `${baseline.validDays} of the ${INTELLIGENCE_CONFIG.baselineDays} baseline days have a valid observation (at least ${baseline.requiredDays} are needed).`,
      });
    }
  }
  if (ctx.truncated?.includes(metric)) {
    w.push({
      code: 'truncated_read',
      metric,
      message: 'The read stopped at the page limit, so some records in the window, possibly the most recent, were not analysed.',
    });
  }
  return w;
}

function base(id: string, kind: Interpretation['kind'], a: StreamAnalysis | null): Omit<Interpretation, 'title' | 'summary' | 'understand'> {
  return {
    id,
    kind,
    status: 'ok',
    withheldReason: null,
    metrics: a ? [a.stream.metric] : [],
    basis: a?.stream.basis ?? null,
    whatChanged: null,
    comparison: null,
    whyShown: null,
    direction: null,
    persistenceText: null,
    dates: [],
    sources: a ? [sourceOf(a.stream)] : [],
    scientificContext: [],
    limitations: [],
    dataQuality: [],
    referenceIds: [],
    derivedFrom: {
      streamIds: a ? [a.stream.id] : [],
      baseline: a?.baseline ?? null,
      deviations: [],
      persistence: a?.persistence ?? null,
      coOccurrence: null,
    },
  };
}

const UNKNOWN_NOTE = ' The source is unknown and not confirmed to be a wearable, so this comparison carries extra uncertainty.';

function deviationItem(a: StreamAnalysis, devs: Deviation[], report: IntelligenceReport, ctx: DataContext): Interpretation {
  const s = a.stream;
  const b = a.baseline;
  const n = report.evaluationDates.length;
  const dates = devs.map((d) => d.date).sort();
  const directions = [...new Set(devs.map((d) => d.direction))];
  const direction: Direction | null = directions.length === 1 ? directions[0] : null;
  const byDir = (dir: Direction) => devs.filter((d) => d.direction === dir).map((d) => d.date);
  const changed = (['above', 'below'] as const)
    .filter((dir) => byDir(dir).length)
    .map((dir) => `${s.label} was ${dir} your personal baseline on ${dateList(byDir(dir))}.`)
    .join(' ');
  const comparison =
    devs
      .map(
        (d) =>
          `On ${d.date} the recorded value was ${valueText(s.basis, d.observed)}, compared with your historical median of ${valueText(s.basis, d.baselineMedian)} (${differenceText(s.basis, d.difference)}; modified Z-score ${d.modifiedZ.toFixed(2)}).`,
      )
      .join(' ') +
    (b.observedRange
      ? ` The baseline came from ${b.validDays} days with observations between ${b.observedRange.first} and ${b.observedRange.last}.`
      : '');
  const { evidence, referenceIds } = contextFor([s.basis]);
  return {
    ...base(`deviation:${s.id}`, 'deviation', a),
    title: direction ? `${s.label}: ${direction} personal baseline` : `${s.label}: above and below personal baseline`,
    summary: `Compared with your personal baseline, a change was observed in ${s.label} on ${dates.length} of the last ${n} complete days.`,
    whatChanged: changed,
    comparison,
    whyShown: `VITALIQ identified a statistical deviation relative to your historical pattern: the modified Z-score reached ${INTELLIGENCE_CONFIG.modifiedZThreshold} or more in absolute value. This is a statistical heuristic used by this prototype, not a medical threshold.`,
    understand: `This comparison describes a change in your recorded measurements. It does not identify the reason for that change. ${BASIS_CONTEXT[s.basis].meaning}${s.provenance === 'unknown' ? UNKNOWN_NOTE : ''}`,
    direction,
    persistenceText: persistenceText(a.persistence),
    dates,
    scientificContext: evidence,
    limitations: [...BASIS_CONTEXT[s.basis].limitations],
    dataQuality: streamWarnings(a, report, ctx),
    referenceIds,
    derivedFrom: { streamIds: [s.id], baseline: b, deviations: devs, persistence: a.persistence, coOccurrence: null },
  };
}

function statusItem(a: StreamAnalysis, report: IntelligenceReport, ctx: DataContext): Interpretation {
  const s = a.stream;
  const b = a.baseline;
  const { evidence, referenceIds } = contextFor([s.basis]);
  const shared = {
    persistenceText: s.baselineEligible ? persistenceText(a.persistence) : null,
    scientificContext: evidence,
    limitations: [...BASIS_CONTEXT[s.basis].limitations],
    dataQuality: streamWarnings(a, report, ctx),
    referenceIds,
    dates: report.evaluationDates.slice(),
  };
  const unknown = s.provenance === 'unknown' ? UNKNOWN_NOTE : '';
  const window = `${b.window.start} to ${b.window.end}`;

  if (b.status === 'not_baseline_eligible') {
    const recent = s.days.slice(-3);
    const series = recent.reduce((t, d) => t + (typeof d.detail?.series === 'number' ? d.detail.series : 0), 0);
    const samples = recent.reduce((t, d) => t + (typeof d.detail?.samples === 'number' ? d.detail.samples : 0), 0);
    return {
      ...base(`descriptive:${s.id}`, 'descriptive', a),
      ...shared,
      title: `${s.label}: descriptive only`,
      summary: 'This measurement is available for descriptive purposes but is not used to establish this type of personal baseline.',
      whatChanged: recent.length
        ? `${series} series with ${samples} samples were recorded across the ${recent.length} most recent days that had data (${dateList(recent.map((d) => d.date))}).`
        : 'No series were recorded in the window.',
      whyShown: b.reason,
      understand: `${BASIS_CONTEXT[s.basis].meaning}${unknown}`,
      dates: recent.map((d) => d.date),
    };
  }
  if (b.status === 'insufficient_data') {
    return {
      ...base(`baseline:${s.id}`, 'baseline_status', a),
      ...shared,
      title: `${s.label}: not enough history yet`,
      summary:
        'VITALIQ does not yet have enough eligible historical observations to establish a reliable personal comparison. No deviation score has been generated.',
      comparison: `${b.validDays} of the ${b.requiredDays} required days have a valid observation in the baseline window (${window}).`,
      whyShown: 'A baseline is formed only once the minimum number of days with observations exists. Nothing is estimated in the meantime.',
      understand: `Not having enough data says nothing about whether the measurement is typical for you. ${BASIS_CONTEXT[s.basis].meaning}${unknown}`,
    };
  }
  if (b.status === 'unscorable_baseline') {
    return {
      ...base(`baseline:${s.id}`, 'baseline_status', a),
      ...shared,
      title: `${s.label}: baseline cannot be scored`,
      summary: 'A personal baseline is available, but the current variability estimate does not support reliable deviation scoring.',
      comparison: `Historical median ${valueText(s.basis, b.median ?? 0)} from ${b.validDays} days (${window}); the median absolute deviation is 0.`,
      whyShown: 'At least half of the baseline days have the same value, so a robust score would divide by zero. No deviation is reported.',
      understand: `No deviation score does not mean no change occurred. ${BASIS_CONTEXT[s.basis].meaning}${unknown}`,
    };
  }
  const evaluated = a.evaluation.filter((e) => e.observed !== null);
  return {
    ...base(`baseline:${s.id}`, 'baseline_status', a),
    ...shared,
    title: `${s.label}: no deviation detected`,
    summary: 'Compared with your personal baseline, no statistical deviation was found on the evaluated days that had observations.',
    comparison:
      `Historical median ${valueText(s.basis, b.median ?? 0)} (median absolute deviation ${fmt(b.mad ?? 0)}) from ${b.validDays} days (${window}).` +
      (evaluated.length
        ? ` Evaluated: ${evaluated.map((e) => `${e.date} ${valueText(s.basis, e.observed as number)} (modified Z-score ${(e.modifiedZ ?? 0).toFixed(2)})`).join('; ')}.`
        : ' None of the evaluated days had an observation.'),
    whyShown: `No evaluated day reached the deviation rule (modified Z-score of ${INTELLIGENCE_CONFIG.modifiedZThreshold} or more in absolute value).`,
    understand: `This is not a judgement that the measurement is normal or healthy; it only means no statistical deviation from your own history was found. ${BASIS_CONTEXT[s.basis].meaning}${unknown}`,
  };
}

function coOccurrenceItem(c: CoOccurrence, report: IntelligenceReport, ctx: DataContext): Interpretation {
  const analyses = report.streams.filter((a) => c.members.some((m) => m.streamId === a.stream.id));
  const n = report.evaluationDates.length;
  const { evidence, referenceIds } = contextFor([...new Set(c.members.map((m) => m.basis))]);
  const warnings = analyses.flatMap((a) => streamWarnings(a, report, ctx));
  const uniqueWarnings = warnings.filter((w, i) => warnings.findIndex((x) => x.code === w.code && x.metric === w.metric) === i);
  const deviations = report.deviations.filter((d) => c.members.some((m) => m.streamId === d.streamId && m.date === d.date));
  return {
    ...base(`co:${c.kind}:${c.dates.join('+')}:${c.metrics.join('+')}`, 'co_occurrence', null),
    title: `${c.metrics.length} metrics changed on the same ${c.dates.length > 1 ? 'dates' : 'date'}`,
    summary: c.explanation,
    metrics: c.metrics.slice(),
    whatChanged: c.explanation,
    comparison: c.members
      .map(
        (m) =>
          `${m.date}: ${m.label} ${valueText(m.basis, m.observed)} compared with a median of ${valueText(m.basis, m.baselineMedian)} (${differenceText(m.basis, m.difference)}; modified Z-score ${m.modifiedZ.toFixed(2)}).`,
      )
      .join(' '),
    whyShown:
      `VITALIQ reports a co-occurrence when at least ${INTELLIGENCE_CONFIG.coOccurrenceMinMetrics} distinct metrics each deviate from their own baseline on the same date. ` +
      (c.kind === 'repeated'
        ? `The same combination appeared on ${c.dates.length} of the last ${n} complete days.`
        : 'It was seen on one evaluated day only.'),
    understand:
      'These measurements occurred on the same dates. Simultaneous changes do not establish that one measurement caused another, and the available data cannot establish the cause.',
    persistenceText: c.kind === 'repeated' ? `Repeated on ${c.dates.length} of ${n} evaluated days (${dateList(c.dates)}).` : `Single day (${dateList(c.dates)}).`,
    dates: c.dates.slice(),
    sources: analyses.map((a) => sourceOf(a.stream)),
    scientificContext: evidence,
    limitations: [...CO_OCCURRENCE_LIMITATIONS],
    dataQuality: uniqueWarnings,
    referenceIds,
    derivedFrom: { streamIds: analyses.map((a) => a.stream.id), baseline: null, deviations, persistence: null, coOccurrence: c },
  };
}

function noFindingsItem(report: IntelligenceReport): Interpretation {
  const eligible = report.streams.filter((a) => a.stream.baselineEligible);
  const count = (st: string) => eligible.filter((a) => a.baseline.status === st).length;
  return {
    ...base('no-findings', 'no_findings', null),
    title: 'No statistical findings',
    summary: 'No statistical findings were generated from the available eligible observations.',
    comparison: `${eligible.length} baseline-eligible streams: ${count('baseline_ready')} with a usable baseline, ${count('insufficient_data')} without enough history, ${count('unscorable_baseline')} with zero variability.`,
    understand:
      'This does not mean that the measurements are normal or healthy. It only means that no evaluated day met the deviation rule, or that there was not enough eligible data to score.',
    dates: report.evaluationDates.slice(),
    limitations: ['Synthetic and manual records, and metrics without permission, are not part of this result.'],
  };
}

function globalWarnings(report: IntelligenceReport, ctx: DataContext): DataQualityWarning[] {
  const w: DataQualityWarning[] = [];
  for (const e of report.exclusions) {
    const from = e.origins.length ? ` from ${e.origins.join(', ')}` : '';
    if (e.reason === 'synthetic' || e.reason === 'synthetic_in_daily_aggregate') {
      w.push({
        code: 'synthetic_excluded',
        metric: e.metric,
        message: `${label(e.metric)}: ${e.count} ${e.reason === 'synthetic' ? 'records' : 'daily totals'}${from} were excluded as synthetic test data. They are not treated as personal health observations.`,
      });
    } else if (e.reason === 'manual_entry') {
      w.push({ code: 'manual_excluded', metric: e.metric, message: `${label(e.metric)}: ${e.count} manually entered records${from} are kept out of automatic baselines.` });
    } else {
      w.push({ code: 'records_excluded', metric: e.metric, message: `${label(e.metric)}: ${e.count} records${from} were excluded (${e.reason.replace(/_/g, ' ')}).` });
    }
  }
  for (const m of HEALTH_METRICS) {
    const state = ctx.permissions?.[m];
    if (state && state !== 'granted') {
      w.push({ code: 'permission_unavailable', metric: m, message: `${label(m)}: read permission is ${state.replace('-', ' ')}, so this metric is not interpreted.` });
      continue;
    }
    if (!report.streams.some((a) => a.stream.metric === m)) {
      w.push({ code: 'no_eligible_data', metric: m, message: `${label(m)}: no eligible observations were available, so nothing is interpreted for it.` });
    }
  }
  return w;
}

const ORDER: Record<Interpretation['kind'], number> = { co_occurrence: 0, deviation: 1, no_findings: 2, baseline_status: 3, descriptive: 4 };

function withhold(i: Interpretation, reason: string): Interpretation {
  return {
    ...i,
    status: 'withheld',
    withheldReason: reason,
    title: 'Explanation unavailable',
    summary: 'This explanation did not pass VITALIQ’s wording safety check, so it is not shown.',
    whatChanged: null,
    comparison: null,
    whyShown: null,
    understand: 'The underlying statistics are unchanged; only the wording was withheld.',
    persistenceText: null,
    limitations: [],
    scientificContext: [],
  };
}

export function interpret(report: IntelligenceReport, ctx: DataContext = {}): InterpretationReport {
  const items: Interpretation[] = [];
  for (const c of report.coOccurrences) items.push(coOccurrenceItem(c, report, ctx));
  for (const a of report.streams) {
    const devs = report.deviations.filter((d) => d.streamId === a.stream.id);
    items.push(devs.length ? deviationItem(a, devs, report, ctx) : statusItem(a, report, ctx));
  }
  if (!report.deviations.length) items.push(noFindingsItem(report));
  items.sort((x, y) => ORDER[x.kind] - ORDER[y.kind]);

  const dataQuality = globalWarnings(report, ctx);
  const violations = items.flatMap(validateInterpretation);
  for (const text of [...GENERAL_NOTES, ...dataQuality.map((d) => d.message)]) {
    for (const v of checkText(text)) violations.push({ interpretationId: 'report', ...v });
  }
  const checked = items.map((i) => {
    const bad = violations.filter((v) => v.interpretationId === i.id);
    return bad.length ? withhold(i, bad.map((v) => v.ruleId).join(', ')) : i;
  });

  return {
    today: report.today,
    items: checked,
    dataQuality,
    generalNotes: GENERAL_NOTES,
    safety: { checked: items.length, violations },
  };
}
