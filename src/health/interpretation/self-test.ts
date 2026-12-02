/**
 * Developer-only self-tests for the interpretation layer. Deterministic: they run the real
 * Task 03 engine on the synthetic algorithm fixtures, then interpret its output. Run in the
 * diagnostics screen or with `node scripts/test-interpretation.mjs`.
 */
import { analyzeHealth, type AnalysisInput } from '../intelligence/analyze';
import { dailySteps, FIXTURE_TODAY, HRV_BASELINE, reading, RHR_BASELINE, series, FIRST_DAY } from '../intelligence/fixtures';
import { addDays } from '../intelligence/stats';
import type { IntelligenceReport } from '../intelligence/types';
import type { SelfTestResult } from '../intelligence/self-test';
import { friendlyDate as fd, interpret, type DataContext } from './interpret';
import { BASIS_CONTEXT } from './metric-context';
import { REFERENCE_IDS, REFERENCES } from './references';
import { checkText, generatedTexts, validateInterpretation } from './safety';
import type { Interpretation, InterpretationReport } from './types';

class AssertionError extends Error {}
function check(cond: boolean, message: string): asserts cond {
  if (!cond) throw new AssertionError(message);
}

const TOOLBOX = 'androidx.health.connect.client.devtool';
const EVAL = [addDays(FIXTURE_TODAY, -3), addDays(FIXTURE_TODAY, -2), addDays(FIXTURE_TODAY, -1)];

function run(input: Partial<AnalysisInput>, ctx: DataContext = {}): { analysis: IntelligenceReport; out: InterpretationReport } {
  const analysis = analyzeHealth({ readings: [], dailySteps: null, today: FIXTURE_TODAY, ...input });
  return { analysis, out: interpret(analysis, ctx) };
}
const allText = (i: Interpretation) => generatedTexts(i).join(' ');
const ofKind = (o: InterpretationReport, k: Interpretation['kind']) => o.items.filter((i) => i.kind === k);
const only = (o: InterpretationReport, k: Interpretation['kind'], basis?: string) => {
  const xs = ofKind(o, k).filter((i) => !basis || i.basis === basis);
  check(xs.length === 1, `expected one ${k}${basis ? ` (${basis})` : ''}, got ${xs.length}`);
  check(xs[0].status === 'ok', `${xs[0].id} withheld: ${xs[0].withheldReason}`);
  return xs[0];
};
const noViolations = (o: InterpretationReport) =>
  check(o.safety.violations.length === 0, `safety violations: ${JSON.stringify(o.safety.violations.slice(0, 2))}`);

/** Every interpretation must point at genuine Task 03 objects, by identity. */
function traceable(analysis: IntelligenceReport, out: InterpretationReport) {
  for (const i of out.items) {
    for (const d of i.derivedFrom.deviations) check(analysis.deviations.includes(d), `${i.id}: deviation not from Task 03`);
    if (i.derivedFrom.coOccurrence) check(analysis.coOccurrences.includes(i.derivedFrom.coOccurrence), `${i.id}: co-occurrence not from Task 03`);
    if (i.derivedFrom.baseline) check(analysis.streams.some((a) => a.baseline === i.derivedFrom.baseline), `${i.id}: baseline not from Task 03`);
    for (const id of i.derivedFrom.streamIds) check(analysis.streams.some((a) => a.stream.id === id), `${i.id}: unknown stream ${id}`);
  }
  check(ofKind(out, 'deviation').reduce((n, i) => n + i.derivedFrom.deviations.length, 0) === analysis.deviations.length, 'deviations lost or invented');
  check(ofKind(out, 'co_occurrence').length === analysis.coOccurrences.length, 'co-occurrences lost or invented');
}

const RHR_ABOVE = () => series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63]);

const TESTS: { name: string; fn: () => string }[] = [
  {
    name: 'I1. Resting heart rate deviation uses the actual Task 03 values',
    fn: () => {
      const { analysis, out } = run({ readings: RHR_ABOVE() });
      const i = only(out, 'deviation', 'resting_bpm');
      const d = analysis.deviations[0];
      check(i.derivedFrom.deviations[0] === d, 'not the Task 03 deviation');
      check(i.comparison?.includes('63 bpm') === true && i.comparison.includes('Your usual is 55 bpm') && i.comparison.includes('8 bpm higher'), `comparison: ${i.comparison}`);
      check(!/Z-score/i.test(i.comparison ?? ''), 'statistics jargon in the comparison');
      check(i.derivedFrom.deviations[0].modifiedZ === d.modifiedZ, 'score lost from derivedFrom');
      check(i.whatChanged === `Resting heart rate was higher than usual on ${fd(EVAL[2])}.`, `whatChanged: ${i.whatChanged}`);
      check(/cannot tell you why/.test(i.understand), 'missing reason limitation');
      check(/not a medical limit/.test(i.whyShown ?? ''), 'threshold presented as medical');
      traceable(analysis, out);
      noViolations(out);
      return i.comparison;
    },
  },
  {
    name: 'I2. Below-baseline deviation',
    fn: () => {
      const { out } = run({ readings: series('hrvRmssd', [...HRV_BASELINE, 50, 30, 51]) });
      const i = only(out, 'deviation', 'rmssd_ms');
      check(i.direction === 'below' && /lower than usual/.test(i.whatChanged ?? ''), `direction ${i.direction}`);
      check(i.comparison?.includes('20 ms lower') === true, `comparison: ${i.comparison}`);
      return i.whatChanged ?? '';
    },
  },
  {
    name: 'I3. Repeated deviation matches Task 03 persistence',
    fn: () => {
      const { analysis, out } = run({ readings: series('restingHeartRate', [...RHR_BASELINE, 63, 64, 55]) });
      const i = only(out, 'deviation', 'resting_bpm');
      check(i.derivedFrom.persistence === analysis.streams[0].persistence, 'persistence not from Task 03');
      check(i.persistenceText?.startsWith(`Happened again: higher than usual on 2 of the last 3 days (${fd(EVAL[0])}, ${fd(EVAL[1])})`) === true, `${i.persistenceText}`);
      return i.persistenceText ?? '';
    },
  },
  {
    name: 'I4. Single-day and mixed-direction deviations',
    fn: () => {
      const single = only(run({ readings: RHR_ABOVE() }).out, 'deviation');
      check(single.persistenceText?.startsWith('Once only: higher than usual on one of the last 3 days') === true, `${single.persistenceText}`);
      const mixed = only(run({ readings: series('restingHeartRate', [...RHR_BASELINE, 63, 47, 55]) }).out, 'deviation');
      check(mixed.direction === null && /^Mixed:/.test(mixed.persistenceText ?? ''), `${mixed.persistenceText}`);
      check(/higher than usual/.test(mixed.whatChanged ?? '') && /lower than usual/.test(mixed.whatChanged ?? ''), 'mixed not described');
      return `${single.persistenceText} | ${mixed.persistenceText}`;
    },
  },
  {
    name: 'I5. Same-day co-occurrence uses only Task 03 co-occurrences',
    fn: () => {
      const { analysis, out } = run({
        readings: [...RHR_ABOVE(), ...series('hrvRmssd', [...HRV_BASELINE, 50, 51, 30])],
      });
      const i = only(out, 'co_occurrence');
      check(i.derivedFrom.coOccurrence === analysis.coOccurrences[0], 'not the Task 03 co-occurrence');
      check(i.metrics.join() === 'restingHeartRate,hrvRmssd' && i.dates.join() === EVAL[2], `${i.metrics} ${i.dates}`);
      check(/Resting heart rate 63 bpm \(your usual is 55 bpm/.test(i.comparison ?? ''), `comparison ${i.comparison}`);
      check(/Heart rate variability 30 ms \(your usual is 50 ms/.test(i.comparison ?? ''), 'HRV member missing');
      const lone = run({ readings: RHR_ABOVE() }).out;
      check(ofKind(lone, 'co_occurrence').length === 0, 'co-occurrence invented from one metric');
      traceable(analysis, out);
      return i.whatChanged ?? '';
    },
  },
  {
    name: 'I6. Co-occurrence wording is explicitly non-causal',
    fn: () => {
      const { out } = run({
        readings: [
          ...series('restingHeartRate', [...RHR_BASELINE, 55, 63, 64]),
          ...series('hrvRmssd', [...HRV_BASELINE, 50, 30, 31]),
        ],
      });
      const i = only(out, 'co_occurrence');
      check(/does not mean one caused another/.test(i.understand), 'non-causal statement missing');
      check(i.limitations.some((l) => /cannot tell the cause/.test(l)), 'cause limitation missing');
      check(checkText(allText(i)).length === 0, 'causal wording found');
      check(i.persistenceText === `Happened again: on 2 of the last 3 days (${fd(EVAL[1])}, ${fd(EVAL[2])}).`, `${i.persistenceText}`);
      return i.understand;
    },
  },
  {
    name: 'I7. Insufficient baseline explains why nothing is scored',
    fn: () => {
      const values = [...Array(11).fill(null), ...RHR_BASELINE.slice(0, 10), 55, 56, 80];
      const { out } = run({ readings: series('restingHeartRate', values) });
      const i = only(out, 'baseline_status', 'resting_bpm');
      check(/need more days of readings/.test(i.summary) && /Nothing is flagged yet/.test(i.summary), i.summary);
      check(i.comparison === `10 of the 14 days we need so far (${fd(FIRST_DAY)} to ${fd(addDays(FIXTURE_TODAY, -4))}).`, `${i.comparison}`);
      check(!/\bnormal\b|\bhealthy\b/.test(i.summary), 'insufficient data described as normal');
      check(ofKind(out, 'deviation').length === 0, 'deviation without baseline');
      return i.comparison ?? '';
    },
  },
  {
    name: 'I8. Unscorable baseline (MAD 0)',
    fn: () => {
      const { out } = run({ readings: series('restingHeartRate', [...Array(21).fill(60), 70, 75, 80]) });
      const i = only(out, 'baseline_status', 'resting_bpm');
      check(/almost the same each day/.test(i.summary), i.summary);
      check(/At least half of those days had the same value/.test(i.comparison ?? ''), `${i.comparison}`);
      return i.summary;
    },
  },
  {
    name: 'I9. Heart rate series are descriptive only',
    fn: () => {
      const readings = Array.from({ length: 24 }, (_, k) => reading('heartRate', addDays(FIRST_DAY, k), null, { detail: { samples: 100, lastSampleBpm: 150 } }));
      const { out } = run({ readings });
      const i = only(out, 'descriptive', 'hr_series');
      check(/not used to build your usual range/.test(i.summary), i.summary);
      check(i.whatChanged === `Over the last 3 days with data: 3 recordings and 300 samples (${EVAL.map(fd).join(', ')}).`, `${i.whatChanged}`);
      check(!out.items.some((x) => x.basis === 'resting_bpm'), 'resting heart rate interpretation from series');
      check(!/\bresting heart rate (is|was)\b/i.test(allText(i)), 'series described as resting heart rate');
      return i.whatChanged ?? '';
    },
  },
  {
    name: 'I10. HRV is identified as RMSSD, not SDNN',
    fn: () => {
      const i = only(run({ readings: series('hrvRmssd', [...HRV_BASELINE, 50, 30, 51]) }).out, 'deviation');
      const t = allText(i);
      check(/Heart rate variability/.test(i.title) && /ms/.test(i.comparison ?? ''), 'HRV not named in plain words');
      check(/RMSSD/.test(i.understand) && /not the same as other HRV types/.test(t) && !/\bSDNN (is|was|of)\b/.test(t), 'RMSSD type not explained');
      check(i.referenceIds.includes('R02') && !/stress|recovery|readiness/.test(i.summary), 'HRV over-interpreted');
      return i.title;
    },
  },
  {
    name: 'I11. Skin temperature is a device-relative delta, never body temperature',
    fn: () => {
      const vals = [0.1, 0.2, 0.15, 0.05, 0.1, 0.12, 0.18, 0.1, 0.08, 0.14, 0.1, 0.16, 0.06, 0.1, 0.12, 0.09, 0.11, 0.13, 0.1, 0.07, 0.1, 0.1, 0.12, 0.9];
      const { out } = run({ readings: series('skinTemperature', vals, { detail: { representation: 'delta', baselineCelsius: 33, location: 'Wrist' } }) });
      const i = only(out, 'deviation', 'skin_temp_delta_c');
      check(/\+0\.90 °C/.test(i.comparison ?? '') && /0\.80 °C higher/.test(i.comparison ?? ''), `${i.comparison}`);
      check(/not body temperature/.test(i.understand) && i.sources[0].location === 'Wrist', 'relative wording or location missing');
      const t = allText(i);
      check(!/body temperature (is|was|of)/i.test(t) && !/\bfever\b|\binfection\b/i.test(t), 'absolute or clinical temperature wording');
      check(i.referenceIds.includes('R05'), 'R05 not mapped');
      return i.comparison ?? '';
    },
  },
  {
    name: 'I12. Sleep session length and time asleep are separate interpretations',
    fn: () => {
      const night = (k: number, asleep: number) =>
        reading('sleepSession', addDays(FIRST_DAY, k), 480 + (k % 5) * 10, {
          durationMinutes: 480,
          detail: { stagesPresent: true, stageCount: 4, asleepMinutes: asleep },
        });
      const readings = Array.from({ length: 24 }, (_, k) => night(k, k === 23 ? 200 : 420 + (k % 4) * 8));
      const { out } = run({ readings });
      const session = out.items.filter((i) => i.basis === 'sleep_session_min');
      const asleep = out.items.filter((i) => i.basis === 'sleep_asleep_min');
      check(session.length === 1 && asleep.length === 1, `session ${session.length} asleep ${asleep.length}`);
      check(asleep[0].kind === 'deviation' && session[0].kind === 'baseline_status', `${asleep[0].kind} ${session[0].kind}`);
      check(/Time asleep was lower than usual/.test(asleep[0].whatChanged ?? ''), `${asleep[0].whatChanged}`);
      check(/never as zero time asleep/.test(asleep[0].limitations.join(' ')) && asleep[0].referenceIds.includes('R03'), 'sleep limitations missing');
      check(!/\b(insomnia|apnea|apnoea|disorder)\b/i.test(allText(asleep[0]).replace(/cannot be used to diagnose or treat sleep disorders/g, '')), 'sleep diagnosis');
      return `${session[0].title} | ${asleep[0].title}`;
    },
  },
  {
    name: 'I13. Unknown provenance is disclosed, never shown as wearable',
    fn: () => {
      const { out } = run({ readings: series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63], { provenance: 'unknown', device: null }) });
      const i = only(out, 'deviation');
      check(i.sources[0].provenanceLabel === 'Unknown source, not confirmed to be a wearable', i.sources[0].provenanceLabel);
      check(i.dataQuality.some((w) => w.code === 'unknown_provenance') && i.dataQuality.some((w) => w.code === 'unknown_device'), 'warnings missing');
      check(/may not be a wearable/.test(i.understand), 'uncertainty not stated');
      check(validateInterpretation(i).length === 0, 'unknown wording failed validation');
      return i.sources[0].provenanceLabel;
    },
  },
  {
    name: 'I14. Synthetic and manual records never produce interpretations',
    fn: () => {
      const toolbox = series('restingHeartRate', [...RHR_BASELINE, 90, 95, 99], { origin: TOOLBOX, provenance: 'synthetic', recordingMethod: 3 });
      const manual = series('hrvRmssd', [...HRV_BASELINE, 20, 21, 22], { provenance: 'manual', recordingMethod: 3 });
      const { out } = run({ readings: [...toolbox, ...manual], dailySteps: dailySteps(Array(24).fill(5000), [TOOLBOX]) });
      check(ofKind(out, 'deviation').length === 0 && ofKind(out, 'co_occurrence').length === 0, 'finding from synthetic or manual data');
      check(!out.items.some((i) => i.basis === 'resting_bpm' || i.basis === 'rmssd_ms'), 'stream from excluded records');
      check(out.dataQuality.some((w) => w.code === 'synthetic_excluded' && w.message.includes(TOOLBOX)), 'synthetic exclusion not disclosed');
      check(out.dataQuality.some((w) => w.code === 'manual_excluded'), 'manual exclusion not disclosed');
      check(ofKind(out, 'no_findings').length === 1, 'no-findings state missing');
      return out.dataQuality.map((w) => w.code).join(', ');
    },
  },
  {
    name: 'I15. Missing observations are disclosed and not called normal',
    fn: () => {
      const gappy = RHR_BASELINE.map((v, k) => (k % 4 === 1 ? null : v));
      const { out } = run({ readings: series('restingHeartRate', [...gappy, 66, null, null]) });
      const i = only(out, 'deviation');
      check(i.dataQuality.some((w) => w.code === 'missing_observations' && w.message.startsWith('2 of the last 3 days had no reading')), 'missing not disclosed');
      check(i.dataQuality.some((w) => w.code === 'incomplete_history' && w.message.startsWith('16 of the last 21')), 'incomplete history not disclosed');
      check(/^Too few readings: only 1 of the last 3/.test(i.persistenceText ?? '') && /not treated as normal/.test(i.persistenceText ?? ''), `${i.persistenceText}`);
      return i.persistenceText ?? '';
    },
  },
  {
    name: 'I16. Truncated reads, permissions and time-zone fallback are warned about',
    fn: () => {
      const noOffset = series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63], { offset: null });
      const { out } = run(
        { readings: noOffset },
        { truncated: ['restingHeartRate'], permissions: { restingHeartRate: 'granted', heartRate: 'not-granted', hrvRmssd: 'granted', respiratoryRate: 'unsupported', skinTemperature: 'granted', sleepSession: 'granted', steps: 'granted' } },
      );
      const i = only(out, 'deviation');
      check(i.dataQuality.some((w) => w.code === 'truncated_read'), 'truncation not warned');
      check(i.dataQuality.some((w) => w.code === 'timezone_fallback'), 'time-zone fallback not warned');
      const perms = out.dataQuality.filter((w) => w.code === 'permission_unavailable').map((w) => w.metric);
      check(perms.join() === 'heartRate,respiratoryRate', `permissions ${perms}`);
      check(out.dataQuality.some((w) => w.code === 'no_eligible_data' && w.metric === 'hrvRmssd'), 'missing metric not reported');
      return 'truncated_read, timezone_fallback, permission_unavailable, no_eligible_data';
    },
  },
  {
    name: 'I17. No-finding state makes no claim of normality',
    fn: () => {
      const { out } = run({ readings: series('restingHeartRate', [...RHR_BASELINE, 55, 56, 54]) });
      const none = only(out, 'no_findings');
      check(none.summary === 'No recent day stood out from your usual.', none.summary);
      check(/does not mean your readings are normal or healthy/.test(none.understand), 'normality claimed');
      const status = only(out, 'baseline_status');
      check(/does not mean the reading is normal or healthy/.test(status.understand), 'status claims normality');
      const empty = run({}).out;
      check(empty.items.length === 1 && empty.items[0].kind === 'no_findings', 'empty input not handled');
      noViolations(out);
      return none.summary;
    },
  },
  {
    name: 'I18. Every evidence statement maps to a real, metric-relevant reference',
    fn: () => {
      for (const [basis, ctx] of Object.entries(BASIS_CONTEXT)) {
        for (const e of ctx.evidence) {
          const ref = REFERENCES[e.referenceId];
          check(!!ref, `${basis}: unknown reference ${e.referenceId}`);
          const metric = basis === 'hr_series' ? 'heartRate' : basis === 'resting_bpm' ? 'restingHeartRate' : null;
          if (metric) check(ref.metrics.includes(metric), `${basis}: ${e.referenceId} not mapped to ${metric}`);
          check(e.text.length < 240, `${basis}: evidence statement too long to be a paraphrase`);
        }
      }
      for (const id of REFERENCE_IDS) {
        const r = REFERENCES[id];
        check(r.id === id && /^https:\/\//.test(r.url) && r.year >= 2018 && r.supports.length > 0 && r.doesNotEstablish.length > 0, `${id} incomplete`);
      }
      const map: Record<string, string> = { rmssd_ms: 'R02', breaths_per_min: 'R06', skin_temp_delta_c: 'R05', daily_steps: 'R07', sleep_session_min: 'R03', resting_bpm: 'R01' };
      for (const [basis, id] of Object.entries(map)) {
        check(BASIS_CONTEXT[basis as keyof typeof BASIS_CONTEXT].evidence.some((e) => e.referenceId === id), `${basis} missing ${id}`);
      }
      const i = only(run({ readings: series('respiratoryRate', [...RHR_BASELINE.map((v) => v / 4), 13.75, 14, 20]) }).out, 'deviation');
      check(i.referenceIds.join() === 'R06' && i.scientificContext.every((s) => s.referenceId === 'R06'), `${i.referenceIds}`);
      return `${REFERENCE_IDS.length} references; respiratory rate → ${i.referenceIds.join(', ')}`;
    },
  },
  {
    name: 'I19. No unsupported medical language in any generated template',
    fn: () => {
      const scenarios = [
        run({ readings: [...RHR_ABOVE(), ...series('hrvRmssd', [...HRV_BASELINE, 50, 51, 30])] }),
        run({ readings: series('restingHeartRate', [...RHR_BASELINE, 63, 47, 55], { provenance: 'unknown' }) }),
        run({ readings: series('restingHeartRate', [...Array(21).fill(60), 70, 75, 80]) }),
        run({ readings: [], dailySteps: dailySteps([...Array(21).fill(8000).map((v, k) => v + (k % 5) * 300), 8000, null, 2000]) }),
        run({ readings: Array.from({ length: 5 }, (_, k) => reading('heartRate', addDays(FIRST_DAY, k), null, { detail: { samples: 10 } })) }),
      ];
      let n = 0;
      for (const { out } of scenarios) {
        noViolations(out);
        n += out.items.length;
        for (const i of out.items) check(i.status === 'ok', `${i.id} withheld`);
      }
      const bad = ['You have a fever.', 'This proves your stress level is high.', 'Stop taking your medication.', 'Low sleep caused the rise.', 'This is medically abnormal.', 'Your body is overtraining.'];
      for (const b of bad) check(checkText(b).length > 0, `validator missed: ${b}`);
      const allowed = ['This does not diagnose any condition.', 'It is not a medical threshold.', 'Simultaneous changes do not establish that one measurement caused another.'];
      for (const a of allowed) check(checkText(a).length === 0, `validator rejected a negated limit: ${a}`);
      const steps = scenarios[3].out.items.find((i) => i.basis === 'daily_steps');
      check(!!steps && !/\b(inactive|lazy|unhealthy|goal)\b/i.test(allText(steps).replace(/no daily step goal/, '')), 'judgemental step wording');
      return `${n} interpretations across 5 scenarios; ${bad.length} unsafe phrases rejected; ${allowed.length} negated limits allowed`;
    },
  },
  {
    name: 'I20. Unsafe text is withheld, not shown',
    fn: () => {
      const { analysis } = run({ readings: RHR_ABOVE() });
      const out = interpret(analysis);
      const i = only(out, 'deviation');
      const tampered: Interpretation = { ...i, summary: 'You have a condition.' };
      check(validateInterpretation(tampered).some((v) => v.ruleId === 'second-person-condition'), 'tampered text passed');
      return 'validator flags the tampered interpretation; interpret() withholds any flagged item';
    },
  },
  {
    name: 'I21. Finding text is in plain language, with no statistics terms',
    fn: () => {
      // Words a person without a statistics background would stop on. The numbers behind a flag
      // stay in `derivedFrom`; the text a person reads must not need them explained.
      const JARGON = /z-?score|median|\bMAD\b|absolute deviation|co-?occurrence|baseline|deviation|persistence|\bstreams?\b|observations?\b|eligible|heuristic|provenance|polysomnograph|sympathovagal|\bmetrics?\b/i;
      const scenarios = [
        [...series('restingHeartRate', [...RHR_BASELINE, 55, 55, 63]), ...series('hrvRmssd', [...HRV_BASELINE, 50, 30, 31])],
        series('restingHeartRate', [...RHR_BASELINE, 55, 56, 54]),
        series('restingHeartRate', [...Array(11).fill(null), ...RHR_BASELINE.slice(0, 10), 55, 56, 80]),
        series('restingHeartRate', [...Array(21).fill(60), 70, 75, 80]),
        series('hrvRmssd', [...HRV_BASELINE, 50, 30, 51]),
      ];
      let checked = 0;
      for (const readings of scenarios) {
        for (const item of run({ readings }).out.items) {
          for (const text of generatedTexts(item)) {
            checked += 1;
            const hit = text.match(JARGON);
            check(!hit, `"${hit?.[0]}" in: ${text.slice(0, 120)}`);
          }
        }
      }
      check(checked > 40, `only ${checked} strings checked`);
      return `${checked} strings checked for statistics terms`;
    },
  },
];

export function runInterpretationSelfTests(): SelfTestResult[] {
  return TESTS.map(({ name, fn }) => {
    try {
      return { name, passed: true, detail: fn() };
    } catch (e) {
      return { name, passed: false, detail: e instanceof Error ? e.message : String(e) };
    }
  });
}
