/**
 * Vendor connections through the VITALIQ API (Google Health). The app never receives or stores a
 * Google token: it opens the server's authorisation URL in the system browser (an auth session,
 * not a WebView), and afterwards asks the server for the verified state. The redirect's own status
 * is only a hint; "connected" is shown only when GET /v1/connections says so.
 *
 * The person's Supabase access token is read at call time and used only in the Authorization
 * header.
 */
import * as WebBrowser from 'expo-web-browser';

import { API_BASE_URL } from '@/api/config';
import { requireSupabase, supabaseConfigured } from '@/lib/supabase';

export type VendorProvider = 'google_health' | 'garmin' | 'oura';

export type VendorStatus = {
  provider: VendorProvider;
  configured: boolean;
  status: 'not_connected' | 'pending' | 'connected' | 'account_not_linked';
  metrics: string[];
  signupUrl: string | null;
  lastPullAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const RETURN_URL = 'vitaliqapp://connect';
const TIMEOUT_MS = 30_000;

async function call(method: 'GET' | 'POST' | 'DELETE', path: string): Promise<{ status: number; body: unknown }> {
  if (!API_BASE_URL || !supabaseConfigured) throw new Error('not_configured');
  const session = (await requireSupabase().auth.getSession()).data.session;
  if (!session) throw new Error('signed_out');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${session.access_token}`, Accept: 'application/json' },
      signal: controller.signal,
    });
    const body: unknown = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

const detailOf = (body: unknown): string =>
  body && typeof body === 'object' && typeof (body as { detail?: unknown }).detail === 'string'
    ? (body as { detail: string }).detail
    : 'unavailable';

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error ? e.message : 'unavailable',
});

/** Server-verified status of every vendor. Only safe metadata; never a token. */
export async function listConnections(): Promise<Result<VendorStatus[]>> {
  try {
    const { status, body } = await call('GET', '/v1/connections');
    if (status !== 200) return { ok: false, error: detailOf(body) };
    const rows = (body as { connections?: unknown }).connections;
    if (!Array.isArray(rows)) return { ok: false, error: 'unavailable' };
    return {
      ok: true,
      value: rows.map((r: Record<string, unknown>) => ({
        provider: r.provider as VendorProvider,
        configured: r.configured === true,
        status: (r.status as VendorStatus['status']) ?? 'not_connected',
        metrics: Array.isArray(r.metrics) ? (r.metrics as string[]) : [],
        signupUrl: typeof r.signup_url === 'string' && /^https:\/\/([a-z0-9-]+\.)*google\.com\//.test(r.signup_url) ? r.signup_url : null,
        lastPullAt: typeof r.last_pull_at === 'string' ? r.last_pull_at : null,
        lastSyncAt: typeof r.last_sync_at === 'string' ? r.last_sync_at : null,
        lastError: typeof r.last_error === 'string' ? r.last_error : null,
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Opens the vendor sign-in in the system browser and waits for the redirect back to the app.
 * Resolves to the redirect's hint ('connected', 'account_not_linked', 'declined', ...) or
 * 'cancelled'. Callers must re-read listConnections() before showing anything as connected.
 */
export async function startConnect(provider: VendorProvider): Promise<Result<string>> {
  try {
    const { status, body } = await call('POST', `/v1/connections/${provider}/authorize`);
    if (status !== 200) return { ok: false, error: detailOf(body) };
    const url = (body as { authorization_url?: unknown }).authorization_url;
    if (typeof url !== 'string' || !url.startsWith('https://accounts.google.com/')) {
      return { ok: false, error: 'unexpected_authorization_url' };
    }
    const result = await WebBrowser.openAuthSessionAsync(url, RETURN_URL);
    if (result.type !== 'success') return { ok: true, value: 'cancelled' };
    // Parsed by hand: URL.searchParams is not reliable in every React Native runtime.
    const match = /[?&]status=([a-z_]+)/.exec(result.url);
    return { ok: true, value: match ? match[1] : 'unknown' };
  } catch (e) {
    return fail(e);
  }
}

export async function verifyConnection(provider: VendorProvider): Promise<Result<string>> {
  try {
    const { status, body } = await call('POST', `/v1/connections/${provider}/verify`);
    if (status !== 200) return { ok: false, error: detailOf(body) };
    return { ok: true, value: String((body as { status?: unknown }).status ?? 'unknown') };
  } catch (e) {
    return fail(e);
  }
}

export async function pullNow(provider: VendorProvider): Promise<Result<number>> {
  try {
    const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? '');
    const { status, body } = await call('POST', `/v1/connections/${provider}/pull?timezone=${tz}`);
    if (status !== 200) return { ok: false, error: detailOf(body) };
    return { ok: true, value: Number((body as { stored?: unknown }).stored ?? 0) };
  } catch (e) {
    return fail(e);
  }
}

export async function disconnectVendor(provider: VendorProvider): Promise<Result<null>> {
  try {
    const { status, body } = await call('DELETE', `/v1/connections/${provider}`);
    if (status !== 204) return { ok: false, error: detailOf(body) };
    return { ok: true, value: null };
  } catch (e) {
    return fail(e);
  }
}

/** Opens Google's own page for linking a Google Health profile, in the system browser. */
export async function openSignup(url: string): Promise<void> {
  await WebBrowser.openBrowserAsync(url);
}
