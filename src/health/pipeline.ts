/**
 * The one integration path from a reading source to the screens:
 *
 *   source read → analyzeReadReport (Task 03) → interpret (Task 04)
 *
 * Two sources, kept in separate slots on purpose:
 *
 * - `device`: the paired VITALIQ Band, collected over the link (src/watch). The watch's
 *   readings are assembled into the same HealthReadReport a Health Connect read produces and
 *   run through the same two engines. They get no separate formatting and no separate
 *   thresholds.
 * - `phone`: the person's own Health Connect records. The Health Connect calls are injected,
 *   so this module never imports the native library and can be tested in Node.
 *
 * Nothing here recalculates statistics or interpretations: the IntelligenceReport and
 * InterpretationReport objects are kept as produced, with their derivedFrom links intact.
 * Permission requests are not made here; they belong to an explicit user action.
 *
 * A result from one source is never shown while the other is selected. That rule used to
 * protect demonstration data from being mistaken for real readings; it now protects the two
 * real sources from each other, which matters more: a watch on someone's wrist and the step
 * counter in their pocket disagree, and silently blending them would make both wrong.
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

/** Which source the screens are showing. Both are real; neither is a demonstration. */
export type ExperienceMode = 'device' | 'phone';

export type LivePhase =
  | 'idle'
  | 'loading'
  | 'unsupported'
  | 'unavailable'
  | 'permission-required'
  | 'not-paired'
  | 'out-of-range'
  | 'not-worn'
  | 'no-data'
  | 'insufficient-history'
  | 'ready'
  | 'error';

/** The Health Connect functions the phone pipeline needs. Injected so tests can use fakes. */
export type HealthConnectDeps = {
  getHealthConnectStatus: () => Promise<HealthConnectStatus>;
  getPermissionReport: () => Promise<PermissionReport>;
  readHealthData: (states: Record<HealthMetricKey, PermissionState>) => Promise<HealthReadReport>;
};

/** What a completed read of either source produced. */
export type LiveResult = {
  source: ExperienceMode;
  phase: LivePhase;
  /** Health Connect availability. Always null for the device source, which does not use it. */
  status: HealthConnectStatus | null;
  permissions: PermissionReport | null;
  read: HealthReadReport | null;
  analysis: IntelligenceReport | null;
  interpretation: InterpretationReport | null;
  error: string | null;
  completedAt: string;
};

const grantedMetrics = (p: PermissionReport | null): HealthMetricKey[] =>
  p ? HEALTH_METRICS.filter((m) => p.states[m] === 'granted') : [];

export function result(
  source: ExperienceMode,
  phase: LivePhase,
  parts: Partial<Omit<LiveResult, 'source' | 'phase' | 'completedAt'>> = {},
): LiveResult {
  return {
    source,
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

const liveResult = (phase: LivePhase, parts: Parameters<typeof result>[2] = {}) => result('phone', phase, parts);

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
 * Analyse a read report from either source. The only function that produces findings.
 *
 * `readAt` decides which local day counts as today, and it comes from the read itself rather
 * than from the moment of rendering: a report collected at 23:58 must not change meaning when
 * the screen redraws at 00:01.
 */
export function analyseRead(source: ExperienceMode, read: HealthReadReport, permissions: PermissionReport | null): LiveResult {
  const analysis = analyzeReadReport(read, new Date(read.readAt));
  const interpretation = interpret(analysis, dataContextFromRead(read, permissions));
  return result(source, phaseOf(analysis), { permissions, read, analysis, interpretation });
}

/**
 * Health Connect orchestration. Never requests permissions. With no permission granted it
 * stops at "permission-required" instead of producing an empty health report.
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
  return { ...analyseRead('phone', read, permissions), status };
}

/**
 * Deterministic fixtures through the real engines, for the developer self-tests only.
 *
 * It is NOT a mode the person can select and no screen imports it: there is no code path from
 * a rendered component to this function. It exists so the self-tests can exercise Task 03 and
 * Task 04 on inputs with known answers, built only from the exported fixture builders:
 * - resting heart rate up and HRV down on the last two fixture days (self-test 9),
 * - daily step totals with a missing day and a low last day (self-test 16),
 * - heart-rate series that stay descriptive only (self-test 12).
 */
export function runFixtureAnalysis(): { fixtureDate: string; analysis: IntelligenceReport; interpretation: InterpretationReport } {
  const analysis = analyzeHealth({
    readings: [
      ...series('restingHeartRate', [...RHR_BASELINE, 55, 63, 64]),
      ...series('hrvRmssd', [...HRV_BASELINE, 50, 30, 31]),
      ...Array.from({ length: 24 }, (_, k) =>
        reading('heartRate', addDays(FIRST_DAY, k), null, { detail: { samples: 120, lastSampleBpm: 70 } }),
      ),
    ],
    dailySteps: dailySteps([...Array(21).fill(8000).map((v: number, i: number) => v + (i % 5) * 300), 8000, null, 2000]),
    today: FIXTURE_TODAY,
  });
  return { fixtureDate: FIXTURE_TODAY, analysis, interpretation: interpret(analysis) };
}

/** What the screens should show for the chosen source. A result from the other is never returned. */
export type ActiveHealth = { mode: ExperienceMode; live: LiveResult | null };

export function activeHealth(mode: ExperienceMode, device: LiveResult | null, phone: LiveResult | null): ActiveHealth {
  const chosen = mode === 'device' ? device : phone;
  // Belt and braces: a result carries the source that produced it, and a slot holding the
  // wrong one is treated as empty rather than rendered under the other source's name.
  return { mode, live: chosen && chosen.source === mode ? chosen : null };
}

export function activeInterpretation(a: ActiveHealth): InterpretationReport | null {
  return a.live?.interpretation ?? null;
}

export function activeAnalysis(a: ActiveHealth): IntelligenceReport | null {
  return a.live?.analysis ?? null;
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

export function loadingDevice(prev: LiveResult | null): LiveResult {
  return result('device', 'loading', { permissions: prev?.permissions ?? null });
}
