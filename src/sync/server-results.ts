/**
 * Reads what the server worker stored with the signed-in account: per-stream daily history,
 * findings with their deterministic explanations, notifications and the last run. Read-only,
 * through the owner-only RLS policies (0002, 0004, 0014); nothing here writes health data.
 * The only write is marking one of the person's own notifications as read.
 */
import { requireSupabase } from '@/lib/supabase';
import type { MetricKey } from '@/lib/database.types';

import { groupStreamHistory, type HistoryRange, type StreamHistory } from './server-results-format';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const SERVER_ENGINE = 'server_mean_sd_42d';

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error && e.message ? e.message : 'Could not reach your account.',
});

export async function readStreamHistory(userId: string, range: HistoryRange, today = new Date()): Promise<Result<StreamHistory[]>> {
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (range - 1));
  const fromDay = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`;
  try {
    const { data, error } = await requireSupabase()
      .from('daily_stream_metrics')
      .select('series_id, stream_key, metric, basis, day, value, unit')
      .eq('user_id', userId)
      .gte('day', fromDay)
      .order('day', { ascending: true })
      .limit(5000);
    if (error) throw error;
    return { ok: true, value: groupStreamHistory(data ?? [], range, today) };
  } catch (e) {
    return fail(e);
  }
}

export type ServerFinding = {
  id: string;
  kind: string;
  metrics: MetricKey[];
  direction: 'above' | 'below' | 'mixed' | null;
  firstSeen: string;
  lastSeen: string;
  explanation: string | null;
  withheld: boolean;
};

export async function readServerFindings(userId: string): Promise<Result<ServerFinding[]>> {
  try {
    const db = requireSupabase();
    const { data: findings, error } = await db
      .from('findings')
      .select('id, kind, metrics, direction, first_seen, last_seen')
      .eq('user_id', userId)
      .eq('engine', SERVER_ENGINE)
      .order('last_seen', { ascending: false })
      .limit(20);
    if (error) throw error;
    const ids = (findings ?? []).map((f) => f.id);
    const texts = new Map<string, { text: string; withheld: boolean }>();
    if (ids.length) {
      const { data: ex, error: exError } = await db
        .from('explanations')
        .select('finding_id, text, gate_verdict')
        .in('finding_id', ids);
      if (exError) throw exError;
      for (const e of ex ?? []) texts.set(e.finding_id, { text: e.text, withheld: e.gate_verdict === 'withheld' });
    }
    return {
      ok: true,
      value: (findings ?? []).map((f) => ({
        id: f.id,
        kind: f.kind,
        metrics: f.metrics,
        direction: f.direction,
        firstSeen: f.first_seen,
        lastSeen: f.last_seen,
        explanation: texts.get(f.id)?.text ?? null,
        withheld: texts.get(f.id)?.withheld ?? false,
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

export type ServerNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
};

export async function readNotifications(userId: string): Promise<Result<ServerNotification[]>> {
  try {
    const { data, error } = await requireSupabase()
      .from('notifications')
      .select('id, kind, title, body, created_at, read_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    return {
      ok: true,
      value: (data ?? []).map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        body: n.body,
        createdAt: n.created_at,
        readAt: n.read_at,
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

export async function markNotificationRead(id: string): Promise<boolean> {
  try {
    const { error } = await requireSupabase()
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('id', id)
      .is('read_at', null);
    return !error;
  } catch {
    return false;
  }
}

export async function readLastRun(userId: string): Promise<Result<string | null>> {
  try {
    const { data, error } = await requireSupabase()
      .from('processing_runs')
      .select('finished_at')
      .eq('user_id', userId)
      .eq('status', 'succeeded')
      .order('run_day', { ascending: false })
      .limit(1);
    if (error) throw error;
    return { ok: true, value: data?.[0]?.finished_at ?? null };
  } catch (e) {
    return fail(e);
  }
}
