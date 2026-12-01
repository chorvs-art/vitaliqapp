/**
 * Health-reading upload to the FastAPI ingestion API (contract vitaliq.health-readings.v1,
 * backend/README.md). This is the System Map path: phone -> FastAPI -> PostgreSQL. It replaces the
 * deprecated direct Supabase uploader (src/sync/push.ts) once it is switched on.
 *
 * NOT ACTIVE. Nothing calls uploadReadings yet, and it refuses to send anything while
 * HEALTH_SYNC_ENABLED is false (src/sync/health-sync-policy.ts) or without the person's recorded
 * consent. Switching it on is a reviewed product decision (consent wording, retention), not a
 * code change alone.
 *
 * What is never sent: synthetic or manual readings (the server refuses them too), readings
 * claiming 'wearable' without the device metadata that supports it, the cross-app daily steps
 * aggregate (it merges sources), and display-only labels. No user id is sent: the server takes
 * the owner from the verified token.
 *
 * Pure apart from the injected fetch and token getter, so the mapping is testable in Node.
 */
import type { HealthMetricKey, NormalizedReading } from '../health/health-data.types';
import { HEALTH_SYNC_DISABLED_REASON, HEALTH_SYNC_ENABLED } from '../sync/health-sync-policy';

export const SCHEMA_VERSION = 'vitaliq.health-readings.v1';
export const MAX_READINGS_PER_BATCH = 500;
const BATCH_PATH = '/v1/health/readings/batch';
const TIMEOUT_MS = 15000;

type Detail = {
  representation?: 'delta';
  baseline_celsius?: number;
  measurement_location?: string;
  method?: 'RMSSD';
  sample_count?: number;
  last_sample_bpm?: number;
  stages_present?: boolean;
  stage_count?: number;
  asleep_minutes?: number;
};

export type ContractReading = {
  metric: HealthMetricKey;
  value: number | null;
  unit: string;
  start: string;
  end: string;
  zone_offset_seconds: number | null;
  source: 'health_connect';
  origin: string | null;
  device: { type: number | null; manufacturer: string | null; model: string | null } | null;
  recording_method: number | null;
  provenance: 'wearable' | 'unknown' | 'phone';
  external_id: null;
  detail: Detail | null;
};

export type ContractBatch = { schema_version: typeof SCHEMA_VERSION; batch_id: string; readings: ContractReading[] };

/** Mobile detail key -> contract key, per metric (backend README "Mapping"). */
const DETAIL_MAP: Partial<Record<HealthMetricKey, Record<string, keyof Detail>>> = {
  skinTemperature: { representation: 'representation', baselineCelsius: 'baseline_celsius', location: 'measurement_location' },
  hrvRmssd: { method: 'method' },
  heartRate: { samples: 'sample_count', lastSampleBpm: 'last_sample_bpm' },
  sleepSession: { stagesPresent: 'stages_present', stageCount: 'stage_count', asleepMinutes: 'asleep_minutes' },
};

const WEARABLE_DEVICE_TYPES = new Set([1, 4, 6, 7]);

export type SkipReason =
  | 'synthetic'
  | 'manual'
  | 'unsupported_wearable_claim'
  | 'phone_source_not_steps'
  | 'aggregate'
  | 'invalid';

/** Contract form of one reading, or why it is not sent. Mirrors the server policy order. */
export function toContractReading(r: NormalizedReading): ContractReading | SkipReason {
  if (r.provenance === 'synthetic') return 'synthetic';
  if (r.provenance === 'manual' || r.recordingMethod === 3) return 'manual';
  // The phone's own sensor is accepted for steps only (server rule `phone_source_not_steps`).
  if (r.provenance === 'phone' && r.metric !== 'steps') return 'phone_source_not_steps';
  if (r.provenance !== 'wearable' && r.provenance !== 'unknown' && r.provenance !== 'phone') return 'aggregate';
  if (
    r.provenance === 'wearable' &&
    !(r.device?.type != null && WEARABLE_DEVICE_TYPES.has(r.device.type) && (r.recordingMethod === 1 || r.recordingMethod === 2))
  ) {
    return 'unsupported_wearable_claim';
  }
  if (r.value !== null && !Number.isFinite(r.value)) return 'invalid';

  let detail: Detail | null = null;
  const map = DETAIL_MAP[r.metric];
  if (map && r.detail) {
    const out: Record<string, unknown> = {};
    for (const [from, to] of Object.entries(map)) {
      const v = r.detail[from];
      if (v !== null && v !== undefined) out[to] = v;
    }
    detail = Object.keys(out).length ? (out as Detail) : null;
  }
  if (r.metric === 'skinTemperature' && detail?.representation !== 'delta') return 'invalid';

  return {
    metric: r.metric,
    value: r.value,
    unit: r.unit,
    start: r.start,
    end: r.end,
    zone_offset_seconds: r.zoneOffsetSeconds,
    source: 'health_connect',
    origin: r.origin,
    device: r.device ? { type: r.device.type, manufacturer: r.device.manufacturer, model: r.device.model } : null,
    recording_method: r.recordingMethod,
    provenance: r.provenance,
    external_id: null,
    detail,
  };
}

/** Splits readings into contract batches of at most 500, each with its own id. */
export function buildBatches(
  readings: readonly NormalizedReading[],
  newId: () => string,
): { batches: ContractBatch[]; skipped: Partial<Record<SkipReason, number>> } {
  const skipped: Partial<Record<SkipReason, number>> = {};
  const kept: ContractReading[] = [];
  const seen = new Set<string>();
  for (const r of readings) {
    const c = toContractReading(r);
    if (typeof c === 'string') {
      skipped[c] = (skipped[c] ?? 0) + 1;
      continue;
    }
    // The server refuses a batch with two readings of one stream at the same times.
    const key = JSON.stringify([c.metric, c.origin, c.device, c.provenance, c.detail?.measurement_location ?? null, c.start, c.end]);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(c);
  }
  const batches: ContractBatch[] = [];
  for (let i = 0; i < kept.length; i += MAX_READINGS_PER_BATCH) {
    batches.push({ schema_version: SCHEMA_VERSION, batch_id: newId(), readings: kept.slice(i, i + MAX_READINGS_PER_BATCH) });
  }
  return { batches, skipped };
}

export type UploadOutcome = {
  sent: number;
  stored: number;
  skipped: Partial<Record<SkipReason, number>>;
  problem: string | null;
};

export type UploadDeps = {
  baseUrl: string | null;
  /** The current session's access token, read at call time. Never stored. */
  getAccessToken: () => Promise<string | null>;
  newId: () => string;
  fetchImpl?: typeof fetch;
};

/**
 * Uploads readings in batches. Refuses while sync is disabled or consent is missing. Each batch
 * is sent once per call; a batch the server already stored answers 200 and is not stored twice.
 */
export async function uploadReadings(
  readings: readonly NormalizedReading[],
  consented: boolean,
  deps: UploadDeps,
): Promise<UploadOutcome> {
  if (!HEALTH_SYNC_ENABLED) return { sent: 0, stored: 0, skipped: {}, problem: HEALTH_SYNC_DISABLED_REASON };
  if (!consented) return { sent: 0, stored: 0, skipped: {}, problem: 'consent_missing' };
  if (!deps.baseUrl) return { sent: 0, stored: 0, skipped: {}, problem: 'api_not_configured' };

  const { batches, skipped } = buildBatches(readings, deps.newId);
  const doFetch = deps.fetchImpl ?? fetch;
  let sent = 0;
  let stored = 0;
  for (const batch of batches) {
    const token = await deps.getAccessToken();
    if (!token) return { sent, stored, skipped, problem: 'signed_out' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let status: number | null = null;
    try {
      const res = await doFetch(`${deps.baseUrl}${BATCH_PATH}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
        signal: controller.signal,
      });
      status = res.status;
    } catch {
      status = null;
    } finally {
      clearTimeout(timer);
    }
    sent += batch.readings.length;
    if (status === 201 || status === 200) {
      stored += batch.readings.length;
      continue;
    }
    return { sent, stored, skipped, problem: status === null ? 'network' : `http_${status}` };
  }
  return { sent, stored, skipped, problem: null };
}
