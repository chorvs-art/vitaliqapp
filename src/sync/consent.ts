/**
 * Per-source consent records (migration 0017) and per-source sync times (connections).
 * Granting inserts one row; withdrawing sets withdrawn_at. The server refuses uploads from a
 * source without an active grant, whatever this phone believes.
 */
import type { HealthMetricKey } from '@/health/health-data.types';
import { requireSupabase } from '@/lib/supabase';

import { CONSENT_PURPOSE_VERSION, type ConsentProvider } from './consent-text';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export type ConsentState = {
  provider: ConsentProvider;
  active: boolean;
  grantedAt: string | null;
  /** True when the active grant was for an older wording and should be asked again. */
  outdated: boolean;
  lastSyncAt: string | null;
};

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error && e.message ? e.message : 'Could not reach your account.',
});

export async function readConsents(userId: string): Promise<Result<Partial<Record<ConsentProvider, ConsentState>>>> {
  try {
    const db = requireSupabase();
    const [consents, connections] = await Promise.all([
      db
        .from('source_consents')
        .select('provider, purpose_version, granted_at, withdrawn_at')
        .eq('user_id', userId)
        .is('withdrawn_at', null),
      db.from('connections').select('provider, last_sync_at').eq('user_id', userId),
    ]);
    if (consents.error) throw consents.error;
    if (connections.error) throw connections.error;
    const sync = new Map((connections.data ?? []).map((c) => [c.provider, c.last_sync_at]));
    const out: Partial<Record<ConsentProvider, ConsentState>> = {};
    for (const c of consents.data ?? []) {
      // The Fitbit Web API is retired; an old Fitbit agreement does not cover Google Health.
      if (c.provider === 'fitbit') continue;
      out[c.provider] = {
        provider: c.provider,
        active: true,
        grantedAt: c.granted_at,
        outdated: c.purpose_version !== CONSENT_PURPOSE_VERSION,
        lastSyncAt: sync.get(c.provider) ?? null,
      };
    }
    for (const [provider, at] of sync) {
      if (provider in out || !['health_connect', 'healthkit', 'google_health', 'garmin', 'oura'].includes(provider)) continue;
      const p = provider as ConsentProvider;
      out[p] = { provider: p, active: false, grantedAt: null, outdated: false, lastSyncAt: at };
    }
    return { ok: true, value: out };
  } catch (e) {
    return fail(e);
  }
}

export async function grantConsent(userId: string, provider: ConsentProvider, metrics: HealthMetricKey[]): Promise<Result<null>> {
  try {
    const { error } = await requireSupabase()
      .from('source_consents')
      .insert({ user_id: userId, provider, metrics, purpose_version: CONSENT_PURPOSE_VERSION });
    if (error) throw error;
    return { ok: true, value: null };
  } catch (e) {
    return fail(e);
  }
}

export async function withdrawConsent(userId: string, provider: ConsentProvider): Promise<Result<null>> {
  try {
    const { error } = await requireSupabase()
      .from('source_consents')
      .update({ withdrawn_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('provider', provider)
      .is('withdrawn_at', null);
    if (error) throw error;
    return { ok: true, value: null };
  } catch (e) {
    return fail(e);
  }
}
