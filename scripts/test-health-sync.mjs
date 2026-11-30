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
      if (/\.(insert|upsert|delete|rpc)\(/.test(s)) throw new Error('server-results writes data');
      const updates = s.match(/\.update\(/g) ?? [];
      if (updates.length !== 1 || !/from\('notifications'\)\s*\.update\(\{ read_at:/.test(s)) {
        throw new Error('server-results updates something other than notifications.read_at');
      }
    },
  },
  {
    name: 'Static: consent writes only grant rows and withdrawn_at, and agreeing requires reading first',
    run() {
      const c = code(read('src/sync/consent.ts'));
      if (/\.(upsert|delete|rpc)\(/.test(c)) throw new Error('consent.ts upserts, deletes or calls an RPC');
      const inserts = c.match(/\.insert\(/g) ?? [];
      const updates = c.match(/\.update\(/g) ?? [];
      if (inserts.length !== 1 || !/from\('source_consents'\)\s*\.insert\(/.test(c)) throw new Error('unexpected insert');
      if (updates.length !== 1 || !/\.update\(\{ withdrawn_at: /.test(c)) throw new Error('unexpected update');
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
      const tokenLines = c.split('\n').filter((l) => /access_token|refresh_token/.test(l));
      if (tokenLines.length !== 1 || !/Authorization: `Bearer \$\{session\.access_token\}`/.test(tokenLines[0])) {
        throw new Error('a token appears outside the Authorization header');
      }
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

for (const r of results) console.log(`${r.passed ? 'PASS' : 'FAIL'}  ${r.name}\n      ${r.detail}`);
const failed = results.filter((r) => !r.passed).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
