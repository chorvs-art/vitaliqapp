/**
 * Developer-only integration self-tests for Task 05: pipeline orchestration with fake Health
 * Connect dependencies, source isolation, the Coach and evidence resolution. Deterministic; runs
 * in Node via `node scripts/test-integration.mjs` without any native module.
 */
import { ASK_FALLBACK, ASK_REPLIES, TODAY_METRICS } from '../data/sample';
import { answerQuestion, classifyQuestion, COACH_SUGGESTIONS, suggestionsFor, type CoachContext } from './coach';
import { metricRows, livePhaseMessage, experienceLabel } from './dashboard';
import { evidenceHref, referencesFor, resolveReferenceIds } from './evidence';
import type { HealthConnectStatus } from './health-connect.types';
import {
  HEALTH_METRICS,
  type DailySteps,
  type HealthMetricKey,
  type HealthReadReport,
  type NormalizedReading,
  type PermissionReport,
  type PermissionState,
} from './health-data.types';
import { FIXTURE_ORIGIN, HRV_BASELINE, RHR_BASELINE, series } from './intelligence/fixtures';
import type { SelfTestResult } from './intelligence/self-test';
import { REFERENCE_IDS } from './interpretation/references';
import { checkText } from './interpretation/safety';
import type { InterpretationReport } from './interpretation/types';
import { emptyResult, summarize } from './normalize';
import {
  activeAnalysis,
  activeHealth,
  activeInterpretation,
  analyseRead,
  invalidateLive,
  permissionsChanged,
  runFixtureAnalysis,
  runLivePipeline,
  type HealthConnectDeps,
  type LiveResult,
} from './pipeline';
import type { WatchStatus, WatchSync } from '../watch/link-protocol';
import { permissionsFromWatch, readReportFromWatch } from '../watch/to-read-report';

class AssertionError extends Error {}
function check(cond: boolean, message: string): asserts cond {
  if (!cond) throw new AssertionError(message);
}

const LIVE_ORIGIN: string = 'com.example.livewatch';
const TOOLBOX = 'androidx.health.connect.client.devtool';
/** A read at 10:00 local time on the fixture date, so analysis dates line up with fixture data. */
const READ_AT = new Date(2026, 5, 30, 10, 0, 0).toISOString();

const STATUS_OK: HealthConnectStatus = {
  platform: 'android',
  availability: 'available',
  sdkStatus: 3,
  sdkStatusLabel: 'SDK_AVAILABLE',
  initialized: true,
  error: null,
  checkedAt: READ_AT,
};

const perms = (granted: readonly HealthMetricKey[], other: PermissionState = 'not-granted'): PermissionReport => ({
  states: Object.fromEntries(HEALTH_METRICS.map((m) => [m, granted.includes(m) ? 'granted' : other])) as Record<HealthMetricKey, PermissionState>,
  error: null,
  checkedAt: READ_AT,
});
const ALL = perms(HEALTH_METRICS);

/** A Task 02-shaped report: metrics outside `states` are left unread, like the real reader. */
function report(readings: NormalizedReading[], states: Record<HealthMetricKey, PermissionState>, steps: DailySteps[] | null = null): HealthReadReport {
  const metrics = Object.fromEntries(
    HEALTH_METRICS.map((m) => {
      if (states[m] !== 'granted') return [m, emptyResult(m, 'not-granted')];
      const mine = readings.filter((r) => r.metric === m);
      return [m, summarize(m, mine, mine.length, false)];
    }),
  ) as HealthReadReport['metrics'];
  return {
    window: { start: new Date(Date.parse(READ_AT) - 30 * 86400000).toISOString(), end: READ_AT },
    metrics,
    dailySteps: states.steps === 'granted' ? steps : null,
    dailyStepsError: null,
    readAt: READ_AT,
  };
}

type Calls = { status: number; permissions: number; read: number };
function fakeDeps(o: {
  status?: HealthConnectStatus;
  permissions?: PermissionReport;
  readings?: NormalizedReading[];
  steps?: DailySteps[] | null;
  readError?: string;
}): { deps: HealthConnectDeps; calls: Calls } {
  const calls: Calls = { status: 0, permissions: 0, read: 0 };
  const deps: HealthConnectDeps = {
    getHealthConnectStatus: async () => {
      calls.status += 1;
      return o.status ?? STATUS_OK;
    },
    getPermissionReport: async () => {
      calls.permissions += 1;
      return o.permissions ?? ALL;
    },
    readHealthData: async (states) => {
      calls.read += 1;
      if (o.readError) throw new Error(o.readError);
      return report(o.readings ?? [], states, o.steps ?? null);
    },
  };
  return { deps, calls };
}

const live = (vals: (number | null)[], metric: HealthMetricKey = 'restingHeartRate') => series(metric, vals, { origin: LIVE_ORIGIN });
const LIVE_FINDINGS = () => [...live([...RHR_BASELINE, 55, 63, 64]), ...live([...HRV_BASELINE, 50, 30, 31], 'hrvRmssd')];

const allOrigins = (r: LiveResult) => (r.analysis?.streams ?? []).flatMap((a) => a.stream.origins);

function coachCtx(mode: CoachContext['mode'], interpretation: InterpretationReport | null, phase: CoachContext['phase'] = 'ready'): CoachContext {
  return { mode, phase, interpretation, statusMessage: null };
}

const WATCH_ORIGIN = 'com.vitaliq.band';

const WATCH_STATUS: WatchStatus = {
  name: 'VITALIQ Band',
  model: 'VQ-B2',
  manufacturer: 'VITALIQ',
  firmware: '2.4.1',
  battery: 78,
  charging: false,
  worn: true,
  revision: 7,
  changedAt: READ_AT,
  syncing: false,
  pairedPhones: [],
};

/** A collection from the watch carrying the same findings the Health Connect fixtures carry. */
function watchSync(readings?: NormalizedReading[]): WatchSync {
  const body = readings ?? [
    ...series('restingHeartRate', [...RHR_BASELINE, 55, 63, 64], { origin: WATCH_ORIGIN }),
    ...series('hrvRmssd', [...HRV_BASELINE, 50, 30, 31], { origin: WATCH_ORIGIN }),
  ];
  return { revision: 7, changed: true, device: WATCH_STATUS, readings: body, dailySteps: [], zoneOffsetSeconds: 8 * 3600 };
}

/** The watch collection, assembled and analysed exactly as the app does it. */
function deviceResult(sync: WatchSync = watchSync()): LiveResult {
  const read = readReportFromWatch(sync, READ_AT);
  return analyseRead('device', read, permissionsFromWatch(sync.readings, READ_AT));
}

/** The watch's interpretation report. Throws rather than returning null: a run that cannot
 *  analyse the watch fixtures is a broken test, not a passing one. */
function deviceReport(): InterpretationReport {
  const r = deviceResult().interpretation;
  check(r !== null, 'the watch fixtures produced no interpretation');
  return r;
}

const TESTS: { name: string; fn: () => Promise<string> | string }[] = [
  {
    name: 'P1. Live orchestration reaches Task 03 and Task 04 with read-time date',
    fn: async () => {
      const { deps, calls } = fakeDeps({ readings: LIVE_FINDINGS() });
      const r = await runLivePipeline(deps);
      check(r.source === 'phone' && r.phase === 'ready', `${r.source} ${r.phase}`);
      check(calls.status === 1 && calls.permissions === 1 && calls.read === 1, JSON.stringify(calls));
      check(r.analysis?.today === '2026-06-30', `today ${r.analysis?.today}`);
      check(!!r.interpretation && r.interpretation.items.some((i) => i.kind === 'co_occurrence'), 'no co-occurrence');
      for (const i of r.interpretation.items) for (const d of i.derivedFrom.deviations) check(r.analysis.deviations.includes(d), 'derivedFrom broken');
      return `${r.analysis.deviations.length} deviations, ${r.interpretation.items.length} interpretations`;
    },
  },
  {
    name: 'P2. Unsupported platform and unavailable Health Connect stop before reading',
    fn: async () => {
      const a = fakeDeps({ status: { ...STATUS_OK, platform: 'web', availability: 'unsupported-platform', initialized: false } });
      const ra = await runLivePipeline(a.deps);
      check(ra.phase === 'unsupported' && a.calls.permissions === 0 && a.calls.read === 0 && !ra.interpretation, `unsupported ${ra.phase}`);
      const b = fakeDeps({ status: { ...STATUS_OK, availability: 'update-required', sdkStatus: 2, sdkStatusLabel: 'SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED', initialized: false } });
      const rb = await runLivePipeline(b.deps);
      check(rb.phase === 'unavailable' && b.calls.read === 0, `unavailable ${rb.phase}`);
      check(/cannot currently be retrieved/.test(livePhaseMessage(rb).body), 'message');
      return 'unsupported and unavailable, no read';
    },
  },
  {
    name: 'P3. No permissions → permission-required, no health report',
    fn: async () => {
      const { deps, calls } = fakeDeps({ permissions: perms([]), readings: LIVE_FINDINGS() });
      const r = await runLivePipeline(deps);
      check(r.phase === 'permission-required' && calls.read === 0, `${r.phase} reads ${calls.read}`);
      check(r.read === null && r.analysis === null && r.interpretation === null, 'report manufactured');
      return 'permission-required';
    },
  },
  {
    name: 'P4. Partial permissions continue and warn about the rest',
    fn: async () => {
      const { deps } = fakeDeps({ permissions: perms(['restingHeartRate']), readings: LIVE_FINDINGS() });
      const r = await runLivePipeline(deps);
      check(r.phase === 'ready', r.phase);
      check(!r.analysis?.streams.some((a) => a.stream.metric === 'hrvRmssd'), 'ungranted metric analysed');
      const warned = r.interpretation?.dataQuality.filter((w) => w.code === 'permission_unavailable').map((w) => w.metric) ?? [];
      check(warned.length === 6 && !warned.includes('restingHeartRate'), `warned ${warned}`);
      return `${warned.length} metrics flagged as not granted`;
    },
  },
  {
    name: 'P5. Granted but empty → no-data, nothing fabricated',
    fn: async () => {
      const { deps } = fakeDeps({ readings: [] });
      const r = await runLivePipeline(deps);
      check(r.phase === 'no-data', r.phase);
      check(r.analysis?.streams.length === 0 && r.analysis.deviations.length === 0, 'streams fabricated');
      check(r.interpretation?.items.length === 1 && r.interpretation.items[0].kind === 'no_findings', 'items');
      check(metricRows(r.analysis).length === 0, 'rows fabricated');
      return 'no-data with a single no_findings item';
    },
  },
  {
    name: 'P6. Read failure → honest error state',
    fn: async () => {
      const { deps } = fakeDeps({ readError: 'Health Connect timed out' });
      const r = await runLivePipeline(deps);
      check(r.phase === 'error' && r.error === 'Health Connect timed out' && r.analysis === null && r.interpretation === null, `${r.phase} ${r.error}`);
      check(/failed \(Health Connect timed out\)/.test(livePhaseMessage(r).body), 'message');
      return r.error;
    },
  },
  {
    name: 'P7. Insufficient history → insufficient-history, no fabricated baseline',
    fn: async () => {
      const vals = [...Array(11).fill(null), ...RHR_BASELINE.slice(0, 10), 55, 56, 80];
      const { deps } = fakeDeps({ readings: live(vals) });
      const r = await runLivePipeline(deps);
      check(r.phase === 'insufficient-history', r.phase);
      const b = r.analysis?.streams[0].baseline;
      check(b?.status === 'insufficient_data' && b.median === null, 'baseline fabricated');
      const row = metricRows(r.analysis!)[0];
      check(row.baselineText === 'Still learning your usual: 10 of 14 days' && row.latest?.text === '80 bpm', `${row.baselineText} / ${row.latest?.text}`);
      check(/at least 14 days of readings/.test(livePhaseMessage(r).body), 'requirements text');
      return row.baselineText;
    },
  },
  {
    name: 'P8. Fixture inputs run through Task 03 and Task 04 with known answers',
    fn: () => {
      const d = runFixtureAnalysis();
      check(d.fixtureDate === '2026-06-30', d.fixtureDate);
      check(d.analysis.deviations.length > 0 && d.interpretation.items.some((i) => i.kind === 'co_occurrence' && i.derivedFrom.coOccurrence?.kind === 'repeated'), 'no repeated co-occurrence');
      check(d.interpretation.safety.violations.length === 0, 'safety violations');
      check(d.analysis.streams.some((a) => a.stream.basis === 'hr_series' && !a.stream.baselineEligible), 'descriptive HR missing');
      return `${d.analysis.deviations.length} deviations, ${d.interpretation.items.length} interpretations`;
    },
  },
  {
    name: 'S9. Watch readings run through the same two engines and carry their source',
    fn: () => {
      const d = deviceResult();
      check(d.source === 'device' && d.phase === 'ready', `${d.source} ${d.phase}`);
      // The findings must be ones the engine derived, not anything the watch asserted.
      check(!!d.analysis?.deviations.length, 'no deviations from watch readings');
      check(d.interpretation?.items.some((i) => i.kind === 'co_occurrence') === true, 'no co-occurrence');
      check(d.interpretation!.safety.violations.length === 0, 'safety violations');
      check(experienceLabel('device') === 'VITALIQ Band', experienceLabel('device'));
      check(experienceLabel('phone') === 'Health Connect on this phone', experienceLabel('phone'));
      return `${d.analysis!.deviations.length} deviations from the watch`;
    },
  },
  {
    name: 'S10. Collecting from the watch never touches Health Connect',
    fn: async () => {
      const { deps, calls } = fakeDeps({ readings: LIVE_FINDINGS() });
      const d = deviceResult();
      check(calls.status + calls.permissions + calls.read === 0, 'the device path touched Health Connect');
      check(allOrigins(d).every((o) => o === WATCH_ORIGIN), `watch origins ${allOrigins(d)}`);
      const r = await runLivePipeline(deps);
      const origins = allOrigins(r);
      check(origins.length > 0 && origins.every((o) => o === LIVE_ORIGIN) && !origins.includes(FIXTURE_ORIGIN), `origins ${origins}`);
      check(!origins.includes(WATCH_ORIGIN), 'watch readings reached the phone source');
      return `phone origins: ${[...new Set(origins)].join(', ')}`;
    },
  },
  {
    name: 'S11. Synthetic Health Connect records are excluded from live analysis',
    fn: async () => {
      const toolbox = series('restingHeartRate', [...RHR_BASELINE, 90, 95, 99], { origin: TOOLBOX, provenance: 'synthetic', recordingMethod: 3 });
      const { deps } = fakeDeps({ readings: [...toolbox, ...live([...RHR_BASELINE, 55, 56, 54])] });
      const r = await runLivePipeline(deps);
      check(!allOrigins(r).includes(TOOLBOX), 'Toolbox origin in a stream');
      check(r.analysis?.exclusions.some((e) => e.reason === 'synthetic' && e.count === 24) === true, 'not excluded');
      check(r.analysis.deviations.length === 0, 'synthetic outliers produced deviations');
      check(r.interpretation?.dataQuality.some((w) => w.code === 'synthetic_excluded') === true, 'not disclosed');
      return '24 Toolbox records excluded and disclosed';
    },
  },
  {
    name: 'S12. Switching source cannot show the other sources report',
    fn: async () => {
      const d = deviceResult();
      const { deps } = fakeDeps({ readings: LIVE_FINDINGS() });
      const l = await runLivePipeline(deps);
      check(activeInterpretation(activeHealth('device', d, l)) === d.interpretation, 'wrong report for the watch');
      check(activeInterpretation(activeHealth('phone', d, l)) === l.interpretation, 'wrong report for the phone');
      // An empty slot stays empty rather than borrowing the other source's result.
      check(activeInterpretation(activeHealth('device', null, l)) === null, 'phone report shown as the watch');
      check(activeAnalysis(activeHealth('phone', d, null)) === null, 'watch report shown as the phone');
      return 'each source exposes only its own report';
    },
  },
  {
    name: 'S13. A result tagged with the wrong source is never rendered',
    fn: async () => {
      const { deps } = fakeDeps({ readings: LIVE_FINDINGS() });
      const l = await runLivePipeline(deps);
      // The tag on the result decides, not the slot it was put in.
      const a = activeHealth('device', l, null);
      check(a.live === null && activeInterpretation(a) === null, 'a phone result was shown as the watch');
      const b = activeHealth('phone', null, deviceResult());
      check(b.live === null && activeAnalysis(b) === null, 'a watch result was shown as the phone');
      return 'mis-tagged results are dropped';
    },
  },
  {
    name: 'S14. A revoked permission clears data before the re-read',
    fn: async () => {
      const { deps } = fakeDeps({ readings: LIVE_FINDINGS() });
      const prev = await runLivePipeline(deps);
      const revoked = perms(['hrvRmssd']);
      check(permissionsChanged(prev.permissions, revoked), 'change not detected');
      check(!permissionsChanged(prev.permissions, ALL), 'false change');
      const cleared = invalidateLive(prev, revoked);
      check(cleared.phase === 'loading' && cleared.read === null && cleared.analysis === null && cleared.interpretation === null, 'stale data kept');
      check(activeInterpretation(activeHealth('phone', null, cleared)) === null, 'stale interpretation visible');
      return 'cleared to loading with no data';
    },
  },
  {
    name: 'C15. Coach answers all five categories from interpretation fields',
    fn: () => {
      const r = deviceReport();
      const cats = COACH_SUGGESTIONS.map(classifyQuestion);
      check(cats.join() === 'changed,baseline,repeated,meaning,limitations', `categories ${cats}`);
      const co = r.items.find((i) => i.kind === 'co_occurrence' && i.status === 'ok');
      check(!!co, 'no co-occurrence item');
      const ans = COACH_SUGGESTIONS.map((q) => answerQuestion(q, coachCtx('device', r)));
      check(ans[0].text.includes(co.whatChanged ?? '#'), 'changed not from whatChanged');
      check(ans[1].text.includes(co.comparison ?? '#'), 'baseline not from comparison');
      check(ans[2].text.includes(co.persistenceText ?? '#'), 'repeated not from persistenceText');
      check(ans[3].text.includes(co.understand) && ans[3].text.includes('(R02,'), 'meaning not from understand/scientificContext');
      check(ans[4].text.includes(r.generalNotes[0]) && ans[4].text.includes(co.limitations[0]), 'limitations not from report');
      check(ans.every((a) => a.basedOn.every((id) => r.items.some((i) => i.id === id))), 'answer based on unknown item');
      return ans.map((a) => a.category).join(', ');
    },
  },
  {
    name: 'C16. Coach with no findings and with insufficient history',
    fn: async () => {
      const stable = await runLivePipeline(fakeDeps({ readings: live([...RHR_BASELINE, 55, 56, 54]) }).deps);
      const a = answerQuestion('What changed in my health measurements?', coachCtx('phone', stable.interpretation));
      check(/No recent day stood out/.test(a.text) && /does not mean your readings are normal or healthy/.test(a.text), a.text);
      const rep = answerQuestion('Has this pattern happened repeatedly?', coachCtx('phone', stable.interpretation));
      check(/nothing that repeated/.test(rep.text), rep.text);
      const thin = await runLivePipeline(fakeDeps({ readings: live([...Array(11).fill(null), ...RHR_BASELINE.slice(0, 10), 55, 56, 80]) }).deps);
      const b = answerQuestion('How does this compare with my personal baseline?', coachCtx('phone', thin.interpretation));
      check(/need more days of readings/.test(b.text) && /10 of the 14 days we need/.test(b.text), b.text);
      check(!suggestionsFor(stable.interpretation).includes(COACH_SUGGESTIONS[2]), 'repeat chip shown with no findings');
      check(suggestionsFor(null).join() === [COACH_SUGGESTIONS[0], COACH_SUGGESTIONS[4]].join(), 'chips without a report');
      check(suggestionsFor(deviceReport()).includes(COACH_SUGGESTIONS[3]), 'meaning chip missing with findings');
      return 'no-findings and insufficient-baseline answers';
    },
  },
  {
    name: 'C17. Coach respects withheld interpretations',
    fn: () => {
      const r = deviceReport();
      const tampered: InterpretationReport = {
        ...r,
        items: r.items.map((i) => (i.kind === 'co_occurrence' ? { ...i, status: 'withheld', whatChanged: 'SECRET-WITHHELD-TEXT' } : i)),
      };
      const a = answerQuestion('What changed?', coachCtx('device', tampered));
      check(!a.text.includes('SECRET-WITHHELD-TEXT'), 'withheld text used');
      check(/held back by our wording check/.test(a.text), 'withheld not mentioned');
      check(!a.basedOn.some((id) => tampered.items.find((i) => i.id === id)?.status === 'withheld'), 'answer based on withheld item');
      return a.text.slice(0, 120);
    },
  },
  {
    name: 'C18. The Coach never falls back to a canned reply, in either source',
    fn: async () => {
      const samples = [...Object.values(ASK_REPLIES), ASK_FALLBACK];
      const demo = deviceReport();
      const noAccess = await runLivePipeline(fakeDeps({ permissions: perms([]) }).deps);
      const questions = [...Object.keys(ASK_REPLIES), ...COACH_SUGGESTIONS, 'hello'];
      const contexts: CoachContext[] = [
        coachCtx('device', demo),
        coachCtx('phone', null, noAccess.phase),
        coachCtx('phone', null, 'error'),
        coachCtx('phone', null, 'loading'),
      ];
      for (const ctx of contexts) {
        for (const q of questions) {
          const t = answerQuestion(q, ctx).text;
          check(!samples.some((s) => t.includes(s)), `sample reply used for "${q}"`);
        }
      }
      const pr = answerQuestion('What changed?', contexts[1]).text;
      check(/no read access to Health Connect/.test(pr), pr);
      return `${contexts.length * questions.length} answers, none from ASK_REPLIES`;
    },
  },
  {
    name: 'C19. Coach output contains no unsupported conclusions',
    fn: async () => {
      const reports = [
        deviceReport(),
        (await runLivePipeline(fakeDeps({ readings: LIVE_FINDINGS() }).deps)).interpretation,
        (await runLivePipeline(fakeDeps({ readings: live([...RHR_BASELINE, 55, 56, 54]) }).deps)).interpretation,
        (await runLivePipeline(fakeDeps({ readings: series('restingHeartRate', [...RHR_BASELINE, 55, 56, 63], { origin: LIVE_ORIGIN, provenance: 'unknown' }) }).deps)).interpretation,
      ];
      let n = 0;
      for (const r of reports) {
        for (const q of [...COACH_SUGGESTIONS, 'why?', 'is it accurate?']) {
          const t = answerQuestion(q, coachCtx('phone', r)).text;
          check(checkText(t).length === 0, `unsafe: ${JSON.stringify(checkText(t)[0])}`);
          check(!/This answer did not pass/.test(t), 'answer withheld unexpectedly');
          n++;
        }
      }
      return `${n} answers passed the safety check`;
    },
  },
  {
    name: 'E20. Every valid reference ID resolves',
    fn: () => {
      const ids = resolveReferenceIds(REFERENCE_IDS.join(','));
      check(ids.join() === REFERENCE_IDS.join(), `${ids}`);
      check(referencesFor(ids).every((r, k) => r.id === ids[k] && /^https:\/\//.test(r.url)), 'unresolved');
      return `${ids.length} references`;
    },
  },
  {
    name: 'E21. Unknown or malformed reference IDs are ignored',
    fn: () => {
      check(resolveReferenceIds('R99,,x, r02 ,R02,<script>') .join() === 'R02', `${resolveReferenceIds('R99,,x, r02 ,R02,<script>')}`);
      check(resolveReferenceIds(undefined).length === 0 && resolveReferenceIds(null).length === 0, 'empty input');
      check(resolveReferenceIds(['R01', 'R07,R00']).join() === 'R01,R07', 'array input');
      return 'invalid IDs dropped';
    },
  },
  {
    name: 'E22. Interpretation-to-evidence navigation keeps the references',
    fn: () => {
      const items = runFixtureAnalysis().interpretation.items.filter((i) => i.referenceIds.length);
      check(items.length > 0, 'no referenced items');
      for (const i of items) {
        const href = evidenceHref(i.referenceIds);
        check(href.pathname === '/evidence', 'path');
        check(resolveReferenceIds(href.params.ids).join() === i.referenceIds.join(), `${i.id}: ${href.params.ids}`);
      }
      return `${items.length} interpretations round-trip`;
    },
  },
  {
    name: 'U23. Live dashboard rows hold only report values, never sample values',
    fn: async () => {
      const r = await runLivePipeline(fakeDeps({ readings: LIVE_FINDINGS() }).deps);
      const rows = metricRows(r.analysis!);
      check(rows.length === r.analysis!.streams.length, 'row count');
      for (const row of rows) {
        const s = r.analysis!.streams.find((a) => a.stream.id === row.streamId)!;
        const vals = s.stream.days.map((d) => d.value).filter((v): v is number => v !== null);
        check(row.trend.every((v) => vals.includes(v)), `${row.label}: trend value not in report`);
      }
      const sampleValues = TODAY_METRICS.map((m) => m.value);
      const text = rows.map((x) => `${x.latest?.text} ${x.baselineText}`).join(' ');
      check(!sampleValues.some((v) => text.includes(v)), 'sample value in live rows');
      check(!/readiness|of 8,000/i.test(text), 'sample readiness or step goal in live rows');
      return rows.map((x) => `${x.label}: ${x.latest?.text}`).join('; ');
    },
  },
  {
    name: 'U24. No-findings and status texts never claim medical normality',
    fn: async () => {
      const results = await Promise.all([
        runLivePipeline(fakeDeps({ readings: live([...RHR_BASELINE, 55, 56, 54]) }).deps),
        runLivePipeline(fakeDeps({ readings: [] }).deps),
        runLivePipeline(fakeDeps({ permissions: perms([]) }).deps),
      ]);
      for (const r of results) {
        const m = livePhaseMessage(r);
        check(checkText(`${m.title}. ${m.body}`).length === 0, `${r.phase}: unsafe status text`);
        check(!/\b(healthy|all (readings|measurements) (are )?(normal|fine))\b/i.test(m.body), `${r.phase}: normality claim`);
      }
      // Neither source label may imply a verdict about the person's health.
      for (const mode of ['device', 'phone'] as const) {
        check(checkText(experienceLabel(mode)).length === 0, `${mode}: unsafe source label`);
      }
      return results.map((r) => r.phase).join(', ');
    },
  },
];

export async function runIntegrationSelfTests(): Promise<SelfTestResult[]> {
  const out: SelfTestResult[] = [];
  for (const { name, fn } of TESTS) {
    try {
      out.push({ name, passed: true, detail: await fn() });
    } catch (e) {
      out.push({ name, passed: false, detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
