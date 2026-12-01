/**
 * Per-source consent through the VITALIQ API (migration 0026). The server decides which purpose
 * text is current and which metrics each source can supply, records every grant and withdrawal
 * with a timestamp in the audit log, refuses new agreement while an account deletion is pending,
 * and refuses uploads from a source without an active grant, whatever this phone believes. The
 * account is the signed-in one, taken by the server from the access token.
 */
import { apiCall } from '@/api/client';
import type { HealthMetricKey } from '@/health/health-data.types';

import { parseConsents, type ConsentState } from './account-format';
import { CONSENT_PURPOSE_VERSION, type ConsentProvider } from './consent-text';

export type { ConsentState } from './account-format';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** What the server said, in words the consent card can show. */
const REFUSAL: Record<string, string> = {
  deletion_pending: 'Your account is scheduled for deletion, so nothing new can be agreed. Cancel the deletion first.',
  purpose_version_not_current: 'The purpose text has changed. Update the app to read the current wording.',
  provider_not_available: 'This source is not available yet.',
  provider_retired: 'This source has been retired.',
  signed_out: 'Sign in again to change what you agreed to.',
};

const errorOf = (body: unknown, status: number): string => {
  const detail = body && typeof body === 'object' ? (body as { detail?: unknown }).detail : undefined;
  if (typeof detail === 'string' && REFUSAL[detail]) return REFUSAL[detail];
  if (status === 401) return REFUSAL.signed_out;
  return 'Could not reach your account.';
};

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error && e.message === 'signed_out' ? REFUSAL.signed_out : 'Could not reach your account.',
});

export async function readConsents(): Promise<Result<Partial<Record<ConsentProvider, ConsentState>>>> {
  try {
    const { status, body } = await apiCall('GET', '/v1/me/consents');
    if (status !== 200) return { ok: false, error: errorOf(body, status) };
    const parsed = parseConsents(body);
    return parsed ? { ok: true, value: parsed } : { ok: false, error: 'Could not reach your account.' };
  } catch (e) {
    return fail(e);
  }
}

export async function grantConsent(provider: ConsentProvider, metrics: HealthMetricKey[]): Promise<Result<null>> {
  try {
    const { status, body } = await apiCall('PUT', `/v1/me/consents/${provider}`, {
      metrics,
      purpose_version: CONSENT_PURPOSE_VERSION,
    });
    return status === 200 ? { ok: true, value: null } : { ok: false, error: errorOf(body, status) };
  } catch (e) {
    return fail(e);
  }
}

export async function withdrawConsent(provider: ConsentProvider): Promise<Result<null>> {
  try {
    const { status, body } = await apiCall('DELETE', `/v1/me/consents/${provider}`);
    return status === 200 ? { ok: true, value: null } : { ok: false, error: errorOf(body, status) };
  } catch (e) {
    return fail(e);
  }
}
