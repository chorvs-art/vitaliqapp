/**
 * Reads what the server worker stored with the signed-in account.
 *
 * Findings (with their deterministic, safety-gated explanations), notifications, marking a
 * notification read, the last run (0024) and the per-stream daily history for the charts (0025) all
 * go through the VITALIQ API, which takes the owner from the verified JWT. Nothing here talks to the
 * database directly.
 *
 * Nothing here writes health data. No AI is involved in any of these results.
 */
import { apiCall } from '@/api/client';

import {
  groupStreamHistory,
  parseFindingsResponse,
  parseHistoryResponse,
  parseNotificationsResponse,
  type HistoryRange,
  type ServerFindings,
  type ServerNotification,
  type StreamHistory,
  windowDays,
} from './server-results-format';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const apiError = (status: number): string => (status === 401 ? 'signed_out' : status === 503 ? 'server_unavailable' : `http_${status}`);

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error && e.message ? e.message : 'Could not reach your account.',
});

/**
 * GET /v1/me/history: the per-stream daily values of the `range` local days ending today on this
 * phone. The server returns rows only (owner from the JWT); laying them onto the window, with
 * missing days as gaps, stays in `groupStreamHistory`, exactly as when the rows were read directly.
 */
export async function readStreamHistory(range: HistoryRange, today = new Date()): Promise<Result<StreamHistory[]>> {
  const days = windowDays(range, today);
  const end = days[days.length - 1];
  try {
    const { status, body } = await apiCall('GET', `/v1/me/history?days=${range}&end=${end}`);
    if (status !== 200) return { ok: false, error: apiError(status) };
    const parsed = parseHistoryResponse(body, range, end);
    return parsed ? { ok: true, value: groupStreamHistory(parsed, range, today) } : { ok: false, error: 'unexpected_response' };
  } catch (e) {
    return fail(e);
  }
}

export type { ServerFinding, ServerFindings, ServerNotification } from './server-results-format';


/** GET /v1/me/findings: findings with explanations and the last successful run, owner from the JWT. */
export async function readServerFindings(): Promise<Result<ServerFindings>> {
  try {
    const { status, body } = await apiCall('GET', '/v1/me/findings');
    if (status !== 200) return { ok: false, error: apiError(status) };
    const parsed = parseFindingsResponse(body);
    return parsed ? { ok: true, value: parsed } : { ok: false, error: 'unexpected_response' };
  } catch (e) {
    return fail(e);
  }
}

/** GET /v1/me/notifications. */
export async function readNotifications(): Promise<Result<ServerNotification[]>> {
  try {
    const { status, body } = await apiCall('GET', '/v1/me/notifications');
    if (status !== 200) return { ok: false, error: apiError(status) };
    const parsed = parseNotificationsResponse(body);
    return parsed ? { ok: true, value: parsed } : { ok: false, error: 'unexpected_response' };
  } catch (e) {
    return fail(e);
  }
}

/** POST /v1/me/notifications/{id}/read. Another person's id answers 404, like an unknown one. */
export async function markNotificationRead(id: string): Promise<boolean> {
  try {
    const { status } = await apiCall('POST', `/v1/me/notifications/${encodeURIComponent(id)}/read`);
    return status === 204;
  } catch {
    return false;
  }
}

/** When the worker last finished a run for this account (from GET /v1/me/findings). */
export async function readLastRun(): Promise<Result<string | null>> {
  const r = await readServerFindings();
  return r.ok ? { ok: true, value: r.value.lastRunAt } : r;
}
