/**
 * Pure helpers for results the server worker stores with the account (migration 0014): per-stream
 * daily history, findings and run freshness. No React Native or Supabase imports, so the Node
 * self-tests can load it.
 *
 * Rules carried over from the System Map:
 * - streams are never merged: each stream_key + basis is its own series (FR-2, provenance);
 * - a day without a value is a gap, never zero or interpolated (FR-4);
 * - results say how old they are, and old results are not presented as current (FR-23, NFR-4).
 */
import type { HealthMetricKey } from '../health/health-data.types';

export type HistoryRange = 7 | 30 | 90;

export type StreamRow = {
  series_id: string;
  stream_key: string;
  metric: HealthMetricKey;
  basis: string;
  day: string;
  value: number;
  unit: string;
};

export type StreamHistory = {
  seriesId: string;
  metric: HealthMetricKey;
  basis: string;
  unit: string;
  source: string;
  /** One entry per day of the window, oldest first. null = no value that day. */
  points: { day: string; value: number | null }[];
  observed: number;
  missing: number;
};

const PROVENANCE_LABEL: Record<string, string> = { wearable: 'Wearable', unknown: 'Source not confirmed as a wearable' };

/** "metric|provider|provenance|origin|type/manufacturer/model|location" -> readable source. */
export function streamSourceLabel(streamKey: string): string {
  const [, , provenance = 'unknown', origin = 'no-origin', device = 'no-device', location = '-'] = streamKey.split('|');
  const parts = [PROVENANCE_LABEL[provenance] ?? provenance];
  if (origin !== 'no-origin') parts.push(origin);
  if (device !== 'no-device') {
    const [, manufacturer = '-', model = '-'] = device.split('/');
    const name = [manufacturer, model].filter((x) => x && x !== '-').join(' ');
    if (name) parts.push(name);
  }
  if (location && location !== '-') parts.push(location);
  return parts.join(' · ');
}

const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The local days of the window ending today, oldest first. */
export function windowDays(range: HistoryRange, today: Date): string[] {
  const out: string[] = [];
  for (let k = range - 1; k >= 0; k--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - k);
    out.push(isoDay(d));
  }
  return out;
}

export function groupStreamHistory(rows: readonly StreamRow[], range: HistoryRange, today: Date): StreamHistory[] {
  const days = windowDays(range, today);
  const bySeries = new Map<string, StreamRow[]>();
  for (const r of rows) {
    const list = bySeries.get(r.series_id) ?? [];
    list.push(r);
    bySeries.set(r.series_id, list);
  }
  const out: StreamHistory[] = [];
  for (const [seriesId, list] of [...bySeries.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const values = new Map(list.map((r) => [r.day, r.value]));
    const points = days.map((day) => ({ day, value: values.has(day) ? (values.get(day) as number) : null }));
    const observed = points.filter((p) => p.value !== null).length;
    const first = list[0];
    out.push({
      seriesId,
      metric: first.metric,
      basis: first.basis,
      unit: first.unit,
      source: streamSourceLabel(first.stream_key),
      points,
      observed,
      missing: points.length - observed,
    });
  }
  return out;
}

/** Hours after which server results are labelled stale rather than current. */
export const STALE_AFTER_HOURS = 36;

export function freshness(finishedAt: string | null, now: Date): { stale: boolean; text: string } {
  if (!finishedAt) return { stale: true, text: 'Not processed on the server yet.' };
  const hours = (now.getTime() - Date.parse(finishedAt)) / 3_600_000;
  const when = new Date(finishedAt).toLocaleString();
  if (!Number.isFinite(hours)) return { stale: true, text: 'Last processing time is unknown.' };
  if (hours > STALE_AFTER_HOURS) return { stale: true, text: `Last processed ${when}. This is out of date.` };
  return { stale: false, text: `Last processed ${when}.` };
}

const METRIC_NAME: Record<HealthMetricKey, string> = {
  restingHeartRate: 'Resting heart rate',
  heartRate: 'Heart rate',
  hrvRmssd: 'Heart rate variability',
  respiratoryRate: 'Breathing rate',
  skinTemperature: 'Skin temperature change',
  sleepSession: 'Sleep',
  steps: 'Steps',
};

export function metricName(m: HealthMetricKey): string {
  return METRIC_NAME[m] ?? m;
}

export function findingTitle(f: { kind: string; metrics: HealthMetricKey[] }): string {
  if (f.kind === 'co_occurrence') return `${f.metrics.length} readings changed together`;
  return `${metricName(f.metrics[0])} outside your usual range`;
}

/** FR-26: an invite code works until it is used, cancelled or expires. */
export function isLiveInvite(
  i: { usedAt: string | null; revokedAt: string | null; expiresAt: string },
  now = Date.now(),
): boolean {
  return !i.usedAt && !i.revokedAt && Date.parse(i.expiresAt) > now;
}
