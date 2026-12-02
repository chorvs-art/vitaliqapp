/**
 * The vitaliq-link/1 wire shapes, and the parsers that refuse anything else.
 *
 * Everything here crosses a network boundary, so nothing is trusted. Each payload is walked
 * field by field and rebuilt into the app's own types; an unexpected shape produces `null`
 * rather than a half-filled object. A reading that fails its check is dropped, not repaired,
 * for the same reason the Health Connect normalizer drops rather than repairs: a guessed
 * measurement is worse than a missing one.
 */
import {
  HEALTH_METRICS,
  type DeviceInfo,
  type HealthMetricKey,
  type NormalizedReading,
  type Provenance,
} from '@/health/health-data.types';

export type WatchHello = {
  protocol: string;
  name: string;
  model: string;
  manufacturer: string;
  firmware: string;
  revision: number;
};

export type PairedPhoneSummary = {
  label: string;
  pairedAt: string;
  lastPollAt: string | null;
  polls: number;
  holdsRevision: number;
};

export type WatchStatus = {
  name: string;
  model: string;
  manufacturer: string;
  firmware: string;
  battery: number;
  charging: boolean;
  worn: boolean;
  revision: number;
  changedAt: string;
  syncing: boolean;
  pairedPhones: PairedPhoneSummary[];
};

export type WatchDailySteps = {
  dayStart: string;
  dayEnd: string;
  count: number | null;
  origins: string[];
};

export type WatchSync = {
  revision: number;
  changed: boolean;
  device: WatchStatus;
  readings: NormalizedReading[];
  dailySteps: WatchDailySteps[];
  zoneOffsetSeconds: number | null;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const bool = (v: unknown, fallback = false): boolean => (typeof v === 'boolean' ? v : fallback);

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const int = (v: unknown, fallback: number): number => {
  const n = num(v);
  return n === null ? fallback : Math.trunc(n);
};

/** An ISO instant, or null. Anything Date.parse cannot read is not an instant. */
const instant = (v: unknown): string | null =>
  typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null;

const METRIC_SET = new Set<string>(HEALTH_METRICS);

const PROVENANCES: readonly Provenance[] = ['synthetic', 'wearable', 'manual', 'unknown', 'phone'];

export function parseHello(body: unknown): WatchHello | null {
  if (!isRecord(body)) return null;
  const protocol = str(body.protocol);
  // Refuse a device speaking a protocol this build does not know, rather than guessing at it.
  if (!protocol.startsWith('vitaliq-link/1')) return null;
  return {
    protocol,
    name: str(body.name, 'Watch'),
    model: str(body.model),
    manufacturer: str(body.manufacturer),
    firmware: str(body.firmware),
    revision: int(body.revision, 0),
  };
}

export function parseStatus(body: unknown): WatchStatus | null {
  if (!isRecord(body)) return null;
  const phones = Array.isArray(body.pairedPhones) ? body.pairedPhones : [];
  return {
    name: str(body.name, 'Watch'),
    model: str(body.model),
    manufacturer: str(body.manufacturer),
    firmware: str(body.firmware),
    battery: Math.min(100, Math.max(0, int(body.battery, 0))),
    charging: bool(body.charging),
    worn: bool(body.worn, true),
    revision: int(body.revision, 0),
    changedAt: instant(body.changedAt) ?? new Date().toISOString(),
    syncing: bool(body.syncing),
    pairedPhones: phones.flatMap((raw) => {
      if (!isRecord(raw)) return [];
      return [
        {
          label: str(raw.label, 'Phone').slice(0, 60),
          pairedAt: instant(raw.pairedAt) ?? '',
          lastPollAt: instant(raw.lastPollAt),
          polls: int(raw.polls, 0),
          holdsRevision: int(raw.holdsRevision, 0),
        },
      ];
    }),
  };
}

function parseDevice(raw: unknown): DeviceInfo | null {
  if (!isRecord(raw)) return null;
  return {
    type: num(raw.type) === null ? null : Math.trunc(num(raw.type) as number),
    typeLabel: str(raw.typeLabel, 'Unknown'),
    manufacturer: typeof raw.manufacturer === 'string' ? raw.manufacturer : null,
    model: typeof raw.model === 'string' ? raw.model : null,
  };
}

/** Only the primitive detail values the app's own reading type allows through. */
function parseDetail(raw: unknown): NormalizedReading['detail'] {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * One reading, or null when it is not one. A reading with no metric the app reads, or with no
 * readable timestamps, is not repairable into something the engine can use.
 */
export function parseReading(raw: unknown): NormalizedReading | null {
  if (!isRecord(raw)) return null;
  const metric = str(raw.metric);
  if (!METRIC_SET.has(metric)) return null;

  const start = instant(raw.start);
  const end = instant(raw.end);
  if (start === null || end === null) return null;

  const provenanceRaw = str(raw.provenance, 'unknown');
  const provenance = (PROVENANCES as readonly string[]).includes(provenanceRaw)
    ? (provenanceRaw as Provenance)
    : 'unknown';

  return {
    metric: metric as HealthMetricKey,
    value: num(raw.value),
    unit: str(raw.unit),
    start,
    end,
    zoneOffsetSeconds: num(raw.zoneOffsetSeconds),
    origin: typeof raw.origin === 'string' ? raw.origin : null,
    device: parseDevice(raw.device),
    recordingMethod: num(raw.recordingMethod) === null ? null : Math.trunc(num(raw.recordingMethod) as number),
    recordingMethodLabel: str(raw.recordingMethodLabel, 'Unknown'),
    provenance,
    detail: parseDetail(raw.detail),
  };
}

function parseDailySteps(raw: unknown): WatchDailySteps | null {
  if (!isRecord(raw)) return null;
  const dayStart = instant(raw.dayStart);
  const dayEnd = instant(raw.dayEnd);
  if (dayStart === null || dayEnd === null) return null;
  const count = num(raw.count);
  return {
    dayStart,
    dayEnd,
    count: count === null ? null : Math.max(0, Math.trunc(count)),
    origins: Array.isArray(raw.origins) ? raw.origins.filter((o): o is string => typeof o === 'string') : [],
  };
}

export function parseSync(body: unknown): WatchSync | null {
  if (!isRecord(body)) return null;
  const device = parseStatus(body.device);
  if (device === null) return null;

  const readingsRaw = Array.isArray(body.readings) ? body.readings : [];
  const stepsRaw = Array.isArray(body.dailySteps) ? body.dailySteps : [];

  return {
    revision: int(body.revision, device.revision),
    changed: bool(body.changed, readingsRaw.length > 0),
    device,
    readings: readingsRaw.flatMap((r) => {
      const parsed = parseReading(r);
      return parsed ? [parsed] : [];
    }),
    dailySteps: stepsRaw.flatMap((s) => {
      const parsed = parseDailySteps(s);
      return parsed ? [parsed] : [];
    }),
    zoneOffsetSeconds: num(body.zoneOffsetSeconds),
  };
}
