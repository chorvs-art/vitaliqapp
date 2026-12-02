/**
 * Talking to the paired watch.
 *
 * Four calls, matching the device's own link surface: find it, pair with the code on its
 * screen, collect what it holds, confirm what arrived. Every call has a timeout, because a
 * watch that has gone out of range does not refuse a connection, it simply never answers, and
 * a screen that hangs on that is indistinguishable from a broken app.
 *
 * Nothing here throws for an ordinary outcome. "Out of range" and "pairing refused" are
 * states the person needs to see, so they come back as values; only a programming error
 * would throw.
 */
import { AI_TIMEOUT_MS, WATCH_LINK_URL, WATCH_TIMEOUT_MS } from './link-config';
import { parseHello, parseStatus, parseSync, type WatchHello, type WatchStatus, type WatchSync } from './link-protocol';

export type LinkFailure =
  | 'not-configured'
  | 'unreachable'
  | 'not-a-watch'
  | 'pair-required'
  | 'wrong-code'
  | 'pairing-locked'
  | 'refused';

export type LinkResult<T> = { ok: true; value: T } | { ok: false; reason: LinkFailure; status?: number };

const fail = <T,>(reason: LinkFailure, status?: number): LinkResult<T> => ({ ok: false, reason, status });

type Call = { path: string; method?: 'GET' | 'POST'; token?: string; json?: unknown; timeoutMs?: number };

/** One request to the watch. Returns the status and parsed body, or null when it never answered. */
async function call({ path, method = 'GET', token, json, timeoutMs = WATCH_TIMEOUT_MS }: Call): Promise<{ status: number; body: unknown } | null> {
  if (!WATCH_LINK_URL) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${WATCH_LINK_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: json === undefined ? undefined : JSON.stringify(json),
      signal: controller.signal,
    });
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    return { status: response.status, body };
  } catch {
    // Aborted, refused, DNS failure: from the person's side these are all "not in range".
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Is there a VITALIQ Band at the configured address, and what is it? */
export async function discover(): Promise<LinkResult<WatchHello>> {
  if (!WATCH_LINK_URL) return fail('not-configured');
  const response = await call({ path: '/link/v1/hello' });
  if (response === null) return fail('unreachable');
  if (response.status !== 200) return fail('refused', response.status);
  const hello = parseHello(response.body);
  return hello ? { ok: true, value: hello } : fail('not-a-watch', response.status);
}

/** Exchange the six-digit code shown on the watch for a token this phone keeps. */
export async function pair(code: string, label: string): Promise<LinkResult<{ token: string; device: WatchStatus }>> {
  if (!WATCH_LINK_URL) return fail('not-configured');
  const response = await call({ path: '/link/v1/pair', method: 'POST', json: { code, label } });
  if (response === null) return fail('unreachable');
  if (response.status === 403) return fail('wrong-code', 403);
  if (response.status === 429) return fail('pairing-locked', 429);
  if (response.status !== 201) return fail('refused', response.status);

  const body = response.body as { token?: unknown; device?: unknown } | null;
  const token = typeof body?.token === 'string' ? body.token : null;
  const device = parseStatus(body?.device);
  if (!token || !device) return fail('not-a-watch', response.status);
  return { ok: true, value: { token, device } };
}

/**
 * Collect what the watch holds. `since` is the revision this phone already has: passing it
 * lets the watch answer "nothing new" instead of re-sending every reading each poll.
 */
export async function sync(token: string, since: number): Promise<LinkResult<WatchSync>> {
  if (!WATCH_LINK_URL) return fail('not-configured');
  const response = await call({ path: `/link/v1/sync?since=${encodeURIComponent(String(since))}`, token });
  if (response === null) return fail('unreachable');
  // The watch was unpaired, or this build is holding a token it issued before a reset.
  if (response.status === 401) return fail('pair-required', 401);
  if (response.status !== 200) return fail('refused', response.status);
  const parsed = parseSync(response.body);
  return parsed ? { ok: true, value: parsed } : fail('not-a-watch', response.status);
}

/** Tell the watch which revision this phone has stored, which clears its sync indicator. */
export async function acknowledge(token: string, revision: number): Promise<void> {
  await call({ path: '/link/v1/ack', method: 'POST', token, json: { revision } });
}

export type AiRoute = 'insights' | 'chat' | 'recommendations';

/**
 * One AI request, answered by the rig on the PC. The Gemini key stays there: this call carries
 * only the paired token, the data and the question. Returns the parsed body, or why it failed.
 */
export async function aiRequest(token: string, route: AiRoute, json: unknown): Promise<LinkResult<unknown>> {
  if (!WATCH_LINK_URL) return fail('not-configured');
  const response = await call({ path: `/ai/v1/${route}`, method: 'POST', token, json, timeoutMs: AI_TIMEOUT_MS });
  if (response === null) return fail('unreachable');
  if (response.status === 401) return fail('pair-required', 401);
  if (response.status !== 200) return fail('refused', response.status);
  return { ok: true, value: response.body };
}
