// Task 06A regression tests: health-data sync is disabled. Two parts, no test framework:
//   1. Behavioural self-tests in src/sync/health-sync-self-test.ts (pipeline + guarded uploader).
//   2. Static checks over src/ that no screen, provider or helper can reach a health upload:
//      the provider never calls the uploader or the notification mirror, its read triggers do not
//      depend on the signed-in user, and no other file writes health tables directly.
// Needs Node 22.18+ or 24+ (built-in TypeScript type stripping). Usage:
//   node scripts/test-health-sync.mjs
import { registerHooks } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.')) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});

const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'src');
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(name)) files.push(p);
  }
})(src);
const rel = (p) => relative(root, p).split(sep).join('/');
const read = (p) => readFileSync(join(root, p), 'utf8');
// Comments are documentation, not call sites.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const HEALTH_TABLES = ['readings', 'daily_metrics', 'baselines', 'findings', 'explanations', 'connections', 'notifications'];
const ALLOWED_UPLOADER = new Set(['src/sync/push.ts', 'src/sync/health-sync-self-test.ts']);

const staticTests = [
  {
    name: 'Static: only the deprecated uploader references pushHealthData',
    run() {
      const users = files.filter((f) => !ALLOWED_UPLOADER.has(rel(f)) && /pushHealthData|@\/sync\/push['"]|\.\/push['"]/.test(code(readFileSync(f, 'utf8'))));
      if (users.length) throw new Error(`referenced from ${users.map(rel).join(', ')}`);
    },
  },
  {
    name: 'Static: no file outside the uploader writes a health table directly',
    run() {
      const bad = [];
      for (const f of files) {
        if (ALLOWED_UPLOADER.has(rel(f))) continue;
        const text = code(readFileSync(f, 'utf8'));
        for (const t of HEALTH_TABLES) {
          // Marking one's own notification read; the next test pins it to read_at only.
          if (t === 'notifications' && rel(f) === 'src/sync/server-results.ts') continue;
          const re = new RegExp(`from\\(\\s*['"]${t}['"]\\s*\\)[\\s\\S]{0,200}?\\.(insert|upsert|update|delete)\\(`);
          if (re.test(text)) bad.push(`${rel(f)} -> ${t}`);
        }
      }
      if (bad.length) throw new Error(bad.join('; '));
    },
  },
  {
    name: 'Static: enqueue_notification is only reachable through the guarded mirror',
    run() {
      const users = files.filter((f) => rel(f) !== 'src/notify/notify.ts' && /enqueue_notification/.test(code(readFileSync(f, 'utf8'))) && !rel(f).endsWith('database.types.ts'));
      if (users.length) throw new Error(`called from ${users.map(rel).join(', ')}`);
      const notify = code(read('src/notify/notify.ts'));
      const body = notify.slice(notify.indexOf('export async function recordNotification'));
      if (!/^[^{]*\{\s*if \(!HEALTH_SYNC_ENABLED\) return;/.test(body)) throw new Error('recordNotification is not guarded by HEALTH_SYNC_ENABLED first');
    },
  },
  {
    name: 'Static: health provider has no upload, mirror or Supabase client',
    run() {
      const p = code(read('src/state/health-data.tsx'));
      for (const banned of ['pushHealthData', 'syncLive', 'recordNotification', "@/lib/supabase", 'supabase.', '@/sync/push']) {
        if (p.includes(banned)) throw new Error(`health-data.tsx still contains ${banned}`);
      }
    },
  },
  {
    name: 'Static: sign-in, session restore and foreground triggers do not depend on the user',
    run() {
      // Raw source: the section markers are comments, which code() would strip.
      const p = read('src/state/health-data.tsx');
      const seg = (a, b) => {
        const i = p.indexOf(a);
        const j = p.indexOf(b, i);
        if (i < 0 || j < 0) throw new Error(`could not locate section ${a}`);
        return code(p.slice(i, j));
      };
      // runLive and the launch read must not list userId as a dependency, or a sign-in re-runs them.
      const runLive = seg('const runLive = useCallback(', '// Initial launch');
      if (/userId/.test(runLive)) throw new Error('runLive depends on userId');
      const launch = seg('// Initial launch', '// Back in the foreground');
      if (/userId/.test(launch)) throw new Error('launch read depends on userId');
      // The foreground handler ends where the push-token effect (device token, not health data) begins.
      const fg = seg('// Back in the foreground', '// Server-sent notifications');
      if (/userId|supabase|push/i.test(fg)) throw new Error('foreground handler touches the account');
    },
  },
  {
    name: 'Static: screens no longer claim readings sync',
    run() {
      const banned = [/readings sync after each read/i, /history that survives a new phone/i, /Keeps your history/i, /Synced 2m ago/, /Sign in before then to cancel/i, /cancel before then by signing in/i, /cannot see any of them yet/i, /removing the app removes them/i];
      const bad = [];
      for (const f of files) {
        if (rel(f) === 'src/sync/health-sync-self-test.ts') continue;
        const text = readFileSync(f, 'utf8');
        for (const b of banned) if (b.test(text)) bad.push(`${rel(f)}: ${b}`);
      }
      if (bad.length) throw new Error(bad.join('; '));
    },
  },
  // Development API connectivity probe (src/api). It may reach the backend, but never with health data.
  {
    name: 'Static: only src/api/config.ts reads EXPO_PUBLIC_VITALIQ_API_URL',
    run() {
      const users = files.filter((f) => rel(f) !== 'src/api/config.ts' && /EXPO_PUBLIC_VITALIQ_API_URL/.test(code(readFileSync(f, 'utf8'))));
      if (users.length) throw new Error(`read in ${users.map(rel).join(', ')}`);
    },
  },
  {
    name: 'Static: only the probe and the guarded uploader reference the batch ingestion route',
    run() {
      const allowed = new Set(['src/api/probe.ts', 'src/api/health-upload.ts']);
      const users = files.filter((f) => !allowed.has(rel(f)) && /readings\/batch/.test(code(readFileSync(f, 'utf8'))));
      if (users.length) throw new Error(`referenced from ${users.map(rel).join(', ')}`);
    },
  },
  {
    name: 'Static: the FastAPI uploader is guarded by HEALTH_SYNC_ENABLED and consent, and only the guarded sync hook calls it',
    run() {
      const u = code(read('src/api/health-upload.ts'));
      const body = u.slice(u.indexOf('export async function uploadReadings'));
      if (!/^[^{]*\{\s*if \(!HEALTH_SYNC_ENABLED\) return [^;]*;\s*if \(!consented\) return/.test(body.replace(/\n/g, ' '))) {
        throw new Error('uploadReadings does not check HEALTH_SYNC_ENABLED and consent before anything else');
      }
      const callers = files.filter(
        (f) =>
          !['src/api/health-upload.ts', 'src/sync/health-sync-self-test.ts', 'src/sync/use-reading-sync.ts'].includes(rel(f)) &&
          /api\/health-upload|\.\/health-upload/.test(code(readFileSync(f, 'utf8'))),
      );
      if (callers.length) throw new Error(`uploader imported by ${callers.map(rel).join(', ')}`);
      // The one caller returns before anything else while sync is disabled.
      const hook = code(read('src/sync/use-reading-sync.ts'));
      if (!/useEffect\(\(\) => \{\s*if \(!HEALTH_SYNC_ENABLED\) return;/.test(hook)) {
        throw new Error('use-reading-sync does not return first while HEALTH_SYNC_ENABLED is false');
      }
      const core = code(read('src/sync/reading-sync-core.ts'));
      if (!/export async function runSync[^{]*\{\s*if \(!deps\.enabled\) return/.test(core)) {
        throw new Error('runSync does not check enabled first');
      }
    },
  },
  {
    name: 'Static: probe sends only an empty {} body and imports no health or sync module',
    run() {
      const p = code(read('src/api/probe.ts'));
      const bodies = p.match(/\bbody\s*:/g) ?? [];
      if (bodies.length !== 1 || !/\bbody\s*:\s*'\{\}'\s*,?\s*\}/.test(p)) throw new Error('probe body is not exactly the literal {}');
      if (/JSON\.stringify/.test(p)) throw new Error('probe serialises an object');
      const imports = [...p.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
      const allowed = new Set(['@/lib/supabase', './config']);
      const bad = imports.filter((s) => !allowed.has(s));
      if (bad.length) throw new Error(`probe imports ${bad.join(', ')}`);
      if (/health-data|readings|health-sync|@\/health|@\/sync|@\/state/.test(imports.join(' '))) throw new Error('probe imports a health module');
    },
  },
  {
    name: 'Static: probe uses the token only in the Authorization header and never returns, logs or reads bodies',
    run() {
      const p = code(read('src/api/probe.ts'));
      const tokenLines = p.split('\n').filter((l) => /access_token|refresh_token/.test(l));
      if (tokenLines.length !== 1 || !/Authorization:\s*`Bearer \$\{session\.access_token\}`/.test(tokenLines[0])) {
        throw new Error('access token appears outside the Authorization header');
      }
      if (/console\.|SecureStore|AsyncStorage|localStorage/.test(p)) throw new Error('probe logs or persists something');
      if (/\.(json|text|blob|arrayBuffer|formData)\(|\.body\b/.test(p)) throw new Error('probe reads a response body');
      for (const r of p.match(/return\s+\{[^}]*\}/g) ?? []) {
        if (!/^return\s+\{\s*reachable:\s*(true|false),\s*authStatus:\s*'[a-z-]+'\s*\}$/.test(r)) throw new Error(`unexpected return: ${r}`);
      }
      if (!/if \(!__DEV__ \|\| !API_BASE_URL\)/.test(p)) throw new Error('probe is not limited to development builds');
    },
  },
  {
    name: 'Static: account results are read-only except marking a notification read',
    run() {
      const s = code(read('src/sync/server-results.ts'));
      // No direct database write at all: results come through the API (0024) or owner-only RLS reads.
      if (/\.(insert|upsert|update|delete|rpc)\(/.test(s)) throw new Error('server-results writes data directly');
      const writes = s.match(/apiCall\('(POST|DELETE)'/g) ?? [];
      if (writes.length !== 1 || !s.includes("apiCall('POST', `/v1/me/notifications/${encodeURIComponent(id)}/read`)")) {
        throw new Error('server-results changes something other than marking a notification read');
      }
    },
  },
  {
    name: 'Static: consent, deletion and devices go through the API only, and agreeing requires reading first',
    run() {
      // 0026: no direct database access for consent, account deletion or push tokens.
      const c = code(read('src/sync/consent.ts'));
      if (/requireSupabase|@\/lib\/supabase|\.from\(|\.rpc\(|\.insert\(|\.update\(|\.upsert\(/.test(c)) {
        throw new Error('consent.ts touches the database directly');
      }
      if (!c.includes("apiCall('PUT', `/v1/me/consents/${provider}`") || !c.includes("apiCall('DELETE', `/v1/me/consents/${provider}`)")) {
        throw new Error('consent is not changed through the API');
      }
      // The purpose version sent is the one the person was shown; the server checks it.
      if (!/purpose_version: CONSENT_PURPOSE_VERSION/.test(c)) throw new Error('purpose version not sent');
      if (/user_?id/i.test(c)) throw new Error('consent client names an account');
      const n = code(read('src/notify/notify.ts'));
      if (/push_tokens|\.upsert\(/.test(n)) throw new Error('push tokens written to the database directly');
      if (!/registerDeviceToken\(token\.data, Platform\.OS\)/.test(n) || !/removeDeviceToken\(token\.data\)/.test(n)) {
        throw new Error('push tokens not registered/removed through the API');
      }
      if (/console\.|SecureStore|AsyncStorage|writeJson/.test(n.split('export async function registerPushToken')[1] ?? '')) {
        throw new Error('push token logged or stored on the phone');
      }
      const auth = code(read('src/state/auth.tsx'));
      if (!/await unregisterPushToken\(\);\s*await supabase\.auth\.signOut\(\);/.test(auth)) {
        throw new Error('sign-out does not stop this account\'s alerts on the device first');
      }
      const settings = code(read('src/app/settings.tsx'));
      if (/request_account_deletion|cancel_account_deletion|\.rpc\(/.test(settings)) throw new Error('deletion bypasses the API');
      const acct = code(read('src/api/account.ts'));
      if (/requireSupabase|\.from\(|\.rpc\(|console\./.test(acct)) throw new Error('account API client touches the database or logs');
      const ui = code(read('src/components/source-consent.tsx'));
      if (!/const needsReading = action !== 'withdraw' && !open;/.test(ui) || !/disabled=\{busy \|\| needsReading\}/.test(ui)) {
        throw new Error('agree button is not disabled until the purpose text is opened');
      }
    },
  },
  {
    name: 'Static: account export uses the token only in the Authorization header and never logs',
    run() {
      const e = code(read('src/export/account-export.ts'));
      const tokenLines = e.split('\n').filter((l) => /access_token|refresh_token/.test(l));
      if (tokenLines.length !== 1 || !/Authorization: `Bearer \$\{session\.access_token\}`/.test(tokenLines[0])) {
        throw new Error('access token appears outside the Authorization header');
      }
      if (/console\.|AsyncStorage|localStorage|writeJson/.test(e)) throw new Error('account export logs or persists data');
      if (!/Paths\.cache/.test(e)) throw new Error('account export is not written to the cache directory');
    },
  },
  {
    name: 'Static: family data is read only through the audited sharing RPCs',
    run() {
      const s = code(read('src/sync/sharing.ts'));
      if (/from\('(daily_metrics|daily_stream_metrics|readings|findings)'\)/.test(s)) {
        throw new Error('sharing.ts reads a health table directly instead of the audited RPC');
      }
      if (!/rpc\('get_shared_stream_metrics'/.test(s)) throw new Error('shared streams do not use get_shared_stream_metrics');
      const ui = code(read('src/components/account-sharing.tsx'));
      if (!/they can see that you looked/.test(ui)) throw new Error('viewer is not told that viewing is logged');
    },
  },
  {
    name: 'Static: Google Health connect uses the system browser, never holds vendor tokens, and trusts only the server',
    run() {
      const c = code(read('src/api/connections.ts'));
      if (/access_token|refresh_token|getSession/.test(c)) throw new Error('connections client handles a token itself');
      // The one authorised call helper (src/api/client.ts) uses the token only in the header.
      const client = code(read('src/api/client.ts'));
      const tokenLines = client.split('\n').filter((l) => /access_token|refresh_token/.test(l));
      if (tokenLines.length !== 1 || !/Authorization: `Bearer \$\{session\.access_token\}`/.test(tokenLines[0])) {
        throw new Error('a token appears outside the Authorization header');
      }
      if (/console\.|SecureStore|AsyncStorage|localStorage/.test(client)) throw new Error('API client logs or stores data');
      if (!/openAuthSessionAsync\(url, RETURN_URL\)/.test(c)) throw new Error('sign-in does not use the system-browser auth session');
      if (!/startsWith\('https:\/\/accounts\.google\.com\/'\)/.test(c)) throw new Error('authorisation URL is not checked');
      if (/console\.|SecureStore|AsyncStorage|writeJson|localStorage/.test(c)) throw new Error('connections client logs or stores data');
      for (const f of files) {
        if (/react-native-webview|<WebView/.test(readFileSync(f, 'utf8'))) throw new Error(`${rel(f)} uses a WebView`);
      }
      const ui = code(read('src/components/vendor-connection.tsx'));
      if (!/const status = state\?\.status \?\? 'not_connected';/.test(ui)) throw new Error('connection state does not come from the server');
      if (!/reload\(\); \/\/ the server's verified state decides/.test(read('src/components/vendor-connection.tsx'))) {
        throw new Error('connect does not re-read the verified state');
      }
      if (/provider: 'fitbit'/.test(read('src/sync/consent-text.ts'))) throw new Error('retired Fitbit Web API still offered');
    },
  },
  {
    name: 'Static: health sync remains disabled',
    run() {
      if (!/export const HEALTH_SYNC_ENABLED: boolean = false;/.test(read('src/sync/health-sync-policy.ts'))) {
        throw new Error('HEALTH_SYNC_ENABLED is not false');
      }
    },
  },
];

const results = [];
for (const t of staticTests) {
  try {
    t.run();
    results.push({ name: t.name, passed: true, detail: 'ok' });
  } catch (e) {
    results.push({ name: t.name, passed: false, detail: e instanceof Error ? e.message : String(e) });
  }
}
const { runHealthSyncSelfTests } = await import('../src/sync/health-sync-self-test.ts');
results.push(...(await runHealthSyncSelfTests()));

// Server results contract (migration 0024). The same example file is checked against the live API
// by backend/tests/postgres/test_results_pipeline.py, so a drift on either side fails a test.
const contractTests = [
  {
    name: 'App parses the server findings/notifications contract: alert vs note, ended, rules, last run',
    run: async () => {
      const { readFileSync } = await import('node:fs');
      const fmt = await import('../src/sync/server-results-format.ts');
      const contract = JSON.parse(readFileSync(new URL('../backend/tests/fixtures/results-contract.json', import.meta.url), 'utf8'));
      const parsed = fmt.parseFindingsResponse(contract.findings);
      if (!parsed || parsed.findings.length !== 2) throw new Error('findings not parsed');
      const [pattern, note] = parsed.findings;
      if (!(pattern.alert && pattern.status === 'ended' && pattern.endedOn === '2026-11-21')) throw new Error('ended pattern wrong');
      if (!(pattern.engineVersion === '1.1.0' && pattern.bandZ === 2 && pattern.explanation && !pattern.withheld)) throw new Error('rules/explanation lost');
      if (!(note.alert === false && note.status === 'active' && note.explanation === null)) throw new Error('note shown as alert');
      if (parsed.lastRunAt !== '2026-11-21T03:05:00+08:00') throw new Error('last run lost');
      if (!/^Pattern · alerted · .* ended 2026-11-21$/.test(fmt.findingLabel(pattern))) throw new Error('ended label wrong');
      if (!fmt.findingLabel(note).startsWith('Note · no alert')) throw new Error('note label wrong');
      // A persistence finding can never be shown as an alert, whatever a response says.
      const forged = { findings: [{ ...contract.findings.findings[1], alert: true }], last_run: null };
      if (fmt.parseFindingsResponse(forged)?.findings[0].alert !== false) throw new Error('single-metric alert accepted');
      // Rows outside the contract are dropped, never guessed; a non-contract body is an error.
      const junk = { findings: [{ id: 'x', kind: 'diagnosis', metrics: ['restingHeartRate'], first_seen: '2026-11-18', last_seen: '2026-11-20' }] };
      if (fmt.parseFindingsResponse(junk)?.findings.length !== 0) throw new Error('unknown kind accepted');
      if (fmt.parseFindingsResponse({ detail: 'x' }) !== null) throw new Error('error body read as empty list');
      const notes = fmt.parseNotificationsResponse(contract.notifications);
      if (!notes || notes.length !== 1 || notes[0].readAt !== null || notes[0].findingId !== pattern.id) throw new Error('notifications not parsed');
      if (fmt.parseNotificationsResponse([]) !== null) throw new Error('non-contract notifications body accepted');
    },
  },
  {
    name: 'Charts consume GET /v1/me/history: same rows as before, laid onto the window with gaps, streams kept apart',
    run: async () => {
      const { readFileSync } = await import('node:fs');
      const fmt = await import('../src/sync/server-results-format.ts');
      const contract = JSON.parse(readFileSync(new URL('../backend/tests/fixtures/results-contract.json', import.meta.url), 'utf8'));
      const h = contract.history;
      const rows = fmt.parseHistoryResponse(h, 7, '2026-11-20');
      if (!rows || rows.length !== 3) throw new Error('history rows not parsed');
      // Exactly what groupStreamHistory used to receive from the direct query.
      const keys = Object.keys(rows[0]).sort().join(',');
      if (keys !== 'basis,day,metric,series_id,stream_key,unit,value') throw new Error(`row shape changed: ${keys}`);
      const today = new Date(2026, 10, 20, 12);
      const streams = fmt.groupStreamHistory(rows, 7, today);
      if (streams.length !== 2) throw new Error('streams merged or lost');
      const rhr = streams.find((s) => s.metric === 'restingHeartRate');
      const steps = streams.find((s) => s.metric === 'steps');
      if (!rhr || !steps) throw new Error('metric missing');
      if (rhr.points.length !== 7 || rhr.points[0].day !== '2026-11-14' || rhr.points[6].day !== '2026-11-20') throw new Error('window wrong');
      if (rhr.observed !== 2 || rhr.missing !== 5 || rhr.points[1].value !== null) throw new Error('gaps filled or lost');
      if (steps.source !== "This phone's step counter · com.android.healthconnect.phone.j0123456789abcdef0123456789abcdef") {
        throw new Error(`phone source label wrong: ${steps.source}`);
      }
      // A response for another window, or not the contract at all, is an error, not an empty chart.
      if (fmt.parseHistoryResponse(h, 30, '2026-11-20') !== null) throw new Error('wrong range accepted');
      if (fmt.parseHistoryResponse(h, 7, '2026-11-21') !== null) throw new Error('wrong end accepted');
      if (fmt.parseHistoryResponse({ detail: 'x' }, 7, '2026-11-20') !== null) throw new Error('error body read as empty');
      // Rows outside the window or the contract are dropped, never guessed.
      const odd = {
        ...h,
        rows: [
          ...h.rows,
          { ...h.rows[0], day: '2026-11-13' },
          { ...h.rows[0], day: '2026-11-21' },
          { ...h.rows[0], value: null },
          { ...h.rows[0], value: 'NaN' },
          { ...h.rows[0], metric: 'bloodPressure' },
        ],
      };
      if (fmt.parseHistoryResponse(odd, 7, '2026-11-20')?.length !== 3) throw new Error('out-of-contract row accepted');
      // An empty account is an empty list, which the chart shows as "nothing stored".
      if (fmt.parseHistoryResponse({ ...h, rows: [] }, 7, '2026-11-20')?.length !== 0) throw new Error('empty history not empty');
    },
  },
  {
    name: 'App reads the consent and deletion contracts the server returns',
    run: async () => {
      const { readFileSync } = await import('node:fs');
      const { parseConsents, parseDeletionStatus } = await import('../src/sync/account-format.ts');
      const contract = JSON.parse(readFileSync(new URL('../backend/tests/fixtures/results-contract.json', import.meta.url), 'utf8'));
      const consents = parseConsents(contract.account.consents);
      if (!consents) throw new Error('consents not parsed');
      if (!(consents.google_health?.active && !consents.google_health.outdated)) throw new Error('active grant lost');
      if (!(consents.health_connect?.active && consents.health_connect.outdated)) throw new Error('outdated wording not flagged');
      if (!(consents.oura && !consents.oura.active && consents.oura.lastSyncAt)) throw new Error('inactive source with sync time lost');
      if (parseConsents({ consents: [{ provider: 'fitbit', active: true }] })?.fitbit !== undefined) throw new Error('retired source shown');
      if (parseConsents({ detail: 'x' }) !== null) throw new Error('error body read as no consent');
      const d = parseDeletionStatus(contract.account.deletion);
      if (!d || d.status !== 'pending' || d.purgeAfter !== '2026-12-21T03:05:00+00:00') throw new Error('pending deletion lost');
      if (parseDeletionStatus({ status: 'pending', purge_after: null }) !== null) throw new Error('pending without a date accepted');
      if (parseDeletionStatus({ status: 'deleted' }) !== null) throw new Error('unknown status accepted');
      if (parseDeletionStatus({ status: 'none' })?.status !== 'none') throw new Error('no deletion not read');
    },
  },
  {
    name: 'Static: account results (charts included) never touch the database directly',
    run: async () => {
      const { readFileSync } = await import('node:fs');
      const s = readFileSync(new URL('../src/sync/server-results.ts', import.meta.url), 'utf8');
      if (/requireSupabase|@\/lib\/supabase|\.from\(/.test(s)) throw new Error('server-results reads the database directly');
      if (!s.includes("apiCall('GET', `/v1/me/history?days=${range}&end=${end}`)")) throw new Error('history not read through the API');
      if (/user_?id/i.test(s.match(/\/v1\/me\/history[^`]*/)?.[0] ?? '')) throw new Error('history request names an account');
    },
  },
];
for (const t of contractTests) {
  try {
    await t.run();
    results.push({ name: t.name, passed: true, detail: 'ok' });
  } catch (e) {
    results.push({ name: t.name, passed: false, detail: e instanceof Error ? e.message : String(e) });
  }
}

for (const r of results) console.log(`${r.passed ? 'PASS' : 'FAIL'}  ${r.name}\n      ${r.detail}`);
const failed = results.filter((r) => !r.passed).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
