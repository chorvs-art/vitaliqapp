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

const PROVENANCE_LABEL: Record<string, string> = {
  wearable: 'Wearable',
  unknown: 'Source not confirmed as a wearable',
  phone: "This phone's step counter",
};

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

// ------------------------------------------------------------------ API contract (migration 0024)

/**
 * One finding as GET /v1/me/findings returns it. `alert` is true only for a multi-metric pattern;
 * a single-metric finding is a note. `status` is `ended` once the worker set `ended_on`.
 * Explanations are deterministic templates that passed (or were withheld by) the safety gate.
 */
export type ServerFinding = {
  id: string;
  kind: 'co_occurrence' | 'persistence';
  alert: boolean;
  metrics: HealthMetricKey[];
  direction: 'above' | 'below' | 'mixed' | null;
  firstSeen: string;
  lastSeen: string;
  endedOn: string | null;
  status: 'active' | 'ended';
  explanation: string | null;
  withheld: boolean;
  /** Rule version the finding was judged with, e.g. "1.1.0". */
  engineVersion: string | null;
  /** The provisional band (|z| >= band) the finding was judged with. */
  bandZ: number | null;
};

export type ServerFindings = { findings: ServerFinding[]; lastRunAt: string | null };

export type ServerNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  findingId: string | null;
};

const METRIC_KEYS = new Set<string>([
  'restingHeartRate',
  'heartRate',
  'hrvRmssd',
  'respiratoryRate',
  'skinTemperature',
  'sleepSession',
  'steps',
]);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/**
 * Validates the findings response. A row that does not match the contract is dropped, never
 * guessed at; a body that is not the contract at all is an error, not an empty list.
 */
export function parseFindingsResponse(body: unknown): ServerFindings | null {
  if (!isObj(body) || !Array.isArray(body.findings)) return null;
  const findings: ServerFinding[] = [];
  for (const f of body.findings) {
    if (!isObj(f)) continue;
    const id = str(f.id);
    const kind = f.kind === 'co_occurrence' || f.kind === 'persistence' ? f.kind : null;
    const firstSeen = day(f.first_seen);
    const lastSeen = day(f.last_seen);
    const metrics = Array.isArray(f.metrics) ? f.metrics.filter((m): m is HealthMetricKey => METRIC_KEYS.has(String(m))) : [];
    if (!id || !kind || !firstSeen || !lastSeen || metrics.length === 0) continue;
    const endedOn = day(f.ended_on);
    const ex = isObj(f.explanation) ? f.explanation : null;
    const rules = isObj(f.rules) ? f.rules : {};
    const direction = f.direction === 'above' || f.direction === 'below' || f.direction === 'mixed' ? f.direction : null;
    findings.push({
      id,
      kind,
      // Never trust a client-side guess: only the server's flag, and only for a pattern.
      alert: f.alert === true && kind === 'co_occurrence',
      metrics,
      direction,
      firstSeen,
      lastSeen,
      endedOn,
      status: endedOn ? 'ended' : 'active',
      explanation: ex ? str(ex.text) : null,
      withheld: ex?.gate_verdict === 'withheld',
      engineVersion: str(rules.engine_version),
      bandZ: typeof rules.band_z === 'number' ? rules.band_z : null,
    });
  }
  const lastRun = isObj(body.last_run) ? str(body.last_run.finished_at) : null;
  return { findings, lastRunAt: lastRun };
}

export function parseNotificationsResponse(body: unknown): ServerNotification[] | null {
  if (!isObj(body) || !Array.isArray(body.notifications)) return null;
  const out: ServerNotification[] = [];
  for (const n of body.notifications) {
    if (!isObj(n)) continue;
    const id = str(n.id);
    const title = str(n.title);
    const notificationBody = str(n.body);
    const createdAt = str(n.created_at);
    if (!id || !title || notificationBody === null || !createdAt) continue;
    out.push({
      id,
      kind: str(n.kind) ?? 'system',
      title,
      body: notificationBody,
      createdAt,
      readAt: str(n.read_at),
      findingId: str(n.finding_id),
    });
  }
  return out;
}

/** The label above a finding card: alerts and notes are never confused, and ended is said. */
export function findingLabel(f: Pick<ServerFinding, 'alert' | 'status' | 'firstSeen' | 'lastSeen' | 'endedOn'>): string {
  const what = f.alert ? 'Pattern · alerted' : 'Note · no alert';
  const when = f.status === 'ended' ? `${f.firstSeen} to ${f.lastSeen}, ended ${f.endedOn}` : `since ${f.firstSeen}, still seen ${f.lastSeen}`;
  return `${what} · ${when}`;
}

/**
 * Validates GET /v1/me/history (0025) and returns its rows in the shape `groupStreamHistory` takes.
 * The response must be for the window that was asked for; a row outside the contract or outside the
 * window is dropped, never guessed at; a body that is not the contract is an error (null), not an
 * empty history.
 */
export function parseHistoryResponse(body: unknown, range: HistoryRange, end: string): StreamRow[] | null {
  if (!isObj(body) || !Array.isArray(body.rows) || body.days !== range || body.to !== end) return null;
  const from = day(body.from);
  if (!from) return null;
  const rows: StreamRow[] = [];
  for (const r of body.rows) {
    if (!isObj(r)) continue;
    const seriesId = str(r.series_id);
    const streamKey = str(r.stream_key);
    const metric = METRIC_KEYS.has(String(r.metric)) ? (r.metric as HealthMetricKey) : null;
    const basis = str(r.basis);
    const d = day(r.day);
    const unit = str(r.unit);
    const value = typeof r.value === 'number' && Number.isFinite(r.value) ? r.value : null;
    if (!seriesId || !streamKey || !metric || !basis || !d || !unit || value === null) continue;
    if (d < from || d > end) continue;
    rows.push({ series_id: seriesId, stream_key: streamKey, metric, basis, day: d, value, unit });
  }
  return rows;
}
