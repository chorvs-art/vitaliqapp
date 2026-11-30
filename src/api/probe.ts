/**
 * Development-only connectivity probe: phone -> FastAPI backend, with the Supabase session.
 *
 * It sends NO health data. The authenticated request posts the literal empty object `{}` to the
 * ingestion route, which the backend refuses at body validation (HTTP 422) after the access token
 * has been verified, and before its ingestion service or database is reached. A 401 means the
 * token was rejected. Nothing can be stored by this request.
 *
 * The access token is read at call time and used only in the Authorization header. It is never
 * logged, stored, returned or put in React state. Response bodies are never read.
 */
import { requireSupabase, supabaseConfigured } from '@/lib/supabase';

import { API_BASE_URL } from './config';

export type ApiAuthStatus = 'accepted' | 'rejected' | 'unavailable' | 'signed-out';

export type ApiProbeResult = { reachable: boolean; authStatus: ApiAuthStatus };

const TIMEOUT_MS = 8000;

const HEALTH_PATH = '/healthz';
const AUTH_CHECK_PATH = '/v1/health/readings/batch';

/** fetch with a timeout. Resolves to the HTTP status only, or null on timeout or network error. */
async function statusOf(url: string, init: RequestInit): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return response.status;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runApiProbe(): Promise<ApiProbeResult> {
  if (!__DEV__ || !API_BASE_URL) return { reachable: false, authStatus: 'unavailable' };

  const health = await statusOf(`${API_BASE_URL}${HEALTH_PATH}`, { method: 'GET' });
  if (health !== 200) return { reachable: false, authStatus: 'unavailable' };

  // Without a configured project there can be no session.
  if (!supabaseConfigured) return { reachable: true, authStatus: 'signed-out' };

  let session;
  try {
    ({ data: { session } } = await requireSupabase().auth.getSession());
  } catch {
    return { reachable: true, authStatus: 'unavailable' };
  }
  if (!session) return { reachable: true, authStatus: 'signed-out' };

  const status = await statusOf(`${API_BASE_URL}${AUTH_CHECK_PATH}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });

  if (status === 422) return { reachable: true, authStatus: 'accepted' };
  if (status === 401) return { reachable: true, authStatus: 'rejected' };
  return { reachable: true, authStatus: 'unavailable' };
}
