/**
 * Task 06A self-tests: health-data sync is disabled and the local pipeline is unchanged.
 * Deterministic, no native modules, no network. Run with `node scripts/test-health-sync.mjs`,
 * which also runs static checks over the app source for upload call sites.
 */
import { HEALTH_METRICS, type HealthMetricKey, type HealthReadReport, type NormalizedReading, type PermissionReport } from '../health/health-data.types';
import { FIXTURE_TODAY, HRV_BASELINE, RHR_BASELINE, series } from '../health/intelligence/fixtures';
import type { SelfTestResult } from '../health/intelligence/self-test';
import type { RecordResult } from 'react-native-health-connect';

import { buildDailyObservations } from '../health/intelligence/daily';
import {
  emptyResult,
  LEGACY_PHONE_STEPS_ORIGIN,
  normalizeRestingHeartRate,
  normalizeSteps,
  phoneSourceOrigins,
  summarize,
  withPhoneSource,
} from '../health/normalize';
import { runLivePipeline, type HealthConnectDeps, type LiveResult } from '../health/pipeline';
import { DISCLOSURE, HEALTH_SYNC_DISABLED_REASON, HEALTH_SYNC_ENABLED } from './health-sync-policy';
import { pushHealthData } from './push';
import { buildBatches, MAX_READINGS_PER_BATCH, toContractReading, uploadReadings } from '../api/health-upload';
import { freshness, groupStreamHistory, isLiveInvite, streamSourceLabel, windowDays } from './server-results-format';
import { readingFreshness } from '../health/freshness';
import { CONSENT_PURPOSE_VERSION, providers, purposeText } from './consent-text';
import {
  CHUNK_SIZE,
  EMPTY_SYNC_STATE,
  MAX_BACKOFF_MS,
  OVERLAP_MS,
  runSync,
  selectForUpload,
  type SyncDeps,
  type SyncState,
} from './reading-sync-core';

class AssertionError extends Error {}
function check(cond: boolean, message: string): asserts cond {
  if (!cond) throw new AssertionError(message);
}

const LIVE_ORIGIN = 'test.vitaliq.live.wearable';
const TOOLBOX_ORIGIN = 'androidx.health.connect.client.devtool.toolbox';
const MANUAL_ORIGIN = 'test.vitaliq.manual.app';

const allGranted = (): PermissionReport => ({
  states: Object.fromEntries(HEALTH_METRICS.map((m) => [m, 'granted'])) as PermissionReport['states'],
  error: null,
  checkedAt: `${FIXTURE_TODAY}T08:00:00.000Z`,
});

/** Wearable findings plus synthetic and manual readings that must never be used or uploaded. */
function mixedReadings(): NormalizedReading[] {
  const rhr = [...RHR_BASELINE, 55, 63, 64];
  const hrv = [...HRV_BASELINE, 50, 30, 31];
  return [
    ...series('restingHeartRate', rhr, { origin: LIVE_ORIGIN }),
    ...series('hrvRmssd', hrv, { origin: LIVE_ORIGIN }),
    ...series('restingHeartRate', rhr.map((v) => v + 30), { origin: TOOLBOX_ORIGIN, provenance: 'synthetic' }),
    ...series('hrvRmssd', hrv.map((v) => v - 20), { origin: MANUAL_ORIGIN, provenance: 'manual', recordingMethod: 3 }),
  ];
}

function readReport(readings: NormalizedReading[]): HealthReadReport {
  const metrics = Object.fromEntries(
    HEALTH_METRICS.map((m) => {
      const mine = readings.filter((r) => r.metric === m);
      return [m, mine.length ? summarize(m, mine, mine.length, false) : emptyResult(m, 'no-data')];
    }),
  ) as Record<HealthMetricKey, HealthReadReport['metrics'][HealthMetricKey]>;
  return {
    window: { start: `${FIXTURE_TODAY}T00:00:00.000Z`, end: `${FIXTURE_TODAY}T08:00:00.000Z` },
    metrics,
    dailySteps: null,
    dailyStepsError: null,
    readAt: `${FIXTURE_TODAY}T08:00:00.000Z`,
  };
}

function fakeDeps(readings: NormalizedReading[]): HealthConnectDeps {
  return {
    getHealthConnectStatus: async () => ({
      platform: 'android',
      availability: 'available',
      sdkStatus: 3,
      sdkStatusLabel: 'SDK_AVAILABLE',
      initialized: true,
      error: null,
      checkedAt: `${FIXTURE_TODAY}T08:00:00.000Z`,
    }),
    getPermissionReport: async () => allGranted(),
    readHealthData: async () => readReport(readings),
  };
}

/** A database stand-in that records every property touched. Any use at all is a failure. */
function tripwireDb() {
  const touched: string[] = [];
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      touched.push(String(prop));
      return new Proxy(() => undefined, handler);
    },
    apply() {
      touched.push('call');
      return new Proxy(() => undefined, handler);
    },
  };
  return { db: new Proxy(() => undefined, handler) as never, touched };
}

async function readyLive(): Promise<LiveResult> {
  const result = await runLivePipeline(fakeDeps(mixedReadings()));
  check(result.phase === 'ready', `live pipeline phase ${result.phase}, expected ready`);
  check(Boolean(result.read && result.analysis && result.interpretation), 'live result is missing read, analysis or interpretation');
  return result;
}

const tests: { name: string; run: () => void | Promise<void> }[] = [
  {
    name: 'Health sync policy is disabled',
    run: () => {
      check(HEALTH_SYNC_ENABLED === false, 'HEALTH_SYNC_ENABLED must be false until the ingestion API exists');
    },
  },
  {
    name: 'pushHealthData makes no database call, even with a full live result and a user id',
    run: async () => {
      const live = await readyLive();
      const { db, touched } = tripwireDb();
      const out = await pushHealthData({
        db,
        userId: '00000000-0000-0000-0000-000000000001',
        read: live.read!,
        analysis: live.analysis!,
        interpretation: live.interpretation,
      });
      check(touched.length === 0, `database was touched: ${touched.slice(0, 5).join(', ')}`);
      const counts = out.readings + out.dailyMetrics + out.baselines + out.findings + out.explanations;
      check(counts === 0, `outcome reports ${counts} rows written`);
      check(out.problems.length === 1 && out.problems[0] === HEALTH_SYNC_DISABLED_REASON, 'outcome does not state that sync is disabled');
    },
  },
  {
    name: 'Local live analysis still produces findings and interpretations',
    run: async () => {
      const live = await readyLive();
      check(live.analysis!.deviations.length > 0, 'expected wearable deviations from the fixture');
      check(live.interpretation!.items.some((i) => i.kind !== 'no_findings'), 'expected at least one interpretation of a finding');
    },
  },
  {
    name: 'Synthetic and manual readings stay excluded from analysis',
    run: async () => {
      const live = await readyLive();
      const origins = live.analysis!.streams.flatMap((s) => s.stream.origins);
      check(!origins.includes(TOOLBOX_ORIGIN), 'a synthetic origin entered a stream');
      check(!origins.includes(MANUAL_ORIGIN), 'a manual origin entered a stream');
      const provs = new Set(live.analysis!.streams.map((s) => s.stream.provenance as string));
      check(!provs.has('synthetic') && !provs.has('manual'), `stream provenance ${[...provs].join(',')}`);
      const reasons = new Set(live.analysis!.exclusions.map((e) => e.reason));
      check(reasons.has('synthetic'), 'synthetic exclusion not recorded');
      check(reasons.has('manual_entry'), 'manual exclusion not recorded');
    },
  },
  {
    name: 'Normalized provenance is not relabelled as wearable',
    run: () => {
      const read = readReport(mixedReadings());
      const all = Object.values(read.metrics).flatMap((m) => m.readings);
      check(all.filter((r) => r.origin === TOOLBOX_ORIGIN).every((r) => r.provenance === 'synthetic'), 'synthetic relabelled');
      check(all.filter((r) => r.origin === MANUAL_ORIGIN).every((r) => r.provenance === 'manual'), 'manual relabelled');
    },
  },
  {
    name: 'Disclosure copy says health data stays on the phone and names what does leave',
    run: () => {
      const all = Object.values(DISCLOSURE).join(' ').toLowerCase();
      for (const banned of ['readings sync', 'sync after each read', 'history that survives', 'keeps your history']) {
        check(!all.includes(banned), `disclosure still says "${banned}"`);
      }
      check(/not uploaded/.test(DISCLOSURE.signedIn), 'signed-in copy does not say readings are not uploaded');
      check(/email/.test(DISCLOSURE.signedIn) && /preferences/.test(DISCLOSURE.signedIn), 'signed-in copy does not name account data');
      check(/neither[^.]*uploaded/i.test(DISCLOSURE.devScreen) && /preferences/.test(DISCLOSURE.devScreen), 'dev copy is incomplete');
      check(!/nothing (is )?(ever )?uploaded/i.test(DISCLOSURE.signedIn), 'signed-in copy must not claim nothing at all is uploaded');
      check(!/cannot see/i.test(DISCLOSURE.inviteNoData), 'invite copy must not claim viewers cannot see old uploads');
      check(/earlier version/i.test(DISCLOSURE.inviteNoData) && /revok/i.test(DISCLOSURE.inviteNoData), 'invite copy must mention earlier uploads and revoking');
      for (const text of [DISCLOSURE.deleteAccount, DISCLOSURE.deletionScheduledNote]) {
        check(/does not cancel/i.test(text), 'deletion copy must say signing in does not cancel');
        check(!/cancel (it )?(before then )?by signing in|sign in before then to cancel/i.test(text), 'deletion copy still promises cancellation');
      }
      check(/30-day/.test(DISCLOSURE.deleteAccount), 'deletion copy must state the 30-day grace period');
    },
  },
  {
    name: 'FastAPI uploader sends nothing while sync is disabled, even with consent and a token',
    run: async () => {
      let calls = 0;
      let tokenReads = 0;
      const out = await uploadReadings(mixedReadings(), true, {
        baseUrl: 'http://127.0.0.1:9',
        getAccessToken: async () => {
          tokenReads++;
          return 'not-a-real-token';
        },
        newId: () => '00000000-0000-4000-8000-000000000000',
        fetchImpl: (async () => {
          calls++;
          throw new Error('fetch must not be called');
        }) as typeof fetch,
      });
      check(calls === 0 && tokenReads === 0, `uploader touched the network (${calls}) or token (${tokenReads})`);
      check(out.problem === HEALTH_SYNC_DISABLED_REASON && out.sent === 0, 'uploader did not report that sync is disabled');
    },
  },
  {
    name: 'Upload mapping follows the v1 contract and never sends synthetic, manual or unsupported readings',
    run: () => {
      const base = mixedReadings()[0];
      const device = { type: 1, typeLabel: 'Watch', manufacturer: 'Ex', model: 'W' };
      check(toContractReading({ ...base, provenance: 'synthetic' }) === 'synthetic', 'synthetic mapped');
      check(toContractReading({ ...base, provenance: 'manual' }) === 'manual', 'manual mapped');
      check(toContractReading({ ...base, provenance: 'wearable', recordingMethod: 3, device }) === 'manual', 'manual method mapped');
      check(
        toContractReading({ ...base, provenance: 'wearable', device: null, recordingMethod: 2 }) === 'unsupported_wearable_claim',
        'wearable claim without device mapped',
      );
      const skin = toContractReading({
        ...base,
        metric: 'skinTemperature',
        unit: '°C change from device baseline',
        provenance: 'unknown',
        device,
        detail: { representation: 'delta', baselineCelsius: 33.1, location: 'wrist', other: 'x' },
      });
      check(typeof skin === 'object', 'skin temperature dropped');
      if (typeof skin === 'object') {
        check(JSON.stringify(skin.detail) === JSON.stringify({ representation: 'delta', baseline_celsius: 33.1, measurement_location: 'wrist' }), 'detail not mapped');
        const keys = Object.keys(skin).sort().join(',');
        check(!/user_id|typeLabel|recordingMethodLabel/.test(keys + JSON.stringify(skin.device)), `extra fields sent: ${keys}`);
      }
      const rhr = toContractReading({ ...base, provenance: 'wearable', device, recordingMethod: 2, detail: { foo: 1 } });
      check(typeof rhr === 'object' && rhr.detail === null, 'metric without detail fields must send detail null');
    },
  },
  {
    name: 'Upload batches are capped at 500 and duplicates are dropped',
    run: () => {
      const device = { type: 1, typeLabel: 'Watch', manufacturer: 'Ex', model: 'W' };
      const one = { ...mixedReadings()[0], provenance: 'wearable' as const, device, recordingMethod: 2 };
      const many = Array.from({ length: 1201 }, (_, i) => {
        const t = new Date(Date.UTC(2026, 10, 1) + i * 60000).toISOString();
        return { ...one, start: t, end: t };
      });
      let n = 0;
      const { batches } = buildBatches([...many, many[0]], () => `id-${n++}`);
      check(batches.length === 3, `expected 3 batches, got ${batches.length}`);
      check(batches.every((b) => b.readings.length <= MAX_READINGS_PER_BATCH), 'batch over 500');
      check(batches.reduce((s, b) => s + b.readings.length, 0) === 1201, 'duplicate not dropped');
      check(new Set(batches.map((b) => b.batch_id)).size === 3, 'batch ids not unique');
    },
  },
  {
    name: 'Account history keeps streams apart and leaves missing days empty',
    run: () => {
      const today = new Date(2026, 10, 20);
      const days = windowDays(7, today);
      check(days.length === 7 && days[0] === '2026-11-14' && days[6] === '2026-11-20', `window ${days.join(',')}`);
      const watch = 'restingHeartRate|health_connect|wearable|com.example.watch|1/Ex/Watch|-';
      const ring = 'restingHeartRate|health_connect|unknown|com.example.ring|7/Ex/Ring|-';
      const rows = [
        { series_id: `${watch}#restingHeartRate`, stream_key: watch, metric: 'restingHeartRate' as const, basis: 'restingHeartRate', day: '2026-11-19', value: 60, unit: 'bpm' },
        { series_id: `${watch}#restingHeartRate`, stream_key: watch, metric: 'restingHeartRate' as const, basis: 'restingHeartRate', day: '2026-11-20', value: 62, unit: 'bpm' },
        { series_id: `${ring}#restingHeartRate`, stream_key: ring, metric: 'restingHeartRate' as const, basis: 'restingHeartRate', day: '2026-11-20', value: 80, unit: 'bpm' },
      ];
      const h = groupStreamHistory(rows, 7, today);
      check(h.length === 2, 'two streams were merged');
      const w = h.find((s) => s.source.includes('watch'));
      check(!!w && w.observed === 2 && w.missing === 5, 'observed/missing counts wrong');
      check(!!w && w.points.filter((p) => p.value === null).length === 5 && !w.points.some((p) => p.value === 0), 'gap filled');
      check(streamSourceLabel(ring) === 'Source not confirmed as a wearable · com.example.ring · Ex Ring', streamSourceLabel(ring));
    },
  },
  {
    name: 'Server results older than 36 hours are labelled out of date',
    run: () => {
      const now = new Date('2026-11-20T12:00:00Z');
      check(!freshness('2026-11-20T03:00:00Z', now).stale, 'fresh run marked stale');
      check(freshness('2026-11-18T03:00:00Z', now).stale, 'old run not marked stale');
      check(freshness(null, now).stale, 'missing run not marked stale');
    },
  },
  {
    name: 'Consent text states what, why, where, how long, withdrawal and deletion',
    run: () => {
      const text = purposeText('Health Connect').join(' ');
      for (const [label, re] of [
        ['what', /^What: /],
        ['purpose', /Why: /],
        ['storage', /stored with your VITALIQ account/],
        ['no advertising', /not used for advertising/],
        ['retention', /90 days/],
        ['lifetime daily values', /Daily values are kept while your account exists/],
        ['withdrawal', /withdraw this at any time/],
        ['withdrawal does not delete', /does not delete/],
        ['export and deletion', /export it, or delete your account/],
      ] as const) {
        check(re.test(text), `consent text is missing ${label}`);
      }
      check(/^\d{4}-\d{2}-\d{2}\.\d+$/.test(CONSENT_PURPOSE_VERSION), 'consent version format');
      const android = providers('android');
      check(android.find((p) => p.provider === 'health_connect')?.unavailable === null, 'Health Connect not offered on Android');
      const offered = (platform: string) => providers(platform).filter((p) => p.unavailable === null).map((p) => p.provider).sort();
      check(offered('ios').join() === 'google_health', `iOS offers ${offered('ios').join()}`);
      check(offered('android').join() === 'google_health,health_connect', `Android offers ${offered('android').join()}`);
      check(!providers('android').some((p) => (p.provider as string) === 'fitbit'), 'retired Fitbit Web API still offered');
      const google = purposeText('Google Health', 'google_health').join(' ');
      check(/never on this phone/.test(google) && /server fetches them from Google/.test(google), 'Google Health purpose text incomplete');
    },
  },
];

function syncHarness(over: Partial<SyncDeps> = {}, initial: SyncState = EMPTY_SYNC_STATE) {
  let state = initial;
  const chunks: NormalizedReading[][] = [];
  const deps: SyncDeps = {
    enabled: true,
    now: () => new Date('2026-11-20T08:00:00Z'),
    load: async () => state,
    save: async (s) => {
      state = s;
    },
    consent: async () => 'active',
    uploadChunk: async (c) => {
      chunks.push(c);
      return { stored: c.length, problem: null };
    },
    ...over,
  };
  return { deps, chunks, state: () => state };
}

function timed(n: number, startIso = '2026-11-01T00:00:00Z'): NormalizedReading[] {
  const base = mixedReadings()[0];
  return Array.from({ length: n }, (_, i) => {
    const t = new Date(Date.parse(startIso) + i * 60_000).toISOString();
    return { ...base, start: t, end: t };
  }).reverse(); // deliberately newest first
}

tests.push(
  {
    name: 'Reading sync does nothing while disabled, signed out or without current consent',
    run: async () => {
      const cases: [string, Partial<SyncDeps>, string | null][] = [
        ['disabled', { enabled: false }, 'u1'],
        ['signed out', {}, null],
        ['consent missing', { consent: async () => 'missing' }, 'u1'],
        ['consent outdated', { consent: async () => 'outdated' }, 'u1'],
        ['consent unknown', { consent: async () => 'unknown' }, 'u1'],
      ];
      for (const [label, over, user] of cases) {
        const h = syncHarness(over);
        const r = await runSync(user, timed(3), h.deps);
        check(!r.ran && h.chunks.length === 0, `${label}: uploaded anyway`);
      }
    },
  },
  {
    name: 'Reading sync uploads oldest first in chunks and advances the watermark only after success',
    run: async () => {
      const h = syncHarness();
      const readings = timed(CHUNK_SIZE + 20);
      const r = await runSync('u1', readings, h.deps);
      check(r.ran && r.uploaded === CHUNK_SIZE + 20 && h.chunks.length === 2, `uploaded ${r.uploaded} in ${h.chunks.length}`);
      const flat = h.chunks.flat().map((x) => Date.parse(x.end));
      check(flat.every((v, i) => i === 0 || v >= flat[i - 1]), 'not in time order');
      check(h.state().watermark === new Date(Math.max(...flat)).toISOString(), 'watermark is not the newest stored end');
      const h2 = syncHarness({}, h.state());
      await runSync('u1', readings, h2.deps);
      const from = Date.parse(h.state().watermark as string) - OVERLAP_MS;
      check(h2.chunks.flat().every((x) => Date.parse(x.end) >= from), 'sent readings older than the overlap window');
    },
  },
  {
    name: 'Reading sync failure keeps the last confirmed position, backs off, and resumes in order',
    run: async () => {
      let call = 0;
      const h = syncHarness({
        uploadChunk: async (c) => {
          call++;
          return call === 2 ? { stored: 0, problem: 'network' } : { stored: c.length, problem: null };
        },
      });
      const readings = timed(CHUNK_SIZE * 2 + 5);
      const r = await runSync('u1', readings, h.deps);
      const s = h.state();
      check(r.reason === 'network' && r.uploaded === CHUNK_SIZE, 'did not stop at the failed chunk');
      const sorted = selectForUpload(readings, null);
      check(s.watermark === sorted[CHUNK_SIZE - 1].end, 'watermark moved past the failed chunk');
      check(s.attempts === 1 && s.nextAttemptAt !== null, 'no backoff recorded');
      const early = await runSync('u1', readings, { ...h.deps, now: () => new Date('2026-11-20T08:00:30Z') });
      check(!early.ran && early.reason === 'backing_off', 'retried before the backoff ended');
      const refused = syncHarness({ uploadChunk: async () => ({ stored: 0, problem: 'http_403' }) });
      await runSync('u1', readings, refused.deps);
      const wait = Date.parse(refused.state().nextAttemptAt as string) - Date.parse('2026-11-20T08:00:00Z');
      check(wait === MAX_BACKOFF_MS, 'consent refusal retried quickly');
    },
  },
  {
    name: "Reading sync never reuses another account's position",
    run: async () => {
      const h = syncHarness({}, { ...EMPTY_SYNC_STATE, userId: 'someone-else', watermark: '2026-11-30T00:00:00Z' });
      const r = await runSync('u1', timed(5), h.deps);
      check(r.uploaded === 5 && h.state().userId === 'u1', 'previous account watermark was applied');
    },
  },
);

tests.push(
  {
    name: 'Freshness names the newest reading, flags old data and names a quiet source',
    run: () => {
      const now = new Date('2026-11-20T12:00:00Z');
      const base = mixedReadings()[0];
      const at = (iso: string, origin: string, provenance: NormalizedReading['provenance'] = 'wearable') => ({
        ...base,
        start: iso,
        end: iso,
        origin,
        provenance,
      });
      const fresh = readingFreshness(
        readReport([at('2026-11-20T08:00:00Z', 'watch.app'), at('2026-11-16T08:00:00Z', 'ring.app'), at('2026-11-20T11:00:00Z', 'toolbox', 'synthetic')]),
        now,
      );
      check(!fresh.stale && fresh.newest === '2026-11-20T08:00:00.000Z', `fresh: ${fresh.text}`);
      check(/ring\.app/.test(fresh.text) && !/watch\.app/.test(fresh.text), 'quiet source not named, or current one named');
      check(!/toolbox/.test(JSON.stringify(fresh.sources)), 'synthetic data counted as a current source');
      const old = readingFreshness(readReport([at('2026-11-17T08:00:00Z', 'watch.app')]), now);
      check(old.stale && /not current/.test(old.text), 'old data not flagged');
      const none = readingFreshness(readReport([at('2026-11-20T08:00:00Z', 'toolbox', 'synthetic')]), now);
      check(none.stale && none.newest === null, 'synthetic-only read treated as current');
    },
  },
  {
    name: 'Only unused, uncancelled, unexpired invite codes are listed as live',
    run: () => {
      const now = Date.parse('2026-11-20T12:00:00Z');
      const base = { usedAt: null, revokedAt: null, expiresAt: '2026-11-21T00:00:00Z' };
      check(isLiveInvite(base, now), 'live code hidden');
      check(!isLiveInvite({ ...base, usedAt: '2026-11-20T10:00:00Z' }, now), 'used code listed');
      check(!isLiveInvite({ ...base, revokedAt: '2026-11-20T10:00:00Z' }, now), 'cancelled code listed');
      check(!isLiveInvite({ ...base, expiresAt: '2026-11-20T11:00:00Z' }, now), 'expired code listed');
    },
  },
  {
    name: "Phone steps: only the exact system-reported origin (or legacy 'android') is the phone, never wearable",
    run: () => {
      const SPN = 'com.android.healthconnect.phone.j4af285ae5013324aa0ceb7fa14763016';
      const auto = { recordingMethod: 2 } as const;
      const steps = (origin: string, extra: object = {}) =>
        normalizeSteps({
          startTime: '2026-11-30T08:00:00Z',
          endTime: '2026-11-30T08:01:00Z',
          count: 40,
          metadata: { dataOrigin: origin, ...auto, ...extra },
        } as unknown as RecordResult<'Steps'>);

      // Verified: the SPN the system reported for this device, and the legacy platform origin.
      const verified = phoneSourceOrigins(SPN);
      check(withPhoneSource(steps(SPN), verified).provenance === 'phone', 'system-reported SPN not classified phone');
      check(withPhoneSource(steps(LEGACY_PHONE_STEPS_ORIGIN), phoneSourceOrigins(null)).provenance === 'phone', 'legacy android origin not phone');
      check(withPhoneSource(steps(SPN), verified).origin === SPN, 'origin lost when re-labelled');

      // Unverified: the system reported nothing (older binary / Android), so an SPN-shaped origin stays unknown.
      check(withPhoneSource(steps(SPN), phoneSourceOrigins(null)).provenance === 'unknown', 'unverified SPN-shaped origin became phone');
      // Spoofed: a different SPN-shaped package, prefixes, suffixes and case changes are not the phone.
      for (const fake of [
        'com.android.healthconnect.phone.j0000000000000000000000000000000',
        `${SPN}.evil`,
        `x${SPN}`,
        SPN.toUpperCase(),
        'com.android.healthconnect.phone',
        'android.evil',
        'com.example.android',
      ]) {
        check(withPhoneSource(steps(fake), verified).provenance === 'unknown', `spoofed origin ${fake} became phone`);
      }
      // Classification never overrides a stronger rule: synthetic, manual and wearable stay as they are.
      check(withPhoneSource(steps(SPN, { recordingMethod: 3 }), verified).provenance === 'manual', 'manual phone entry became phone');
      check(withPhoneSource({ ...steps(SPN), provenance: 'synthetic' }, verified).provenance === 'synthetic', 'synthetic became phone');
      check(withPhoneSource({ ...steps(SPN), provenance: 'wearable' }, verified).provenance === 'wearable', 'wearable relabelled');
      const watch = withPhoneSource(steps('com.mi.health', { device: { type: 1 } }), verified);
      check(watch.provenance === 'wearable', 'real wearable steps lost their classification');
    },
  },
  {
    name: 'Phone source is steps-only: other metrics from it are excluded from analysis and never uploaded',
    run: () => {
      const SPN = 'com.android.healthconnect.phone.jd5bdd37e1a8d3667a05d0abebfc4a89e';
      const verified = phoneSourceOrigins(SPN);
      const rhr = withPhoneSource(
        normalizeRestingHeartRate({
          time: '2026-11-30T07:00:00Z',
          beatsPerMinute: 60,
          metadata: { dataOrigin: SPN, recordingMethod: 2 },
        } as unknown as RecordResult<'RestingHeartRate'>),
        verified,
      );
      // The label stays truthful (it is the phone), but the reading is not eligible.
      check(rhr.provenance === 'phone', 'phone-origin heart rate lost its source label');
      const build = buildDailyObservations(series('restingHeartRate', RHR_BASELINE, { origin: SPN, provenance: 'phone' }), null);
      check(build.streams.length === 0, 'phone-origin resting heart rate entered a baseline stream');
      check(
        build.exclusions.some((e) => e.metric === 'restingHeartRate' && e.reason === 'provenance_not_allowed'),
        'phone-origin resting heart rate not reported as excluded',
      );
      check(toContractReading(rhr) === 'phone_source_not_steps', 'phone-origin heart rate would be uploaded');

      const stepsReading = withPhoneSource(
        normalizeSteps({
          startTime: '2026-11-30T08:00:00Z',
          endTime: '2026-11-30T08:01:00Z',
          count: 40,
          metadata: { dataOrigin: SPN, recordingMethod: 2 },
        } as unknown as RecordResult<'Steps'>),
        verified,
      );
      const contract = toContractReading(stepsReading);
      check(typeof contract === 'object' && contract.provenance === 'phone', 'phone steps not mapped as phone');
      check(typeof contract === 'object' && contract.origin === SPN, 'phone steps origin not kept for stream identity');
    },
  },
);

export async function runHealthSyncSelfTests(): Promise<SelfTestResult[]> {
  const results: SelfTestResult[] = [];
  for (const t of tests) {
    try {
      await t.run();
      results.push({ name: t.name, passed: true, detail: 'ok' });
    } catch (e) {
      results.push({ name: t.name, passed: false, detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return results;
}
