/**
 * Trends over 7, 30 and 90 days (FR-12).
 *
 * Reads `daily_metrics` and never `readings`. That is the one rule from
 * docs/system-map.html that keeps a 90-day trend cheap at any size: the hot
 * table grows at ~108k rows a student a year, the rollup at ~2,900.
 *
 * A day with no reading is ABSENT from the result, not zero and not
 * interpolated (FR-4). Callers plotting this must leave a gap.
 */
import type { MetricKey } from '@/lib/database.types';
import { requireSupabase } from '@/lib/supabase';

export type Range = 7 | 30 | 90;

export type HistoryPoint = { day: string; value: number | null };

export type MetricHistory = {
  metric: MetricKey;
  unit: string;
  points: HistoryPoint[];
  /** Days in the window with an actual value. */
  observed: number;
  /** Days in the window with no reading at all. Shown, never filled in. */
  missing: number;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Local-date window. Uses the device's own calendar so "the last 7 days" means
 * the student's days, not UTC days - the same choice the engine makes when it
 * dates an observation.
 */
function windowFor(range: Range): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to);
  // Inclusive of today, so 7 days is today plus the six before it.
  from.setDate(from.getDate() - (range - 1));
  return { from: isoDay(from), to: isoDay(to) };
}

/**
 * History for one metric. Returns an empty point list rather than an error when
 * the account simply has no rollups yet - a new account is not a failure.
 */
export async function readHistory(
  userId: string,
  metric: MetricKey,
  range: Range,
): Promise<Result<MetricHistory>> {
  const { from, to } = windowFor(range);
  try {
    const { data, error } = await requireSupabase()
      .from('daily_metrics')
      .select('day, value, unit')
      .eq('user_id', userId)
      .eq('metric', metric)
      .gte('day', from)
      .lte('day', to)
      // Ascending: a chart reads left to right, and sorting server-side keeps
      // the index on (user_id, day) doing the work.
      .order('day', { ascending: true });

    if (error) throw error;

    const rows = data ?? [];
    const points = rows.map((r) => ({ day: r.day, value: r.value }));
    const observed = points.filter((p) => p.value !== null).length;

    return {
      ok: true,
      value: {
        metric,
        unit: rows[0]?.unit ?? '',
        points,
        observed,
        // Days with no row at all, plus rows explicitly recorded as a gap.
        missing: range - observed,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * History for several metrics in ONE request.
 *
 * Deliberately not a loop of readHistory: seven metrics times three ranges
 * would be 21 round trips on a screen the student expects to switch instantly
 * (NFR-2 wants a range switch under 150ms). One query, grouped on the device.
 */
export async function readHistoryBatch(
  userId: string,
  metrics: MetricKey[],
  range: Range,
): Promise<Result<Record<string, MetricHistory>>> {
  if (metrics.length === 0) return { ok: true, value: {} };
  const { from, to } = windowFor(range);
  try {
    const { data, error } = await requireSupabase()
      .from('daily_metrics')
      .select('metric, day, value, unit')
      .eq('user_id', userId)
      .in('metric', metrics)
      .gte('day', from)
      .lte('day', to)
      .order('day', { ascending: true });

    if (error) throw error;

    const out: Record<string, MetricHistory> = {};
    for (const metric of metrics) {
      out[metric] = { metric, unit: '', points: [], observed: 0, missing: range };
    }
    for (const r of data ?? []) {
      const entry = out[r.metric];
      if (!entry) continue;
      entry.points.push({ day: r.day, value: r.value });
      if (!entry.unit && r.unit) entry.unit = r.unit;
    }
    for (const entry of Object.values(out)) {
      entry.observed = entry.points.filter((p) => p.value !== null).length;
      entry.missing = range - entry.observed;
    }

    return { ok: true, value: out };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Values only, for a sparkline. Gaps are dropped rather than zeroed, so a
 * sparkline over a patchy window is shorter instead of showing false dips.
 */
export const sparkValues = (h: MetricHistory): number[] =>
  h.points.map((p) => p.value).filter((v): v is number => v !== null);
