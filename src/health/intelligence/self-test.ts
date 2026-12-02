/**
 * Developer-only self-test harness for the intelligence engine. Deterministic assertions on
 * synthetic fixtures; each test is reported on its own. Runs in the diagnostics screen and
 * from Node (scripts/test-intelligence.mjs). No test framework is needed.
 */
import type { Metadata, RecordResult } from 'react-native-health-connect';

import type { NormalizedReading } from '../health-data.types';
import { normalizeRestingHeartRate, provenanceFor } from '../normalize';
import { analyzeHealth, type AnalysisInput } from './analyze';
import {
  dailySteps,
  FIRST_DAY,
  FIXTURE_TODAY,
  HRV_BASELINE,
  reading,
  RHR_BASELINE,
  series,
} from './fixtures';
import { addDays, localDateOf } from './stats';
import type { IntelligenceReport } from './types';

export type SelfTestResult = { name: string; passed: boolean; detail: string };

const TOOLBOX = 'androidx.health.connect.client.devtool';
const EVAL = [addDays(FIXTURE_TODAY, -3), addDays(FIXTURE_TODAY, -2), addDays(FIXTURE_TODAY, -1)];

class AssertionError extends Error {}

function check(cond: boolean, message: string): asserts cond {
  if (!cond) throw new AssertionError(message);
}
const near = (a: number | null | undefined, b: number, eps = 1e-9) => typeof a === 'number' && Math.abs(a - b) <= eps;

function run(input: Partial<AnalysisInput>): IntelligenceReport {
  return analyzeHealth({ readings: [], dailySteps: null, today: FIXTURE_TODAY, ...input });
}

const streamOf = (r: IntelligenceReport, basis: string) => r.streams.filter((s) => s.stream.basis === basis);
const one = (r: IntelligenceReport, basis: string) => {
  const s = streamOf(r, basis);
  check(s.length === 1, `expected one ${basis} stream, got ${s.length}`);
  return s[0];
};

const meta = (m: Partial<Metadata>) => m as Metadata;

const TESTS: { name: string; fn: () => string }[] = [
  {
    name: 'Toolbox origin androidx.health.connect.client.devtool is synthetic, even when entered manually',
    fn: () => {
      check(provenanceFor(meta({ dataOrigin: TOOLBOX, recordingMethod: 3 })) === 'synthetic', 'Toolbox manual record not synthetic');
      check(provenanceFor(meta({ dataOrigin: TOOLBOX, recordingMethod: 2 })) === 'synthetic', 'Toolbox automatic record not synthetic');
      check(provenanceFor(meta({ dataOrigin: 'com.example.notes', recordingMethod: 3 })) === 'manual', 'genuine manual entry became synthetic');
      const n = normalizeRestingHeartRate({
        time: '2026-06-01T07:00:00Z',
        beatsPerMinute: 60,
        metadata: meta({ dataOrigin: TOOLBOX, recordingMethod: 3 }),
      } as RecordResult<'RestingHeartRate'>);
      check(n.provenance === 'synthetic' && n.origin === TOOLBOX, 'normalized origin or provenance lost');
      check(n.recordingMethod === 3 && n.recordingMethodLabel === 'Manual entry', 'manual recording method not preserved');
      return 'synthetic before manual; origin and recording method kept';
    },
  },
  {
    name: '1. Insufficient historical observations produce no baseline',
    fn: () => {
      const values = [...Array(11).fill(null), ...RHR_BASELINE.slice(0, 10), 55, 56, 80];
      const r = run({ readings: series('restingHeartRate', values) });
      const s = one(r, 'resting_bpm');
      check(s.baseline.status === 'insufficient_data', `status ${s.baseline.status}`);
      check(s.baseline.median === null && s.baseline.mad === null, 'baseline values fabricated');
      check(s.baseline.validDays === 10, `validDays ${s.baseline.validDays}`);
      check(r.deviations.length === 0, 'deviation raised without a baseline');
      return `${s.baseline.validDays}/14 days → insufficient_data, no deviation`;
    },
  },
  {
    name: '2. Stable baseline without deviation',
    fn: () => {
      const r = run({ readings: series('restingHeartRate', [...RHR_BASELINE, 55, 56, 54]) });
      const s = one(r, 'resting_bpm');
      check(s.baseline.status === 'baseline_ready', `status ${s.baseline.status}`);
      check(s.baseline.median === 55 && s.baseline.mad === 1, `median ${s.baseline.median} mad ${s.baseline.mad}`);
      check(s.baseline.validDays === 21, `validDays ${s.baseline.validDays}`);
      check(s.baseline.window.start === FIRST_DAY && s.baseline.window.end === addDays(FIXTURE_TODAY, -4), 'window wrong');
      check(r.deviations.length === 0, 'unexpected deviation');
      check(s.persistence.classification === 'no_deviation', s.persistence.classification);
      return 'median 55, MAD 1, 21 days, evaluation days excluded from baseline';
    },
  },
  {
    name: '3. Above-baseline outlier',
    fn: () => {
      const r = run({ readings: series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63]) });
      check(r.deviations.length === 1, `deviations ${r.deviations.length}`);
      const d = r.deviations[0];
      check(d.direction === 'above' && d.date === EVAL[2], `${d.direction} ${d.date}`);
      check(d.difference === 8 && near(d.modifiedZ, (0.6745 * 8) / 1), `diff ${d.difference} z ${d.modifiedZ}`);
      check(!/diagnos|abnormal|disease|unsafe/i.test(d.explanation), 'clinical wording in explanation');
      return `z = ${d.modifiedZ.toFixed(3)}, +${d.difference} bpm`;
    },
  },
  {
    name: '4. Below-baseline outlier',
    fn: () => {
      const r = run({ readings: series('hrvRmssd', [...HRV_BASELINE, 50, 30, 51]) });
      check(r.deviations.length === 1, `deviations ${r.deviations.length}`);
      const d = r.deviations[0];
      check(d.direction === 'below' && d.date === EVAL[1], `${d.direction} ${d.date}`);
      check(d.baselineMedian === 50 && d.mad === 2 && near(d.modifiedZ, (0.6745 * -20) / 2), `z ${d.modifiedZ}`);
      return `z = ${d.modifiedZ.toFixed(3)}, ${d.difference} ms`;
    },
  },
  {
    name: '5. Zero MAD is reported unscorable, never divided by',
    fn: () => {
      const r = run({ readings: series('restingHeartRate', [...Array(21).fill(60), 70, 75, 80]) });
      const s = one(r, 'resting_bpm');
      check(s.baseline.status === 'unscorable_baseline' && s.baseline.mad === 0, `status ${s.baseline.status}`);
      check(s.evaluation.every((e) => e.status === 'not_scored' && e.modifiedZ === null), 'evaluation scored with MAD 0');
      check(r.deviations.length === 0, 'deviation with MAD 0');
      return 'unscorable_baseline, observations not scored';
    },
  },
  {
    name: '6. Persistent same-direction deviations',
    fn: () => {
      const r = run({ readings: series('restingHeartRate', [...RHR_BASELINE, 63, 64, 55]) });
      const p = one(r, 'resting_bpm').persistence;
      check(p.classification === 'repeated' && p.direction === 'above', `${p.classification} ${p.direction}`);
      check(p.dates.join() === [EVAL[0], EVAL[1]].join() && p.observedDays === 3, `dates ${p.dates}`);
      const single = one(run({ readings: series('restingHeartRate', [...RHR_BASELINE, 55, 63, 55]) }), 'resting_bpm').persistence;
      check(single.classification === 'single_day', `single-day case gave ${single.classification}`);
      const mixed = one(run({ readings: series('restingHeartRate', [...RHR_BASELINE, 63, 47, 55]) }), 'resting_bpm').persistence;
      check(mixed.classification === 'mixed_directions', `mixed case gave ${mixed.classification}`);
      return 'repeated (2 of 3), single_day and mixed_directions distinguished';
    },
  },
  {
    name: '7. Missing observations stay missing',
    fn: () => {
      const gappy = RHR_BASELINE.map((v, i) => (i % 4 === 1 ? null : v));
      const r = run({ readings: series('restingHeartRate', [...gappy, 63, null, null]) });
      const s = one(r, 'resting_bpm');
      check(s.stream.days.every((d) => d.value !== null && d.value !== 0), 'missing day filled in');
      check(s.stream.days.length === gappy.filter((v) => v !== null).length + 1, `days ${s.stream.days.length}`);
      check(s.baseline.validDays === 16 && s.baseline.status === 'baseline_ready', `validDays ${s.baseline.validDays}`);
      check(s.evaluation.filter((e) => e.status === 'missing').length === 2, 'missing days not marked missing');
      check(s.persistence.classification === 'insufficient_observations' && s.persistence.missingDays === 2, s.persistence.classification);
      return '16 valid baseline days, 2 missing evaluation days → insufficient_observations';
    },
  },
  {
    name: '8. Multi-metric same-day co-occurrence',
    fn: () => {
      const r = run({
        readings: [
          ...series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63]),
          ...series('hrvRmssd', [...HRV_BASELINE, 50, 51, 30]),
        ],
      });
      check(r.coOccurrences.length === 1, `co-occurrences ${r.coOccurrences.length}`);
      const c = r.coOccurrences[0];
      check(c.kind === 'single_day' && c.dates.join() === EVAL[2], `${c.kind} ${c.dates}`);
      check(c.metrics.length === 2 && c.members.length === 2, 'members wrong');
      check(/while/.test(c.explanation) && /does not show that one change caused another/.test(c.explanation), 'causal wording');
      check(!/caus(ed|es) by|because|leads? to|diagnos|abnormal/i.test(c.explanation), 'causal or clinical wording');
      const lone = run({ readings: series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63]) });
      check(lone.coOccurrences.length === 0, 'co-occurrence from one metric');
      return c.explanation;
    },
  },
  {
    name: '9. Repeated multi-metric co-occurrence',
    fn: () => {
      const r = run({
        readings: [
          ...series('restingHeartRate', [...RHR_BASELINE, 55, 63, 64]),
          ...series('hrvRmssd', [...HRV_BASELINE, 50, 30, 31]),
        ],
      });
      check(r.coOccurrences.length === 1, `co-occurrences ${r.coOccurrences.length}`);
      const c = r.coOccurrences[0];
      check(c.kind === 'repeated' && c.dates.join() === [EVAL[1], EVAL[2]].join(), `${c.kind} ${c.dates}`);
      check(c.members.length === 4, `members ${c.members.length}`);
      return `repeated on ${c.dates.join(', ')}`;
    },
  },
  {
    name: '10. Multiple sources and devices stay separate',
    fn: () => {
      const other = { origin: 'test.vitaliq.fixture.ring', device: { type: 4, typeLabel: 'Ring', manufacturer: 'RingCo', model: 'R1' } };
      const r = run({
        readings: [
          ...series('restingHeartRate', [...RHR_BASELINE, 55, 56, 54]),
          ...series('restingHeartRate', [...RHR_BASELINE.map((v) => v + 15), 70, 71, 69], other),
        ],
      });
      const s = streamOf(r, 'resting_bpm');
      check(s.length === 2, `streams ${s.length}`);
      const medians = s.map((x) => x.baseline.median).sort();
      check(medians.join() === '55,70', `medians ${medians}`);
      check(r.deviations.length === 0, 'merging sources produced a deviation');
      const note = r.availability.find((a) => a.metric === 'restingHeartRate')?.notes.join(' ') ?? '';
      check(/2 sources are analysed separately/.test(note), 'separation not reported');
      return 'two baselines (55 and 70), no merge';
    },
  },
  {
    name: '11. Synthetic Toolbox records are excluded',
    fn: () => {
      const toolbox = series('restingHeartRate', [...RHR_BASELINE, 90, 95, 99], {
        origin: TOOLBOX,
        provenance: provenanceFor(meta({ dataOrigin: TOOLBOX, recordingMethod: 3 })),
        recordingMethod: 3,
      });
      const r = run({ readings: toolbox, dailySteps: dailySteps(Array(24).fill(5000), [TOOLBOX]) });
      check(r.streams.filter((s) => s.stream.metric === 'restingHeartRate').length === 0, 'synthetic stream created');
      check(r.deviations.length === 0, 'synthetic deviation');
      const ex = r.exclusions.find((e) => e.reason === 'synthetic');
      check(ex?.count === 24 && ex.origins.includes(TOOLBOX), `exclusion ${JSON.stringify(ex)}`);
      const steps = r.exclusions.find((e) => e.reason === 'synthetic_in_daily_aggregate');
      check(steps?.count === 24 && one(r, 'daily_steps').stream.days.length === 0, 'synthetic step totals used');
      return '24 synthetic readings and 24 synthetic step days excluded';
    },
  },
  {
    name: 'Manual entries are kept out of automatic baselines',
    fn: () => {
      const r = run({ readings: series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63], { provenance: 'manual', recordingMethod: 3 }) });
      check(streamOf(r, 'resting_bpm').length === 0 && r.deviations.length === 0, 'manual entries baselined');
      check(r.exclusions.some((e) => e.reason === 'manual_entry' && e.count === 24), 'manual exclusion not reported');
      return '24 manual readings excluded with reason manual_entry';
    },
  },
  {
    name: '12. Heart rate series are never used as resting heart rate',
    fn: () => {
      const readings: NormalizedReading[] = Array.from({ length: 24 }, (_, i) =>
        reading('heartRate', addDays(FIRST_DAY, i), null, { detail: { samples: 120, lastSampleBpm: i === 23 ? 150 : 70 } }),
      );
      const r = run({ readings });
      check(streamOf(r, 'resting_bpm').length === 0, 'resting heart rate derived from series');
      const s = one(r, 'hr_series');
      check(s.baseline.status === 'not_baseline_eligible' && s.stream.days.every((d) => d.value === null), 'series scored');
      check(s.stream.days[0].detail?.samples === 120, 'samples not described');
      check(r.deviations.length === 0, 'deviation from heart rate series');
      return 'descriptive only: 24 days, 120 samples/day, not baseline-eligible';
    },
  },
  {
    name: '13. HRV stays RMSSD in milliseconds',
    fn: () => {
      const s = one(run({ readings: series('hrvRmssd', [...HRV_BASELINE, 50, 51, 49]) }), 'rmssd_ms');
      check(s.stream.unit === 'ms' && s.stream.label === 'Heart rate variability', `${s.stream.label} ${s.stream.unit}`);
      check(s.baseline.median === 50 && s.stream.days[0].value === HRV_BASELINE[0], 'values converted');
      return 'basis rmssd_ms, unit ms, values unchanged';
    },
  },
  {
    name: '14. Skin temperature stays a device-relative delta, per location',
    fn: () => {
      const readings = [0, 1, 2].flatMap((i) =>
        [0.1, 0.3, 0.2].map((v, j) =>
          reading('skinTemperature', addDays(FIRST_DAY, i), v, { hour: 2 + j, detail: { representation: 'delta', baselineCelsius: 33.1, location: 'Wrist' } }),
        ),
      );
      readings.push(reading('skinTemperature', FIRST_DAY, -0.5, { detail: { representation: 'delta', baselineCelsius: 31, location: 'Finger' } }));
      const r = run({ readings });
      const s = streamOf(r, 'skin_temp_delta_c');
      check(s.length === 2, `streams ${s.length} (locations merged?)`);
      const wrist = s.find((x) => x.stream.location === 'Wrist');
      check(!!wrist && near(wrist.stream.days[0].value, 0.2) && wrist.stream.days[0].readingCount === 3, 'daily median of deltas wrong');
      check(wrist.stream.unit === '°C delta', `unit ${wrist.stream.unit}`);
      check(r.streams.every((x) => x.stream.days.every((d) => d.value === null || Math.abs(d.value) < 10)), 'absolute temperature leaked');
      return 'median delta +0.2 °C per day; wrist and finger kept apart';
    },
  },
  {
    name: '15. Sleep session length and time asleep stay separate',
    fn: () => {
      const night = (i: number, stages: boolean) =>
        reading('sleepSession', addDays(FIRST_DAY, i), 480, {
          durationMinutes: 480,
          detail: { stagesPresent: stages, stageCount: stages ? 4 : 0, asleepMinutes: stages ? 420 : null },
        });
      const r = run({ readings: [night(0, true), night(1, false), night(2, true)] });
      const session = one(r, 'sleep_session_min');
      const asleep = one(r, 'sleep_asleep_min');
      check(session.stream.id !== asleep.stream.id, 'one stream for both bases');
      check(session.stream.days.map((d) => d.value).join() === '480,480,480', 'session minutes wrong');
      check(asleep.stream.days.map((d) => d.value).join() === '420,,420', `asleep ${asleep.stream.days.map((d) => d.value)}`);
      const end = localDateOf(night(0, true).end, 7200)?.date;
      check(end === FIRST_DAY && session.stream.days[0].date === FIRST_DAY, 'session not dated by its local end');
      return 'session 480 min and asleep 420 min in separate streams; no stages → asleep missing';
    },
  },
  {
    name: '16. Daily steps use the pre-aggregated totals only',
    fn: () => {
      const raw = series('steps', Array(24).fill(999999));
      const totals = [...Array(21).fill(8000).map((v, i) => v + (i % 5) * 300), 8000, null, 2000];
      const r = run({ readings: raw, dailySteps: dailySteps(totals) });
      const s = one(r, 'daily_steps');
      check(s.stream.days.length === 23, `days ${s.stream.days.length}`);
      check(s.stream.days.every((d) => d.aggregation === 'health-connect-aggregate' && d.value !== 999999), 'raw step records summed');
      check(s.evaluation[1].status === 'missing', 'missing step day filled');
      check(s.baseline.median === 8600, `median ${s.baseline.median}`);
      return `median ${s.baseline.median} steps from aggregates; raw records ignored; null day missing`;
    },
  },
  {
    name: 'Local dates follow the record UTC offset, not the UTC date',
    fn: () => {
      check(localDateOf('2026-06-21T04:30:00Z', -5 * 3600)?.date === '2026-06-20', 'negative offset');
      check(localDateOf('2026-06-20T22:30:00Z', 9 * 3600)?.date === '2026-06-21', 'positive offset');
      check(localDateOf('2026-06-20T22:30:00Z', 9 * 3600)?.basis === 'record-offset', 'basis not reported');
      const late = reading('restingHeartRate', '2026-06-20', 60, { hour: 23, minute: 30, offset: -5 * 3600 });
      const r = run({ readings: [late] });
      check(one(r, 'resting_bpm').stream.days[0].date === '2026-06-20', 'grouped by UTC date');
      return '23:30 at UTC−5 stays on its local date';
    },
  },
];

export function runSelfTests(): SelfTestResult[] {
  return TESTS.map(({ name, fn }) => {
    try {
      return { name, passed: true, detail: fn() };
    } catch (e) {
      return { name, passed: false, detail: e instanceof Error ? e.message : String(e) };
    }
  });
}
