/**
 * The one integration path from Health Connect to the screens:
 *
 *   Health Connect read (Task 02) → analyzeReadReport (Task 03) → interpret (Task 04)
 *
 * Two execution paths, kept separate on purpose:
 *
 * - runLivePipeline: reads the person's own Health Connect records. The Health Connect calls are
 *   injected, so this module never imports the native library and can be tested in Node.
 * - runEngineDemo: runs the Task 03 synthetic fixtures through analyzeHealth → interpret. It never
 *   calls readHealthData, and its result is always labelled engine-demo.
 *
 * Nothing here recalculates statistics or interpretations: the IntelligenceReport and
 * InterpretationReport objects are kept as produced, with their derivedFrom links intact.
 * Permission requests are not made here; they belong to an explicit user action.
 */
import type { HealthConnectStatus } from './health-connect.types';
import { errorMessage } from './health-connect.types';
import { HEALTH_METRICS, type HealthMetricKey, type HealthReadReport, type PermissionReport, type PermissionState } from './health-data.types';
import { analyzeHealth, analyzeReadReport } from './intelligence/analyze';
import { addDays } from './intelligence/stats';
import { dailySteps, FIRST_DAY, FIXTURE_TODAY, HRV_BASELINE, reading, RHR_BASELINE, series } from './intelligence/fixtures';
import type { IntelligenceReport } from './intelligence/types';
import { dataContextFromRead, interpret } from './interpretation/interpret';
import type { InterpretationReport } from './interpretation/types';

/** The experience the person chose. This is not Health Connect availability. */
export type ExperienceMode = 'live' | 'engine-demo' | 'sample-preview';

export type LivePhase =
  | 'idle'
  | 'loading'
  | 'unsupported'
  | 'unavailable'
  | 'permission-required'
  | 'no-data'
  | 'insufficient-history'
  | 'ready'
  | 'error';

/** The Health Connect functions the live pipeline needs. Injected so tests can use fakes. */
export type HealthConnectDeps = {
  getHealthConnectStatus: () => Promise<HealthConnectStatus>;
  getPermissionReport: () => Promise<PermissionReport>;
  readHealthData: (states: Record<HealthMetricKey, PermissionState>) => Promise<HealthReadReport>;
};

export type LiveResult = {
  source: 'live';
  phase: LivePhase;
  status: HealthConnectStatus | null;
  permissions: PermissionReport | null;
  read: HealthReadReport | null;
  analysis: IntelligenceReport | null;
  interpretation: InterpretationReport | null;
  error: string | null;
  completedAt: string;
};

export type EngineDemoResult = {
  source: 'engine-demo';
  /** Fixed historical date of the synthetic fixtures, not today's date. */
  fixtureDate: string;
  label: string;
  analysis: IntelligenceReport;
  interpretation: InterpretationReport;
};

export const ENGINE_DEMO_LABEL = 'DEMONSTRATION DATA — SYNTHETIC FIXTURES';
export const SAMPLE_PREVIEW_LABEL = 'SAMPLE DESIGN PREVIEW — NOT CONNECTED HEALTH DATA';

const grantedMetrics = (p: PermissionReport | null): HealthMetricKey[] =>
  p ? HEALTH_METRICS.filter((m) => p.states[m] === 'granted') : [];

function liveResult(phase: LivePhase, parts: Partial<Omit<LiveResult, 'source' | 'phase' | 'completedAt'>> = {}): LiveResult {
  return {
    source: 'live',
    phase,
    status: parts.status ?? null,
    permissions: parts.permissions ?? null,
    read: parts.read ?? null,
    analysis: parts.analysis ?? null,
    interpretation: parts.interpretation ?? null,
    error: parts.error ?? null,
    completedAt: new Date().toISOString(),
  };
}

/**
 * Phase of a completed analysis. No eligible stream with an observation is "no-data"; eligible
 * streams without any formed baseline are "insufficient-history". Nothing here judges the values.
 */
export function phaseOf(analysis: IntelligenceReport): LivePhase {
  const eligible = analysis.streams.filter((a) => a.stream.baselineEligible && a.stream.days.some((d) => d.value !== null));
  if (!eligible.length) return 'no-data';
  const formed = eligible.some((a) => a.baseline.status === 'baseline_ready' || a.baseline.status === 'unscorable_baseline');
  return formed ? 'ready' : 'insufficient-history';
}

/**
 * Live orchestration. Never requests permissions. With no permission granted it stops at
 * "permission-required" instead of producing an empty health report.
 */
export async function runLivePipeline(deps: HealthConnectDeps, opts: { permissions?: PermissionReport } = {}): Promise<LiveResult> {
  let status: HealthConnectStatus;
  try {
    status = await deps.getHealthConnectStatus();
  } catch (e) {
    return liveResult('error', { error: errorMessage(e) });
  }
  if (status.availability === 'unsupported-platform') return liveResult('unsupported', { status });
  if (status.availability !== 'available' || !status.initialized) {
    return liveResult('unavailable', { status, error: status.error });
  }

  let permissions: PermissionReport;
  try {
    permissions = opts.permissions ?? (await deps.getPermissionReport());
  } catch (e) {
    return liveResult('error', { status, error: errorMessage(e) });
  }
  if (!grantedMetrics(permissions).length) {
    return liveResult(permissions.error ? 'error' : 'permission-required', { status, permissions, error: permissions.error });
  }

  let read: HealthReadReport;
  try {
    read = await deps.readHealthData(permissions.states);
  } catch (e) {
    return liveResult('error', { status, permissions, error: errorMessage(e) });
  }
  // "Today" for the analysis is the local date of the read itself, not of a later render.
  const analysis = analyzeReadReport(read, new Date(read.readAt));
  const interpretation = interpret(analysis, dataContextFromRead(read, permissions));
  return liveResult(phaseOf(analysis), { status, permissions, read, analysis, interpretation });
}

/**
 * Inputs for the engine demonstration, assembled only from the exported Task 03 fixture builders
 * and baselines, with the same evaluation values the Task 03 self-tests use:
 * - resting heart rate up and HRV down on the last two fixture days (self-test 9),
 * - daily step totals with a missing day and a low last day (self-test 16),
 * - heart-rate series that stay descriptive only (self-test 12).
 */
function engineDemoInput() {
  return {
    readings: [
      ...series('restingHeartRate', [...RHR_BASELINE, 55, 63, 64]),
      ...series('hrvRmssd', [...HRV_BASELINE, 50, 30, 31]),
      ...Array.from({ length: 24 }, (_, k) =>
        reading('heartRate', addDays(FIRST_DAY, k), null, { detail: { samples: 120, lastSampleBpm: 70 } }),
      ),
    ],
    dailySteps: dailySteps([...Array(21).fill(8000).map((v: number, i: number) => v + (i % 5) * 300), 8000, null, 2000]),
    today: FIXTURE_TODAY,
  };
}

/** Synthetic fixtures through the real engines. Never touches Health Connect. */
export function runEngineDemo(): EngineDemoResult {
  const analysis = analyzeHealth(engineDemoInput());
  return {
    source: 'engine-demo',
    fixtureDate: FIXTURE_TODAY,
    label: ENGINE_DEMO_LABEL,
    analysis,
    interpretation: interpret(analysis),
  };
}

/** What the screens should show for the chosen mode. A result from another mode is never returned. */
export type ActiveHealth =
  | { mode: 'live'; live: LiveResult | null }
  | { mode: 'engine-demo'; demo: EngineDemoResult | null }
  | { mode: 'sample-preview' };

export function activeHealth(mode: ExperienceMode, live: LiveResult | null, demo: EngineDemoResult | null): ActiveHealth {
  if (mode === 'live') return { mode, live: live && live.source === 'live' ? live : null };
  if (mode === 'engine-demo') return { mode, demo: demo && demo.source === 'engine-demo' ? demo : null };
  return { mode };
}

/** The interpretation report for the active mode, or null. Sample preview never has one. */
export function activeInterpretation(a: ActiveHealth): InterpretationReport | null {
  if (a.mode === 'live') return a.live?.interpretation ?? null;
  if (a.mode === 'engine-demo') return a.demo?.interpretation ?? null;
  return null;
}

export function activeAnalysis(a: ActiveHealth): IntelligenceReport | null {
  if (a.mode === 'live') return a.live?.analysis ?? null;
  if (a.mode === 'engine-demo') return a.demo?.analysis ?? null;
  return null;
}

/** True when the set of granted metrics differs between two permission checks. */
export function permissionsChanged(prev: PermissionReport | null, next: PermissionReport): boolean {
  const a = grantedMetrics(prev).join();
  const b = grantedMetrics(next).join();
  return a !== b;
}

/**
 * Applied when the foreground permission check finds a change. Data read under the old
 * permissions is cleared at once so a revoked metric cannot stay on screen while the
 * fresh read runs.
 */
export function invalidateLive(prev: LiveResult | null, next: PermissionReport): LiveResult {
  return liveResult('loading', { status: prev?.status ?? null, permissions: next });
}

export function loadingLive(prev: LiveResult | null): LiveResult {
  return liveResult('loading', { status: prev?.status ?? null, permissions: prev?.permissions ?? null });
}
