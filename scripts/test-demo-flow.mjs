// Plays every demo-flow step on a running simulator and runs what the phone would collect
// through the app's own code path (link payload -> readReportFromWatch -> analyseRead -> the
// Health and Log view models). Fails when the phone would not show what the demo script says.
//
//   python simulator/run.py              (in another terminal)
//   node scripts/test-demo-flow.mjs [rig-url]      default http://127.0.0.1:8900
//
// Needs Node 22.18+ or 24+ (built-in TypeScript type stripping), like test-integration.mjs.
// It pairs as "Demo flow check" and leaves the rig on the last step it played.
import { registerHooks } from 'node:module';

const SRC = new URL('../src/', import.meta.url);
const alias = (specifier) => (specifier.startsWith('@/') ? new URL(specifier.slice(2), SRC).href : specifier);

registerHooks({
  resolve(specifier, context, next) {
    const resolved = alias(specifier);
    try {
      return next(resolved, context);
    } catch (error) {
      if (resolved.startsWith('.') || resolved !== specifier) return next(`${resolved}.ts`, context);
      throw error;
    }
  },
});

const RIG = (process.argv[2] ?? 'http://127.0.0.1:8900').replace(/\/$/, '');

const { readReportFromWatch, permissionsFromWatch } = await import('../src/watch/to-read-report.ts');
const { analyseRead } = await import('../src/health/pipeline.ts');
const { dayLog } = await import('../src/health/day-log.ts');
const { faceMascot } = await import('../src/watch/face-mascot.ts');
const { faceModel } = await import('../src/watch/face-model.ts');

const json = (path, init) => fetch(RIG + path, init).then((r) => r.json());
const post = (path, body, token) =>
  json(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

/** What each step must look like on the phone. Kept next to docs/demo-script.md's claims. */
const EXPECT = {
  setup: { pattern: null, deviations: 0, noFindings: true },
  baseline: { pattern: null, deviations: 0, noFindings: true, mascot: 'calm' },
  'one-off': { pattern: null, deviations: 1, onceOnly: 'sleepSession', yesterdayChanges: 1, mascot: 'resting' },
  pattern: { pattern: 3, mascot: 'resting', notFlagged: ['restingHeartRate'] },
  signals: { pattern: 5, mascot: 'apologetic' },
  missing: { notWorn: true },
  recovery: { pattern: 3 },
  limits: { pattern: 3, mascot: 'pleased', notFlagged: ['skinTemperature'] },
};

let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${ok || !detail ? '' : `  (${detail})`}`);
  if (!ok) failures += 1;
};

let state;
try {
  state = await json('/console/v1/state');
} catch {
  console.error(`The rig did not answer at ${RIG}. Start it with: python simulator/run.py`);
  process.exit(1);
}
const { token } = await post('/link/v1/pair', { code: state.pairingCode, label: 'Demo flow check' });
const flow = await json('/console/v1/demo');

for (const step of flow.steps) {
  const want = EXPECT[step.id];
  console.log(`\n${step.id}: ${step.title}`);
  if (!want) {
    check('step has expectations in this script', false, 'add it to EXPECT');
    continue;
  }
  await post('/console/v1/demo/play', { id: step.id });
  const sync = await json('/link/v1/sync?since=0', { headers: { Authorization: `Bearer ${token}` } });

  if (want.notWorn) {
    check('phone receives no readings while off the wrist', !sync.device.worn && (sync.readings ?? []).length === 0);
    continue;
  }

  const readAt = new Date().toISOString();
  const live = analyseRead('device', readReportFromWatch(sync, readAt), permissionsFromWatch(sync.readings, readAt));
  const items = live.interpretation.items;
  const patterns = items.filter((i) => i.kind === 'co_occurrence');
  const deviations = items.filter((i) => i.kind === 'deviation');

  check('safety check passed every sentence', live.interpretation.safety.violations.length === 0);
  if (want.noFindings) check('shows "No changes found"', items.some((i) => i.kind === 'no_findings'));
  if (want.pattern === null) check('no pattern card', patterns.length === 0, `${patterns.length} pattern card(s)`);
  else check(`pattern card covers ${want.pattern} readings`, patterns.length === 1 && patterns[0].metrics.length === want.pattern,
    patterns.map((p) => p.metrics.join('+')).join(' | '));
  if (want.deviations !== undefined) check(`${want.deviations} single-reading card(s)`, deviations.length === want.deviations, String(deviations.length));
  if (want.onceOnly) {
    const card = deviations.find((d) => d.metrics.includes(want.onceOnly));
    check(`${want.onceOnly} card says "Once only"`, Boolean(card?.persistenceText?.startsWith('Once only')), card?.persistenceText ?? 'no card');
  }
  for (const metric of want.notFlagged ?? []) {
    check(`${metric} is not flagged`, !deviations.some((d) => d.metrics.includes(metric)));
  }
  if (want.yesterdayChanges !== undefined) {
    const log = dayLog(live, live.analysis.evaluationDates.at(-1));
    check(`Log for yesterday marks ${want.yesterdayChanges} reading(s)`, log?.changes === want.yesterdayChanges, String(log?.changes));
  }
  if (want.mascot) {
    const m = faceMascot('today', faceModel(live), live.phase);
    check(`mascot is ${want.mascot}`, m.pose === want.mascot, m.pose);
  }
}

console.log(`\n${failures ? `${failures} check(s) failed` : 'Every step shows what the demo script says.'}`);
process.exitCode = failures ? 1 : 0;
