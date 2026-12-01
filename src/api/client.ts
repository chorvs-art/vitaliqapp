/**
 * One authorised call to the VITALIQ API. The person's Supabase access token is read at call time
 * and used only in the Authorization header; it is never stored or logged here. Throws
 * `not_configured` when the build has no API or account server, and `signed_out` without a session.
 */
import { API_BASE_URL } from '@/api/config';
import { requireSupabase, supabaseConfigured } from '@/lib/supabase';

const TIMEOUT_MS = 30_000;

export async function apiCall(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  json?: unknown,
): Promise<{ status: number; body: unknown }> {
  if (!API_BASE_URL || !supabaseConfigured) throw new Error('not_configured');
  const session = (await requireSupabase().auth.getSession()).data.session;
  if (!session) throw new Error('signed_out');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        Accept: 'application/json',
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: json === undefined ? undefined : JSON.stringify(json),
      signal: controller.signal,
    });
    const body: unknown = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}
