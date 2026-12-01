/**
 * Turns react-native-health-connect records into NormalizedReading. Pure functions only.
 * The library is imported for its types alone, which TypeScript erases, so this file adds
 * no native code to any bundle.
 */
import type { Metadata, RecordResult } from 'react-native-health-connect';

import type {
  DeviceInfo,
  HealthMetricKey,
  MetricReadResult,
  NormalizedReading,
  Provenance,
} from './health-data.types';
import { HEALTH_METRIC_INFO } from './health-data.types';

/** Not exported by the library's index, so it is taken from an exported record type. */
type ZoneOffset = NonNullable<RecordResult<'RestingHeartRate'>['zoneOffset']>;

/**
 * Health Connect Device.type values. The library's DeviceType enum leaves out TYPE_WATCH (1),
 * so the numbers are listed here from the Android reference.
 */
const DEVICE_TYPE_LABEL: Record<number, string> = {
  0: 'Unknown',
  1: 'Watch',
  2: 'Phone',
  3: 'Scale',
  4: 'Ring',
  5: 'Head-mounted',
  6: 'Fitness band',
  7: 'Chest strap',
  8: 'Smart display',
};

/** Device types that count as a wearable sensor. */
const WEARABLE_DEVICE_TYPES = new Set([1, 4, 6, 7]);

/** Health Connect Metadata.recordingMethod values. */
const RECORDING_METHOD_LABEL: Record<number, string> = {
  0: 'Unknown',
  1: 'Actively recorded',
  2: 'Automatically recorded',
  3: 'Manual entry',
};

/**
 * Apps whose records are test data. Checked before the recording method, so a Toolbox record
 * entered "manually" is still synthetic, while a genuine manual entry from another app stays
 * manual. The recording method itself is kept on the reading either way.
 *
 * - `androidx.health.connect.client.devtool`: the Health Connect Toolbox, confirmed as the
 *   dataOrigin of its records on a physical Android phone.
 * - Any origin containing "toolbox" is also treated as synthetic, as a fallback.
 */
export const SYNTHETIC_ORIGINS: readonly string[] = ['androidx.health.connect.client.devtool'];

export function isSyntheticOrigin(origin: string | null): boolean {
  if (!origin) return false;
  return SYNTHETIC_ORIGINS.includes(origin) || /toolbox/i.test(origin);
}

function deviceInfo(metadata: Metadata | undefined): DeviceInfo | null {
  const d = metadata?.device;
  if (!d) return null;
  const type = typeof d.type === 'number' ? d.type : null;
  return {
    type,
    typeLabel: type === null ? 'Unknown' : (DEVICE_TYPE_LABEL[type] ?? `Type ${type}`),
    manufacturer: d.manufacturer ?? null,
    model: d.model ?? null,
  };
}

/**
 * Synthetic first, because Toolbox records can carry any device or method. Then manual entry.
 * Wearable only when a wearable device type recorded it actively or automatically. Everything
 * else, including phone-recorded and unlabelled data, stays unknown.
 */
export function provenanceFor(metadata: Metadata | undefined): Provenance {
  const origin = metadata?.dataOrigin ?? null;
  if (isSyntheticOrigin(origin)) return 'synthetic';
  const method = metadata?.recordingMethod;
  if (method === 3) return 'manual';
  const type = metadata?.device?.type;
  if ((method === 1 || method === 2) && typeof type === 'number' && WEARABLE_DEVICE_TYPES.has(type)) {
    return 'wearable';
  }
  return 'unknown';
}

/**
 * DataOrigin of steps Health Connect recorded itself from the phone's own step sensor, before the
 * June 2026 update (developer.android.com, Health Connect "Track steps"). `android` is the platform
 * package; no installed app can hold that name, so it cannot be claimed by another writer.
 */
export const LEGACY_PHONE_STEPS_ORIGIN = 'android';

/** The only metric a phone-origin reading may contribute to (System Map: pedometer, steps only). */
export const PHONE_SOURCE_METRICS: readonly HealthMetricKey[] = ['steps'];

/**
 * Origins that verifiably mean "this phone's own step sensor": the legacy `android` origin, plus
 * the synthetic package name the system reports for this device (getCurrentDeviceDataSource).
 * The SPN is device-specific and must not be hard-coded or guessed from its shape, so an
 * SPN-looking origin that the system did not report stays unverified.
 */
export function phoneSourceOrigins(currentDeviceOrigin: string | null): ReadonlySet<string> {
  return new Set(currentDeviceOrigin ? [LEGACY_PHONE_STEPS_ORIGIN, currentDeviceOrigin] : [LEGACY_PHONE_STEPS_ORIGIN]);
}

/**
 * Re-labels a reading as `phone` when its origin exactly equals a verified phone origin. Only an
 * `unknown` reading is eligible: synthetic, manual and wearable classifications are never changed,
 * so a manual entry or Toolbox record can never become phone data. The label applies whatever the
 * metric is (so the source stays truthful); eligibility for analysis is limited to
 * PHONE_SOURCE_METRICS elsewhere.
 */
export function withPhoneSource(r: NormalizedReading, phoneOrigins: ReadonlySet<string>): NormalizedReading {
  if (r.provenance !== 'unknown' || !r.origin || !phoneOrigins.has(r.origin)) return r;
  return { ...r, provenance: 'phone' };
}

function offsetSeconds(z: ZoneOffset | undefined | null): number | null {
  return z && typeof z.totalSeconds === 'number' ? z.totalSeconds : null;
}

function base(metric: HealthMetricKey, metadata: Metadata | undefined) {
  const recordingMethod = typeof metadata?.recordingMethod === 'number' ? metadata.recordingMethod : null;
  return {
    metric,
    unit: HEALTH_METRIC_INFO[metric].unit,
    origin: metadata?.dataOrigin ?? null,
    device: deviceInfo(metadata),
    recordingMethod,
    recordingMethodLabel:
      recordingMethod === null ? 'Not given' : (RECORDING_METHOD_LABEL[recordingMethod] ?? `Method ${recordingMethod}`),
    provenance: provenanceFor(metadata),
  };
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function normalizeRestingHeartRate(r: RecordResult<'RestingHeartRate'>): NormalizedReading {
  return {
    ...base('restingHeartRate', r.metadata),
    value: finite(r.beatsPerMinute),
    start: r.time,
    end: r.time,
    zoneOffsetSeconds: offsetSeconds(r.zoneOffset),
  };
}

/** One reading per record. The record is a series, so its value is left null and the samples are counted. */
export function normalizeHeartRate(r: RecordResult<'HeartRate'>): NormalizedReading {
  const samples = Array.isArray(r.samples) ? r.samples : [];
  const last = samples.length ? finite(samples[samples.length - 1].beatsPerMinute) : null;
  return {
    ...base('heartRate', r.metadata),
    value: null,
    start: r.startTime,
    end: r.endTime,
    zoneOffsetSeconds: null,
    detail: { samples: samples.length, lastSampleBpm: last },
  };
}

export function normalizeHrv(r: RecordResult<'HeartRateVariabilityRmssd'>): NormalizedReading {
  return {
    ...base('hrvRmssd', r.metadata),
    value: finite(r.heartRateVariabilityMillis),
    start: r.time,
    end: r.time,
    zoneOffsetSeconds: offsetSeconds(r.zoneOffset),
    detail: { method: 'RMSSD' },
  };
}

export function normalizeRespiratoryRate(r: RecordResult<'RespiratoryRate'>): NormalizedReading {
  return {
    ...base('respiratoryRate', r.metadata),
    value: finite(r.rate),
    start: r.time,
    end: r.time,
    zoneOffsetSeconds: offsetSeconds(r.zoneOffset),
  };
}

const SKIN_LOCATION: Record<number, string> = { 0: 'Unknown', 1: 'Finger', 2: 'Toe', 3: 'Wrist' };

/**
 * One reading per delta sample. Each value is a change in °C from the device baseline, never
 * an absolute temperature. The baseline, when the record has one, is kept in detail.
 */
export function normalizeSkinTemperature(r: RecordResult<'SkinTemperature'>): NormalizedReading[] {
  const shared = base('skinTemperature', r.metadata);
  const baseline = finite(r.baseline?.inCelsius);
  const location = typeof r.measurementLocation === 'number' ? (SKIN_LOCATION[r.measurementLocation] ?? null) : null;
  const deltas = Array.isArray(r.deltas) ? r.deltas : [];
  const detail = { representation: 'delta', baselineCelsius: baseline, location };
  if (!deltas.length) {
    // A record with no deltas holds no measurement. Keep it visible as a null, not a 0.
    return [
      {
        ...shared,
        value: null,
        start: r.startTime,
        end: r.endTime,
        zoneOffsetSeconds: offsetSeconds(r.startZoneOffset),
        detail,
      },
    ];
  }
  return deltas.map((d) => ({
    ...shared,
    value: finite(d.delta?.inCelsius),
    start: d.time,
    end: d.time,
    zoneOffsetSeconds: offsetSeconds(r.startZoneOffset),
    detail,
  }));
}

/** SleepStageType values that count as asleep. AWAKE, OUT_OF_BED and UNKNOWN do not. */
const ASLEEP_STAGES = new Set([2, 4, 5, 6]);

const minutesBetween = (a: string, b: string): number | null => {
  const ms = Date.parse(b) - Date.parse(a);
  return Number.isFinite(ms) && ms >= 0 ? ms / 60000 : null;
};

/**
 * Value is the session length in minutes, start to end. When the provider supplies stages,
 * asleep time is summed from them; without stages it is null rather than guessed.
 */
export function normalizeSleep(r: RecordResult<'SleepSession'>): NormalizedReading {
  const stages = Array.isArray(r.stages) ? r.stages : [];
  let asleep: number | null = null;
  if (stages.length) {
    asleep = 0;
    for (const s of stages) {
      if (!ASLEEP_STAGES.has(s.stage)) continue;
      const m = minutesBetween(s.startTime, s.endTime);
      if (m !== null) asleep += m;
    }
  }
  const raw = r as RecordResult<'SleepSession'> & { startZoneOffset?: ZoneOffset };
  return {
    ...base('sleepSession', r.metadata),
    value: minutesBetween(r.startTime, r.endTime),
    start: r.startTime,
    end: r.endTime,
    zoneOffsetSeconds: offsetSeconds(raw.startZoneOffset),
    detail: { stagesPresent: stages.length > 0, stageCount: stages.length, asleepMinutes: asleep },
  };
}

/** Individual step records, used for source diagnostics. Daily totals come from aggregation instead. */
export function normalizeSteps(r: RecordResult<'Steps'>): NormalizedReading {
  const raw = r as RecordResult<'Steps'> & { startZoneOffset?: ZoneOffset };
  return {
    ...base('steps', r.metadata),
    value: finite(r.count),
    start: r.startTime,
    end: r.endTime,
    zoneOffsetSeconds: offsetSeconds(raw.startZoneOffset),
  };
}

/** Summarises a metric's readings for the results matrix. */
export function summarize(
  metric: HealthMetricKey,
  readings: NormalizedReading[],
  recordCount: number,
  truncated: boolean,
): MetricReadResult {
  const times = readings.map((r) => r.start).filter((t) => Number.isFinite(Date.parse(t)));
  times.sort((a, b) => Date.parse(a) - Date.parse(b));
  const origins = [...new Set(readings.map((r) => r.origin).filter((o): o is string => !!o))];
  const provenance = [...new Set(readings.map((r) => r.provenance))];
  return {
    status: recordCount > 0 ? 'ok' : 'no-data',
    readings,
    recordCount,
    earliest: times[0] ?? null,
    latest: times[times.length - 1] ?? null,
    unit: HEALTH_METRIC_INFO[metric].unit,
    origins,
    provenance,
    error: null,
    truncated,
  };
}

export function emptyResult(metric: HealthMetricKey, status: MetricReadResult['status'], error: string | null = null): MetricReadResult {
  return {
    status,
    readings: [],
    recordCount: 0,
    earliest: null,
    latest: null,
    unit: HEALTH_METRIC_INFO[metric].unit,
    origins: [],
    provenance: [],
    error,
    truncated: false,
  };
}

/** Local calendar days covering the window, oldest first, split at local midnight. */
export function localDays(windowStart: Date, windowEnd: Date): { start: Date; end: Date }[] {
  const days: { start: Date; end: Date }[] = [];
  const cursor = new Date(windowStart.getFullYear(), windowStart.getMonth(), windowStart.getDate());
  while (cursor < windowEnd) {
    const next = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
    const start = cursor < windowStart ? windowStart : new Date(cursor);
    const end = next > windowEnd ? windowEnd : next;
    days.push({ start, end });
    cursor.setTime(next.getTime());
  }
  return days;
}
