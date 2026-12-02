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
  wearable: 'A wearable recorded it',
  unknown: 'Unknown source, not confirmed to be a wearable',
  phone: "This phone's own step counter",
  manual: 'Typed in by hand',
  synthetic: 'Test data',
  aggregate: 'Daily total from all your apps',
};

/**
 * A value in the representation it was recorded in. `bare` drops the "from the device's usual"
 * tail on skin temperature, for sentences that already say "your usual".
 */
export function valueText(basis: MeasurementBasis, v: number, bare = false): string {
  switch (basis) {
    case 'skin_temp_delta_c':
      return `${v > 0 ? '+' : ''}${v.toFixed(2)} °C${bare ? '' : " from the device's usual"}`;
    case 'sleep_session_min':
    case 'sleep_asleep_min':
      return `${Math.round(v)} min`;
    case 'daily_steps':
      return `${Math.round(v)} steps`;
    case 'rmssd_ms':
      return `${fmt(v)} ms`;
    case 'breaths_per_min':
      return `${fmt(v)} breaths/min`;
    default:
      return `${fmt(v)} bpm`;
  }
}

/** "8 bpm higher" or "20 ms lower": the size of a gap, in words. */
export function gapText(basis: MeasurementBasis, d: number): string {
  const a = Math.abs(d);
  const size = basis === 'skin_temp_delta_c' ? `${a.toFixed(2)} °C` : valueText(basis, a);
  return `${size} ${d > 0 ? 'higher' : 'lower'}`;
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-11-29" becomes "Nov 29". Anything that is not a date key passes through. */
export function friendlyDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}` : date;
}

const dateList = (dates: readonly string[]) => dates.map(friendlyDate).join(', ');
const dirWord = (d: Direction) => (d === 'above' ? 'higher' : 'lower');
const joinList = (xs: readonly string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const label = (m: HealthMetricKey) => HEALTH_METRIC_INFO[m].label;

export function persistenceText(p: Persistence): string {
  const n = p.evaluationDays;
  const gap = p.missingDays
    ? ` ${p.missingDays} of the last ${n} days had no reading. Those days are left out and are not treated as normal.`
    : '';
  switch (p.classification) {
    case 'repeated':
      return `Happened again: ${dirWord(p.direction as Direction)} than usual on ${p.dates.length} of the last ${n} days (${dateList(p.dates)}).${gap}`;
    case 'single_day':
      return `Once only: ${dirWord(p.direction as Direction)} than usual on one of the last ${n} days (${dateList(p.dates)}).${gap}`;
    case 'mixed_directions':
      return `Mixed: higher on some days and lower on others (${dateList(p.dates)}), so this is not counted as a repeated change.${gap}`;
    case 'no_deviation':
      return `No change from your usual on the ${p.observedDays} recent days that had a reading.${gap}`;
    case 'insufficient_observations':
      return `Too few readings: only ${p.observedDays} of the last ${n} days have one, so we cannot tell whether it repeats.${gap}`;
    default:
      return 'Not checked: your usual range is not set up yet, so recent days were not compared.';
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
        message: `${missing} of the last ${evaluation.length} days had no reading. Those days are left out and are not treated as normal.`,
      });
    }
    if (baseline.validDays < INTELLIGENCE_CONFIG.baselineDays) {
      w.push({
        code: 'incomplete_history',
        metric,
        message: `${baseline.validDays} of the last ${INTELLIGENCE_CONFIG.baselineDays} days have a reading. At least ${baseline.requiredDays} are needed to set your usual.`,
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

const UNKNOWN_NOTE = ' The source may not be a wearable, so treat this comparison with extra care.';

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
    .map((dir) => `${s.label} was ${dirWord(dir)} than usual on ${dateList(byDir(dir))}.`)
    .join(' ');
  // The score behind each flag stays in `derivedFrom`; the words say only what a person can use.
  const comparison =
    devs
      .map(
        (d) =>
          `${friendlyDate(d.date)}: ${valueText(s.basis, d.observed, true)}. Your usual is ${valueText(s.basis, d.baselineMedian, true)}, so that is ${gapText(s.basis, d.difference)}.`,
      )
      .join(' ') + ` Your usual comes from ${b.validDays} days of readings.`;
  const { evidence, referenceIds } = contextFor([s.basis]);
  return {
    ...base(`deviation:${s.id}`, 'deviation', a),
    title: direction ? `${s.label}: ${dirWord(direction)} than usual` : `${s.label}: higher and lower than usual`,
    summary: `${s.label} was different from your usual on ${dates.length} of the last ${n} days.`,
    whatChanged: changed,
    comparison,
    whyShown:
      'We flag a day when it is far from your usual range. Your usual range comes from your own recent readings. This rule is used by this app. It is not a medical limit.',
    understand: `This shows a change in your readings. It cannot tell you why it happened. ${BASIS_CONTEXT[s.basis].meaning}${s.provenance === 'unknown' ? UNKNOWN_NOTE : ''}`,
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
    persistenceText: s.baselineEligible && a.persistence.classification !== 'not_scored' ? persistenceText(a.persistence) : null,
    scientificContext: evidence,
    limitations: [...BASIS_CONTEXT[s.basis].limitations],
    dataQuality: streamWarnings(a, report, ctx),
    referenceIds,
    dates: report.evaluationDates.slice(),
  };
  const unknown = s.provenance === 'unknown' ? UNKNOWN_NOTE : '';
  const window = `${friendlyDate(b.window.start)} to ${friendlyDate(b.window.end)}`;

  if (b.status === 'not_baseline_eligible') {
    const recent = s.days.slice(-3);
    const series = recent.reduce((t, d) => t + (typeof d.detail?.series === 'number' ? d.detail.series : 0), 0);
    const samples = recent.reduce((t, d) => t + (typeof d.detail?.samples === 'number' ? d.detail.samples : 0), 0);
    return {
      ...base(`descriptive:${s.id}`, 'descriptive', a),
      ...shared,
      title: `${s.label}: shown, not compared`,
      summary: 'This reading is shown for information. It is not used to build your usual range.',
      whatChanged: recent.length
        ? `Over the last ${recent.length} days with data: ${series} recordings and ${samples} samples (${dateList(recent.map((d) => d.date))}).`
        : 'Nothing was recorded in this period.',
      whyShown: b.reason,
      understand: `${BASIS_CONTEXT[s.basis].meaning}${unknown}`,
      dates: recent.map((d) => d.date),
    };
  }
  if (b.status === 'insufficient_data') {
    return {
      ...base(`baseline:${s.id}`, 'baseline_status', a),
      ...shared,
      title: `${s.label}: still learning your usual`,
      summary: 'We need more days of readings before we can compare. Nothing is flagged yet.',
      comparison: `${b.validDays} of the ${b.requiredDays} days we need so far (${window}).`,
      whyShown: 'Your usual range is only set once there are enough days with readings. Nothing is guessed in the meantime.',
      understand: `Not having enough days says nothing about whether this reading is typical for you. ${BASIS_CONTEXT[s.basis].meaning}${unknown}`,
    };
  }
  if (b.status === 'unscorable_baseline') {
    return {
      ...base(`baseline:${s.id}`, 'baseline_status', a),
      ...shared,
      title: `${s.label}: too steady to compare`,
      summary: 'Your readings have been almost the same each day, so small changes cannot be told apart yet.',
      comparison: `Your usual is ${valueText(s.basis, b.median ?? 0, true)}, from ${b.validDays} days (${window}). At least half of those days had the same value.`,
      whyShown: 'When most days are identical there is no spread to compare against, so nothing is flagged.',
      understand: `Nothing flagged does not mean nothing changed. ${BASIS_CONTEXT[s.basis].meaning}${unknown}`,
    };
  }
  const evaluated = a.evaluation.filter((e) => e.observed !== null);
  return {
    ...base(`baseline:${s.id}`, 'baseline_status', a),
    ...shared,
    title: `${s.label}: no change from your usual`,
    summary: 'No recent day was far from your usual.',
    comparison:
      `Your usual is ${valueText(s.basis, b.median ?? 0, true)}, from ${b.validDays} days (${window}).` +
      (evaluated.length
        ? ` Recent days: ${evaluated.map((e) => `${friendlyDate(e.date)} ${valueText(s.basis, e.observed as number, true)}`).join(', ')}.`
        : ' None of the recent days had a reading.'),
    whyShown: 'No recent day was far enough from your usual range to be flagged.',
    understand: `This does not mean the reading is normal or healthy. It only means no recent day stood out from your own history. ${BASIS_CONTEXT[s.basis].meaning}${unknown}`,
  };
}

function coOccurrenceItem(c: CoOccurrence, report: IntelligenceReport, ctx: DataContext): Interpretation {
  const analyses = report.streams.filter((a) => c.members.some((m) => m.streamId === a.stream.id));
  const n = report.evaluationDates.length;
  const { evidence, referenceIds } = contextFor([...new Set(c.members.map((m) => m.basis))]);
  const warnings = analyses.flatMap((a) => streamWarnings(a, report, ctx));
  const uniqueWarnings = warnings.filter((w, i) => warnings.findIndex((x) => x.code === w.code && x.metric === w.metric) === i);
  const deviations = report.deviations.filter((d) => c.members.some((m) => m.streamId === d.streamId && m.date === d.date));
  const labels = [...new Set(c.members.map((m) => m.label))].map((l, k) => (k === 0 ? l : l.toLowerCase()));
  const together = `${joinList(labels)} were ${labels.length === 2 ? 'both' : 'all'} different from your usual on ${joinList(c.dates.map(friendlyDate))}.`;
  return {
    ...base(`co:${c.kind}:${c.dates.join('+')}:${c.metrics.join('+')}`, 'co_occurrence', null),
    title: `${c.metrics.length} readings changed on the same ${c.dates.length > 1 ? 'days' : 'day'}`,
    summary: together,
    metrics: c.metrics.slice(),
    whatChanged: together,
    comparison: c.members
      .map(
        (m) =>
          `${friendlyDate(m.date)}: ${m.label} ${valueText(m.basis, m.observed, true)} (your usual is ${valueText(m.basis, m.baselineMedian, true)}, so ${gapText(m.basis, m.difference)}).`,
      )
      .join(' '),
    whyShown:
      `We point this out when at least ${INTELLIGENCE_CONFIG.coOccurrenceMinMetrics} different readings are each far from their own usual on the same day. ` +
      (c.kind === 'repeated'
        ? `The same readings changed together on ${c.dates.length} of the last ${n} days.`
        : 'It happened on one day only.'),
    understand:
      'These changes happened on the same days. That does not mean one caused another, and this data cannot tell the cause.',
    persistenceText:
      c.kind === 'repeated' ? `Happened again: on ${c.dates.length} of the last ${n} days (${dateList(c.dates)}).` : `Once only: ${dateList(c.dates)}.`,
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
  const some = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    `${count('baseline_ready')} of ${some(eligible.length, 'reading was', 'readings were')} compared with your usual`,
    count('insufficient_data') ? some(count('insufficient_data'), 'still needs more days', 'still need more days') : null,
    count('unscorable_baseline') ? some(count('unscorable_baseline'), 'was too steady to compare', 'were too steady to compare') : null,
  ].filter(Boolean);
  return {
    ...base('no-findings', 'no_findings', null),
    title: 'No changes found',
    summary: 'No recent day stood out from your usual.',
    comparison: `${parts.join('; ')}.`,
    understand:
      'This does not mean your readings are normal or healthy. It only means no recent day stood out, or there is not enough data yet.',
    dates: report.evaluationDates.slice(),
    limitations: ['Test data, typed-in records and readings from apps you did not allow are not part of this result.'],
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
        message: `${label(e.metric)}: ${e.count} ${e.reason === 'synthetic' ? 'records' : 'daily totals'}${from} are test data and were left out.`,
      });
    } else if (e.reason === 'manual_entry') {
      w.push({ code: 'manual_excluded', metric: e.metric, message: `${label(e.metric)}: ${e.count} records typed in by hand${from} are not used to set your usual.` });
    } else {
      w.push({ code: 'records_excluded', metric: e.metric, message: `${label(e.metric)}: ${e.count} records${from} were left out (${e.reason.replace(/_/g, ' ')}).` });
    }
  }
  for (const m of HEALTH_METRICS) {
    const state = ctx.permissions?.[m];
    if (state && state !== 'granted') {
      w.push({ code: 'permission_unavailable', metric: m, message: `${label(m)}: access is ${state.replace('-', ' ')}, so this reading is not used.` });
      continue;
    }
    if (!report.streams.some((a) => a.stream.metric === m)) {
      w.push({ code: 'no_eligible_data', metric: m, message: `${label(m)}: no usable readings were found, so nothing is shown for it.` });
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
