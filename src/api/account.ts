/**
 * Account deletion and device registration through the VITALIQ API (migration 0026). The account
 * is always the signed-in one: the server takes it from the access token, never from anything
 * sent here. A push token goes only in a request body, is never stored or logged on the phone,
 * and is never returned by the server.
 */
import { apiCall } from '@/api/client';
import { parseDeletionStatus, type DeletionStatus } from '@/sync/account-format';

export type { DeletionStatus } from '@/sync/account-format';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const detailOf = (body: unknown, status: number): string =>
  body && typeof body === 'object' && typeof (body as { detail?: unknown }).detail === 'string'
    ? (body as { detail: string }).detail
    : status === 401
      ? 'signed_out'
      : `http_${status}`;

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error && e.message ? e.message : 'unavailable',
});

export async function readDeletionStatus(): Promise<Result<DeletionStatus>> {
  try {
    const { status, body } = await apiCall('GET', '/v1/me/deletion');
    if (status !== 200) return { ok: false, error: detailOf(body, status) };
    const parsed = parseDeletionStatus(body);
    return parsed ? { ok: true, value: parsed } : { ok: false, error: 'unexpected_response' };
  } catch (e) {
    return fail(e);
  }
}

/** Schedules erasure after the server's 30-day grace period; returns the date. */
export async function requestAccountDeletion(): Promise<Result<string>> {
  try {
    const { status, body } = await apiCall('POST', '/v1/me/deletion');
    const parsed = status === 202 ? parseDeletionStatus(body) : null;
    return parsed?.purgeAfter ? { ok: true, value: parsed.purgeAfter } : { ok: false, error: detailOf(body, status) };
  } catch (e) {
    return fail(e);
  }
}

/** True when a pending deletion was cancelled (only possible within the grace period). */
export async function cancelAccountDeletion(): Promise<Result<boolean>> {
  try {
    const { status, body } = await apiCall('DELETE', '/v1/me/deletion');
    if (status !== 200 || !body || typeof (body as { cancelled?: unknown }).cancelled !== 'boolean') {
      return { ok: false, error: detailOf(body, status) };
    }
    return { ok: true, value: (body as { cancelled: boolean }).cancelled };
  } catch (e) {
    return fail(e);
  }
}

export async function registerDeviceToken(token: string, platform: 'ios' | 'android'): Promise<boolean> {
  try {
    return (await apiCall('POST', '/v1/me/push-tokens', { token, platform })).status === 204;
  } catch {
    return false;
  }
}

export async function removeDeviceToken(token: string): Promise<boolean> {
  try {
    return (await apiCall('POST', '/v1/me/push-tokens/remove', { token })).status === 204;
  } catch {
    return false;
  }
}
