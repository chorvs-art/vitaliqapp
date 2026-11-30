/**
 * Family sharing against the server (FR-16, FR-25, FR-26, NFR-12, NFR-14, NFR-27).
 *
 * Every function here is a thin call onto an RPC in supabase/migrations/0003.
 * Nothing in this file decides who may see what - that decision lives in the
 * database, because a client-side check is not a check. In particular:
 *
 *   * Invite codes are generated and validated SERVER-side. The app no longer
 *     calls Math.random() to mint one, which is what made FR-26 unenforceable.
 *   * Reading someone else's metrics goes through get_shared_daily_metrics(),
 *     which re-checks the share and writes an audit row in the same transaction.
 *     There is no table policy that would let a viewer select those rows.
 */
import type { MetricKey } from '@/lib/database.types';
import { requireSupabase } from '@/lib/supabase';

import { groupStreamHistory, windowDays, type HistoryRange, type StreamHistory } from './server-results-format';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error ? e.message : String(e),
});

/** Formats a stored code for reading aloud. The server stores it unspaced. */
export const prettyCode = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

export type Invite = {
  code: string;
  metrics: MetricKey[];
  label: string | null;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
};

/**
 * Issue a code. The server caps live codes at 10 per owner and rejects an
 * invite that grants nothing, so both of those come back as errors rather than
 * being pre-empted here.
 */
export async function issueInvite(
  metrics: MetricKey[],
  label?: string,
): Promise<Result<{ code: string; expiresAt: string }>> {
  try {
    const { data, error } = await requireSupabase().rpc('issue_invite', {
      p_metrics: metrics,
      p_label: label ?? null,
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.code) throw new Error('The server did not return a code.');
    return { ok: true, value: { code: row.code, expiresAt: row.expires_at } };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Redeem someone else's code. Since migration 0013 the server answers expected
 * failures with a status instead of an error, so the failed attempt is recorded
 * and counted towards its rate limit:
 *
 *   'redeemed'     - owner_id and metrics are set.
 *   'invalid'      - one generic answer for every reason (expired, already used,
 *                    unknown, your own), so this cannot be used to work out
 *                    which codes exist.
 *   'rate_limited' - too many failed attempts in the last 15 minutes.
 *
 * Unexpected problems still arrive as errors and are shown as-is.
 */
export async function redeemInvite(
  code: string,
): Promise<Result<{ ownerId: string; metrics: MetricKey[] }>> {
  try {
    const { data, error } = await requireSupabase().rpc('redeem_invite', { p_code: code });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (row?.status === 'rate_limited') throw new Error('Too many attempts. Try again in 15 minutes.');
    if (row?.status !== 'redeemed' || !row.owner_id || !row.metrics) throw new Error('That code is not valid.');
    return { ok: true, value: { ownerId: row.owner_id, metrics: row.metrics } };
  } catch (e) {
    return fail(e);
  }
}

export async function revokeInvite(code: string): Promise<Result<true>> {
  try {
    const { error } = await requireSupabase().rpc('revoke_invite', { p_code: code });
    if (error) throw error;
    return { ok: true, value: true };
  } catch (e) {
    return fail(e);
  }
}

/** The owner's own codes, newest first. Policy limits this to their rows. */
export async function listInvites(): Promise<Result<Invite[]>> {
  try {
    const { data, error } = await requireSupabase()
      .from('invites')
      .select('code, metrics, label, expires_at, used_at, revoked_at')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return {
      ok: true,
      value: (data ?? []).map((r) => ({
        code: r.code,
        metrics: r.metrics,
        label: r.label,
        expiresAt: r.expires_at,
        usedAt: r.used_at,
        revokedAt: r.revoked_at,
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

export type Share = {
  id: string;
  ownerId: string;
  viewerId: string;
  metrics: MetricKey[];
  grantedAt: string;
};

/**
 * Live shares in both directions. The policy returns rows where the student is
 * either side, so the caller separates them by comparing against its own id.
 */
export async function listShares(userId: string): Promise<
  Result<{ sharedByMe: Share[]; sharedWithMe: Share[] }>
> {
  try {
    const { data, error } = await requireSupabase()
      .from('shares')
      .select('id, owner_id, viewer_id, metrics, granted_at')
      .is('revoked_at', null);
    if (error) throw error;

    const all: Share[] = (data ?? []).map((r) => ({
      id: r.id,
      ownerId: r.owner_id,
      viewerId: r.viewer_id,
      metrics: r.metrics,
      grantedAt: r.granted_at,
    }));

    return {
      ok: true,
      value: {
        sharedByMe: all.filter((s) => s.ownerId === userId),
        sharedWithMe: all.filter((s) => s.viewerId === userId),
      },
    };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Narrow what one viewer sees. Only the owner may do this, and the policy on
 * `shares` enforces that - passing someone else's share id simply updates
 * nothing.
 */
export async function setShareMetrics(shareId: string, metrics: MetricKey[]): Promise<Result<true>> {
  try {
    const { error } = await requireSupabase()
      .from('shares')
      .update({ metrics })
      .eq('id', shareId);
    if (error) throw error;
    return { ok: true, value: true };
  } catch (e) {
    return fail(e);
  }
}

/** Either side may end a share. Takes effect immediately (NFR-14). */
export async function revokeShare(shareId: string): Promise<Result<true>> {
  try {
    const { error } = await requireSupabase().rpc('revoke_share', { p_share_id: shareId });
    if (error) throw error;
    return { ok: true, value: true };
  } catch (e) {
    return fail(e);
  }
}

export type SharedPoint = { metric: MetricKey; day: string; value: number | null; unit: string };

/**
 * Read a family member's shared readings. This is the ONLY path to another
 * person's data, and it writes an audit entry every time it succeeds.
 */
export async function readSharedMetrics(
  ownerId: string,
  from?: string,
  to?: string,
): Promise<Result<SharedPoint[]>> {
  try {
    const { data, error } = await requireSupabase().rpc('get_shared_daily_metrics', {
      p_owner: ownerId,
      ...(from ? { p_from: from } : {}),
      ...(to ? { p_to: to } : {}),
    });
    if (error) throw error;
    return { ok: true, value: (data ?? []) as SharedPoint[] };
  } catch (e) {
    return fail(e);
  }
}

/**
 * A family member's per-stream daily values (0019). Same rules as readSharedMetrics: the share is
 * re-checked and the read is logged on the server every time. Streams arrive numbered per metric
 * with their provenance, never with the app or device that recorded them, and are never merged.
 */
export async function readSharedStreams(ownerId: string, range: HistoryRange, today = new Date()): Promise<Result<StreamHistory[]>> {
  const days = windowDays(range, today);
  try {
    const { data, error } = await requireSupabase().rpc('get_shared_stream_metrics', {
      p_owner: ownerId,
      p_from: days[0],
      p_to: days[days.length - 1],
    });
    if (error) throw error;
    const rows = (data ?? []).map((r) => ({
      series_id: `${r.metric}#${r.basis}#${r.stream_no}`,
      // Only the provenance is known to the viewer; the label says which numbered stream it is.
      stream_key: `${r.metric}|shared|${r.provenance}|no-origin|no-device|-`,
      metric: r.metric,
      basis: r.basis,
      day: r.day,
      value: r.value,
      unit: r.unit,
    }));
    const streams = groupStreamHistory(rows, range, today).map((s) => ({
      ...s,
      source: `${s.source} · stream ${s.seriesId.split('#')[2]}`,
    }));
    return { ok: true, value: streams };
  } catch (e) {
    return fail(e);
  }
}

export type AuditEntry = { id: number; actorId: string | null; action: string; at: string };

/**
 * Who looked at my data. NFR-12 exists so a student can actually see this, so
 * it is a real screen's worth of data, not just a server-side log.
 */
export async function readMyAuditLog(limit = 50): Promise<Result<AuditEntry[]>> {
  try {
    const { data, error } = await requireSupabase()
      .from('audit_log')
      .select('id, actor_id, action, at')
      .order('at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return {
      ok: true,
      value: (data ?? []).map((r) => ({ id: r.id, actorId: r.actor_id, action: r.action, at: r.at })),
    };
  } catch (e) {
    return fail(e);
  }
}
