/**
 * Pure parsers for the account API (migration 0026): consent per source and deletion status.
 * No React Native, Supabase or path-alias imports, so the Node self-tests can load it. A body that
 * is not the contract is an error (null), never "no consent" or "no deletion".
 */
import type { ConsentProvider } from './consent-text';

export type ConsentState = {
  provider: ConsentProvider;
  active: boolean;
  grantedAt: string | null;
  /** True when the active grant was for an older wording and should be asked again. */
  outdated: boolean;
  lastSyncAt: string | null;
};

export type DeletionStatus = {
  status: 'none' | 'pending' | 'cancelled';
  purgeAfter: string | null;
};

const PROVIDERS: readonly ConsentProvider[] = ['health_connect', 'healthkit', 'google_health', 'garmin', 'oura'];

/**
 * GET /v1/me/consents. Only the five current sources are kept; an old Fitbit Web API grant does
 * not cover Google Health and is left out.
 */
export function parseConsents(body: unknown): Partial<Record<ConsentProvider, ConsentState>> | null {
  if (!body || typeof body !== 'object' || !Array.isArray((body as { consents?: unknown }).consents)) return null;
  const out: Partial<Record<ConsentProvider, ConsentState>> = {};
  for (const c of (body as { consents: unknown[] }).consents) {
    if (!c || typeof c !== 'object') continue;
    const r = c as Record<string, unknown>;
    const provider = PROVIDERS.find((p) => p === r.provider);
    if (!provider || typeof r.active !== 'boolean') continue;
    out[provider] = {
      provider,
      active: r.active,
      grantedAt: typeof r.granted_at === 'string' ? r.granted_at : null,
      outdated: r.outdated === true,
      lastSyncAt: typeof r.last_sync_at === 'string' ? r.last_sync_at : null,
    };
  }
  return out;
}

/** GET /v1/me/deletion (and the body of POST /v1/me/deletion). */
export function parseDeletionStatus(body: unknown): DeletionStatus | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.status !== 'none' && b.status !== 'pending' && b.status !== 'cancelled') return null;
  const purgeAfter = typeof b.purge_after === 'string' ? b.purge_after : null;
  if (b.status === 'pending' && !purgeAfter) return null;
  return { status: b.status, purgeAfter };
}
