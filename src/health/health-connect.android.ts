/**
 * Android implementation. This is the only file that imports react-native-health-connect,
 * and Metro only resolves it for Android bundles, so the native package never reaches the
 * iOS or web builds.
 */
import { Platform } from 'react-native';
import type { Permission, ReadRecordsOptions, RecordResult, RecordType } from 'react-native-health-connect';

import { errorMessage, type HealthConnectAvailability, type HealthConnectStatus } from './health-connect.types';
import {
  HEALTH_METRICS,
  WINDOW_DAYS,
  type DailySteps,
  type HealthMetricKey,
  type HealthReadReport,
  type MetricReadResult,
  type NormalizedReading,
  type PermissionReport,
  type PermissionState,
} from './health-data.types';
import {
  emptyResult,
  localDays,
  normalizeHeartRate,
  normalizeHrv,
  normalizeRespiratoryRate,
  normalizeRestingHeartRate,
  normalizeSkinTemperature,
  normalizeSleep,
  normalizeSteps,
  phoneSourceOrigins,
  summarize,
  withPhoneSource,
} from './normalize';
import { getCurrentDeviceDataOrigin } from '../../modules/vitaliq-device-source';

/**
 * The library looks up its native module when it is first evaluated, and throws there if the
 * module is missing (Expo Go, or a build that did not link it). Loading it lazily keeps that
 * throw inside the try below instead of crashing the app when this file is imported.
 */
const loadLibrary = () => import('react-native-health-connect');
type Library = Awaited<ReturnType<typeof loadLibrary>>;
/** Not exported by the library's index, so it is taken from the exported read options. */
type TimeRangeFilter = ReadRecordsOptions['timeRangeFilter'];

function availabilityFor(lib: Library, sdkStatus: number): HealthConnectAvailability {
  switch (sdkStatus) {
    case lib.SdkAvailabilityStatus.SDK_AVAILABLE:
      return 'available';
    case lib.SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED:
      return 'update-required';
    case lib.SdkAvailabilityStatus.SDK_UNAVAILABLE:
      return 'unavailable';
    default:
      return 'unknown';
  }
}

function labelFor(lib: Library, sdkStatus: number): string {
  const match = Object.entries(lib.SdkAvailabilityStatus).find(([, v]) => v === sdkStatus);
  return match ? match[0] : `Unrecognised (${sdkStatus})`;
}

export const isHealthConnectSupported = true;

/** Every library call after initialize() fails with ClientNotInitialized until this is true. */
let clientReady = false;

/**
 * Asks the provider whether it is available, then starts the native client only if it is.
 * Never throws: every failure comes back as `error` on the status.
 */
export async function getHealthConnectStatus(): Promise<HealthConnectStatus> {
  const base = { platform: Platform.OS, checkedAt: '' };
  const done = (s: Omit<HealthConnectStatus, 'platform' | 'checkedAt'>): HealthConnectStatus => ({
    ...base,
    ...s,
    checkedAt: new Date().toISOString(),
  });

  let lib: Library;
  let sdkStatus: number;
  try {
    lib = await loadLibrary();
    sdkStatus = await lib.getSdkStatus();
  } catch (e) {
    // Thrown when the native module is not linked (for example in Expo Go) or the call fails,
    // either while loading the library or from getSdkStatus itself.
    return done({
      availability: 'unknown',
      sdkStatus: null,
      sdkStatusLabel: 'Not returned',
      initialized: false,
      error: `Loading the library or getSdkStatus failed: ${errorMessage(e)}`,
    });
  }

  const availability = availabilityFor(lib, sdkStatus);
  const sdkStatusLabel = labelFor(lib, sdkStatus);

  if (availability !== 'available') {
    return done({ availability, sdkStatus, sdkStatusLabel, initialized: false, error: null });
  }

  try {
    const initialized = await lib.initialize();
    clientReady = initialized;
    return done({
      availability,
      sdkStatus,
      sdkStatusLabel,
      initialized,
      error: initialized ? null : 'initialize() returned false',
    });
  } catch (e) {
    return done({
      availability,
      sdkStatus,
      sdkStatusLabel,
      initialized: false,
      error: `initialize failed: ${errorMessage(e)}`,
    });
  }
}

/* ---------------------------------------------------------------------------
 * Permissions and record reading
 *
 * Read access only, for the seven record types in HEALTH_METRICS. No write, background or
 * history permission is requested. Records stay in memory on the device: nothing here
 * stores, uploads or logs them.
 * ------------------------------------------------------------------------- */

/** Loads the library and makes sure the native client is initialised. Throws with a readable reason. */
async function ready(): Promise<Library> {
  const lib = await loadLibrary();
  if (clientReady) return lib;
  const sdkStatus = await lib.getSdkStatus();
  if (sdkStatus !== lib.SdkAvailabilityStatus.SDK_AVAILABLE) {
    throw new Error(`Health Connect is not available (${labelFor(lib, sdkStatus)})`);
  }
  clientReady = await lib.initialize();
  if (!clientReady) throw new Error('initialize() returned false');
  return lib;
}

/** Record type name for each metric, typed against the library's RecordType union. */
const RECORD_TYPE: Record<HealthMetricKey, RecordType> = {
  restingHeartRate: 'RestingHeartRate',
  heartRate: 'HeartRate',
  hrvRmssd: 'HeartRateVariabilityRmssd',
  respiratoryRate: 'RespiratoryRate',
  skinTemperature: 'SkinTemperature',
  sleepSession: 'SleepSession',
  steps: 'Steps',
};

const READ_PERMISSIONS: Permission[] = HEALTH_METRICS.map((m) => ({ accessType: 'read', recordType: RECORD_TYPE[m] }));

/**
 * Skin temperature is a Health Connect system-module feature, which Android 13 and lower do not
 * have even with the Health Connect app installed. Ungranted there, it is reported as unsupported.
 */
const skinTemperatureUnsupported = () => typeof Platform.Version === 'number' && Platform.Version < 34;

function statesFrom(granted: { accessType: string; recordType: string }[]): Record<HealthMetricKey, PermissionState> {
  const readGranted = new Set(granted.filter((p) => p.accessType === 'read').map((p) => p.recordType));
  const states = {} as Record<HealthMetricKey, PermissionState>;
  for (const m of HEALTH_METRICS) {
    if (readGranted.has(RECORD_TYPE[m])) states[m] = 'granted';
    else if (m === 'skinTemperature' && skinTemperatureUnsupported()) states[m] = 'unsupported';
    else states[m] = 'not-granted';
  }
  return states;
}

function allStates(state: PermissionState): Record<HealthMetricKey, PermissionState> {
  return Object.fromEntries(HEALTH_METRICS.map((m) => [m, state])) as Record<HealthMetricKey, PermissionState>;
}

/** Reads what is granted right now. Called on screen open and every return to the foreground. */
export async function getPermissionReport(): Promise<PermissionReport> {
  const checkedAt = () => new Date().toISOString();
  try {
    const lib = await ready();
    const granted = await lib.getGrantedPermissions();
    return { states: statesFrom(granted), error: null, checkedAt: checkedAt() };
  } catch (e) {
    return {
      states: allStates('error'),
      error: `Could not read granted permissions: ${errorMessage(e)}`,
      checkedAt: checkedAt(),
    };
  }
}

/**
 * Opens the Health Connect permission screen for the seven read permissions. The user can grant
 * any subset. The result is re-read from getGrantedPermissions rather than trusted from the
 * request's return value.
 */
export async function requestHealthPermissions(): Promise<PermissionReport> {
  try {
    const lib = await ready();
    await lib.requestPermission(READ_PERMISSIONS);
  } catch (e) {
    const report = await getPermissionReport();
    return { ...report, error: `Permission request failed: ${errorMessage(e)}` };
  }
  return getPermissionReport();
}

const MAX_PAGES = 10;

async function readAll<T extends RecordType>(
  lib: Library,
  type: T,
  timeRangeFilter: TimeRangeFilter,
): Promise<{ records: RecordResult<T>[]; truncated: boolean }> {
  const records: RecordResult<T>[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const res = await lib.readRecords(type, { timeRangeFilter, pageToken, pageSize: 1000 });
    records.push(...res.records);
    // Some Health Connect versions return an empty string instead of no token on the last page.
    pageToken = res.pageToken ? res.pageToken : undefined;
    pages += 1;
  } while (pageToken && pages < MAX_PAGES);
  return { records, truncated: !!pageToken };
}

/** Sorts a failed read into the matrix states, so a revoked permission reads as not granted. */
function failureStatus(message: string): MetricReadResult['status'] {
  if (/SecurityException|permission/i.test(message)) return 'not-granted';
  if (/feature|not supported|unsupported|not available/i.test(message)) return 'unsupported';
  return 'error';
}

async function readMetric(
  lib: Library,
  metric: HealthMetricKey,
  filter: TimeRangeFilter,
  phoneOrigins: ReadonlySet<string>,
): Promise<MetricReadResult> {
  const tag = (rs: NormalizedReading[]) => rs.map((r) => withPhoneSource(r, phoneOrigins));
  switch (metric) {
    case 'restingHeartRate': {
      const { records, truncated } = await readAll(lib, 'RestingHeartRate', filter);
      return summarize(metric, tag(records.map(normalizeRestingHeartRate)), records.length, truncated);
    }
    case 'heartRate': {
      const { records, truncated } = await readAll(lib, 'HeartRate', filter);
      return summarize(metric, tag(records.map(normalizeHeartRate)), records.length, truncated);
    }
    case 'hrvRmssd': {
      const { records, truncated } = await readAll(lib, 'HeartRateVariabilityRmssd', filter);
      return summarize(metric, tag(records.map(normalizeHrv)), records.length, truncated);
    }
    case 'respiratoryRate': {
      const { records, truncated } = await readAll(lib, 'RespiratoryRate', filter);
      return summarize(metric, tag(records.map(normalizeRespiratoryRate)), records.length, truncated);
    }
    case 'skinTemperature': {
      const { records, truncated } = await readAll(lib, 'SkinTemperature', filter);
      return summarize(metric, tag(records.flatMap(normalizeSkinTemperature)), records.length, truncated);
    }
    case 'sleepSession': {
      const { records, truncated } = await readAll(lib, 'SleepSession', filter);
      return summarize(metric, tag(records.map(normalizeSleep)), records.length, truncated);
    }
    case 'steps': {
      const { records, truncated } = await readAll(lib, 'Steps', filter);
      return summarize(metric, tag(records.map(normalizeSteps)), records.length, truncated);
    }
  }
}

/**
 * Daily step totals per local calendar day. Each day is its own aggregate request bounded by
 * local midnights, so Health Connect de-duplicates across apps and no UTC bucket is folded into
 * the wrong day. A day no app wrote steps for comes back as null, because the native aggregate
 * reports a missing total as 0.
 */
async function readDailySteps(lib: Library, start: Date, end: Date): Promise<DailySteps[]> {
  const out: DailySteps[] = [];
  for (const day of localDays(start, end)) {
    const res = await lib.aggregateRecord({
      recordType: 'Steps',
      timeRangeFilter: { operator: 'between', startTime: day.start.toISOString(), endTime: day.end.toISOString() },
    });
    const origins = Array.isArray(res.dataOrigins) ? res.dataOrigins : [];
    out.push({
      dayStart: day.start.toISOString(),
      dayEnd: day.end.toISOString(),
      count: origins.length > 0 && Number.isFinite(res.COUNT_TOTAL) ? res.COUNT_TOTAL : null,
      origins,
    });
  }
  return out;
}

/**
 * Reads the last WINDOW_DAYS days for every metric whose permission is granted. Metrics are read
 * one at a time and each failure stays in its own row, so a denied or failing type never stops
 * the others.
 */
export async function readHealthData(states: Record<HealthMetricKey, PermissionState>): Promise<HealthReadReport> {
  const end = new Date();
  const start = new Date(end.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const filter: TimeRangeFilter = { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() };

  const metrics = {} as Record<HealthMetricKey, MetricReadResult>;
  let dailySteps: DailySteps[] | null = null;
  let dailyStepsError: string | null = null;

  let lib: Library | null = null;
  let loadError: string | null = null;
  try {
    lib = await ready();
  } catch (e) {
    loadError = errorMessage(e);
  }

  // Asked once per read, after permissions exist (the call needs a Health Connect read permission).
  // Null on older Android, an older binary or any failure, and then only the legacy origin counts.
  const phoneOrigins = phoneSourceOrigins(lib ? await getCurrentDeviceDataOrigin() : null);

  for (const m of HEALTH_METRICS) {
    if (states[m] === 'unsupported') {
      metrics[m] = emptyResult(m, 'unsupported');
    } else if (states[m] !== 'granted') {
      metrics[m] = emptyResult(m, 'not-granted');
    } else if (!lib) {
      metrics[m] = emptyResult(m, 'error', loadError);
    } else {
      try {
        metrics[m] = await readMetric(lib, m, filter, phoneOrigins);
      } catch (e) {
        const message = errorMessage(e);
        metrics[m] = emptyResult(m, failureStatus(message), message);
      }
    }
  }

  if (lib && states.steps === 'granted') {
    try {
      dailySteps = await readDailySteps(lib, start, end);
    } catch (e) {
      dailyStepsError = errorMessage(e);
    }
  }

  return {
    window: { start: start.toISOString(), end: end.toISOString() },
    metrics,
    dailySteps,
    dailyStepsError,
    readAt: new Date().toISOString(),
  };
}
