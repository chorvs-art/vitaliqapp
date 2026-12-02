/**
 * Pure view models for the redesigned Health and Metrics screens. They only select and count
 * values the engine (or the labelled sample) already produced: nothing here scores, estimates or
 * fills in a reading. No React, so the self-test runs in Node and on the dev screen.
 */
import type { MascotAction, MascotPose } from '@/components/ui/mascot';
import type { StatusKind } from '@/components/ui/status-mark';
import type { MetricKey, Scenario } from '@/data/sample';
import type { MetricRowModel } from '@/health/dashboard';
import type { HealthMetricKey } from '@/health/health-data.types';
import type { IntelligenceReport, StreamAnalysis } from '@/health/intelligence/types';
import type { ActiveHealth, LivePhase } from '@/health/pipeline';
import { faceMascot } from '@/watch/face-mascot';
import { faceModel } from '@/watch/face-model';
import type { SelfTestResult } from '@/health/intelligence/self-test';

export type OrbitItem = {
  key: string;
  metric: HealthMetricKey | MetricKey;
  label: string;
  status: StatusKind;
};

/**
 * A stream's status on its latest evaluated day, exactly as the engine scored it. Evaluation days
 * are oldest first. Streams that never form a baseline are `descriptive`.
 */
export function streamStatus(a: StreamAnalysis): StatusKind {
  if (!a.stream.baselineEligible) return 'descriptive';
  const last = a.evaluation[a.evaluation.length - 1];
  return last ? last.status : 'not_scored';
}

/** The modified Z of the latest evaluated day, or null when that day was not scored. */
export function latestZ(a: StreamAnalysis): number | null {
  return a.evaluation[a.evaluation.length - 1]?.modifiedZ ?? null;
}

export function orbitFromAnalysis(analysis: IntelligenceReport): OrbitItem[] {
  return analysis.streams.map((a) => ({
    key: a.stream.id,
    metric: a.stream.metric,
    label: a.stream.label,
    status: streamStatus(a),
  }));
}

/**
 * Sample preview: a reading is "changed" only when the scenario's own pattern lists it as moving
 * away from normal. That is the sample's story (one short night flags nothing), not a new rule.
 */
export function sampleStatus(scenario: Scenario, key: MetricKey): StatusKind {
  return scenario.pattern?.changes.some((c) => c.key === key && c.direction === 'away') ? 'deviation' : 'within_baseline';
}

const ORDER: StatusKind[] = ['deviation', 'within_baseline', 'missing', 'not_scored', 'descriptive'];

/** Non-zero counts per status, in reading order: changes first. */
export function statusCounts(items: readonly { status: StatusKind }[]): { status: StatusKind; count: number }[] {
  return ORDER.map((status) => ({ status, count: items.filter((i) => i.status === status).length })).filter((c) => c.count > 0);
}

const PREFERRED: HealthMetricKey[] = ['sleepSession', 'restingHeartRate', 'steps'];

/**
 * Up to three readings for the Health summary strip: sleep, resting heart rate and steps when they
 * have a value, then the next streams that do. The heart-rate series is left out because its
 * "value" is a sample count, not a reading.
 */
export function summaryPicks(rows: readonly MetricRowModel[], n = 3): MetricRowModel[] {
  const valued = rows.filter((r) => r.latest !== null && r.basis !== 'hr_series');
  const picked: MetricRowModel[] = [];
  for (const m of PREFERRED) {
    const r = valued.find((x) => x.metric === m && !picked.includes(x));
    if (r) picked.push(r);
  }
  for (const r of valued) {
    if (picked.length >= n) break;
    if (!picked.includes(r)) picked.push(r);
  }
  return picked.slice(0, n);
}

/**
 * The mascot's pose for a live phase, following the mascot spec. Data state only: it never reacts
 * to what the readings say, so no pose means "your readings look good or bad". Null (engine demo,
 * sample) and ready are the Calm default.
 */
export function mascotPose(phase: LivePhase | null): MascotPose {
  switch (phase) {
    case null:
    case 'ready':
      return 'calm';
    case 'idle':
    case 'no-data':
      return 'resting';
    case 'loading':
    case 'insufficient-history': // still learning the baseline
      return 'working';
    case 'permission-required':
      return 'patient'; // its artwork already points, at the button below
    default:
      return 'apologetic'; // unsupported, unavailable, error
  }
}

/** The one-shot action that goes with a phase: errors Slump. Everything else has none. */
export function mascotAction(phase: LivePhase | null): MascotAction | null {
  return phase === 'error' || phase === 'unavailable' || phase === 'unsupported' ? 'slump' : null;
}

/**
 * The mascot for the active source. With the band as the source it is the band's own Today-face
 * mascot (faceMascot), so Health, Insights and the watch show the same pose. Health Connect has
 * no watch face to match, so it keeps following the data state only.
 */
export function heroMascot(active: ActiveHealth): { pose: MascotPose; action: MascotAction | null; replayKey?: string } {
  const phase = active.live?.phase ?? 'loading';
  if (active.mode === 'device') {
    const m = faceMascot('today', faceModel(active.live), phase);
    return { pose: m.pose, action: m.action, replayKey: m.key };
  }
  return { pose: mascotPose(phase), action: mascotAction(phase) };
}

export function runOverviewSelfTests(): SelfTestResult[] {
  const row = (streamId: string, metric: HealthMetricKey, latest: boolean, basis = 'x') =>
    ({ streamId, metric, basis, latest: latest ? { date: '2026-12-01', text: '1' } : null }) as unknown as MetricRowModel;
  const evalOf = (statuses: StatusKind[], eligible = true) =>
    ({
      stream: { baselineEligible: eligible },
      evaluation: statuses.map((status) => ({ status, modifiedZ: status === 'deviation' ? 4 : 0.5 })),
    }) as unknown as StreamAnalysis;
  const scenario = (changes: { key: MetricKey; direction: 'away' | 'toward' }[] | null) =>
    ({ pattern: changes ? { changes } : null }) as unknown as Scenario;

  const cases: [string, () => boolean][] = [
    ['status: latest evaluated day wins', () => streamStatus(evalOf(['deviation', 'within_baseline'])) === 'within_baseline'],
    ['status: ineligible stream is descriptive', () => streamStatus(evalOf(['deviation'], false)) === 'descriptive'],
    ['status: no evaluation is not scored', () => streamStatus(evalOf([])) === 'not_scored'],
    ['z: taken from the latest day, null when none', () => latestZ(evalOf(['within_baseline', 'deviation'])) === 4 && latestZ(evalOf([])) === null],
    [
      'counts: changes first, zero counts dropped',
      () => {
        const c = statusCounts([{ status: 'within_baseline' }, { status: 'deviation' }, { status: 'within_baseline' }]);
        return c.length === 2 && c[0].status === 'deviation' && c[1].count === 2;
      },
    ],
    [
      'summary: preferred order, then fill, never the HR series or empty rows',
      () => {
        const p = summaryPicks([
          row('hr', 'heartRate', true, 'hr_series'),
          row('st', 'steps', true),
          row('hrv', 'hrvRmssd', true),
          row('sl', 'sleepSession', true),
          row('rhr', 'restingHeartRate', false),
        ]);
        return p.map((r) => r.streamId).join(',') === 'sl,st,hrv';
      },
    ],
    [
      'mascot: pose follows data state only',
      () =>
        mascotPose(null) === 'calm' &&
        mascotPose('ready') === 'calm' &&
        mascotPose('idle') === 'resting' &&
        mascotPose('no-data') === 'resting' &&
        mascotPose('loading') === 'working' &&
        mascotPose('insufficient-history') === 'working' &&
        mascotPose('permission-required') === 'patient' &&
        mascotPose('error') === 'apologetic' &&
        mascotPose('unsupported') === 'apologetic' &&
        mascotAction('error') === 'slump' &&
        mascotAction('ready') === null &&
        mascotAction('permission-required') === null,
    ],
    [
      'sample: only patterns moving away count as changed',
      () =>
        sampleStatus(scenario([{ key: 'rhr', direction: 'away' }]), 'rhr') === 'deviation' &&
        sampleStatus(scenario([{ key: 'rhr', direction: 'toward' }]), 'rhr') === 'within_baseline' &&
        sampleStatus(scenario(null), 'sleep') === 'within_baseline',
    ],
  ];
  return cases.map(([name, run]) => {
    let passed = false;
    try {
      passed = run();
    } catch {
      passed = false;
    }
    return { name: `overview · ${name}`, passed, detail: passed ? 'ok' : 'unexpected result' };
  });
}
