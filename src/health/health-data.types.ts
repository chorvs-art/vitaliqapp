/**
 * Normalized Health Connect readings, shared by the Android implementation, the iOS/web
 * fallback and the diagnostic screen. Nothing here imports the native library.
 *
 * Rules this shape enforces:
 * - A missing measurement is `null`, never 0, and is never interpolated.
 * - Each reading keeps the unit and representation it was recorded in. HRV stays RMSSD in
 *   milliseconds; skin temperature stays a delta from the device baseline, not a body
 *   temperature.
 * - Provenance is only `wearable` when the metadata says a wearable recorded it
 *   automatically. Anything that cannot be shown to be wearable stays `unknown`.
 */

/** The seven record types this build reads. Active minutes and sleep consistency are not here. */
export type HealthMetricKey =
  | 'restingHeartRate'
  | 'heartRate'
  | 'hrvRmssd'
  | 'respiratoryRate'
  | 'skinTemperature'
  | 'sleepSession'
  | 'steps';

export const HEALTH_METRICS: readonly HealthMetricKey[] = [
  'restingHeartRate',
  'heartRate',
  'hrvRmssd',
  'respiratoryRate',
  'skinTemperature',
  'sleepSession',
  'steps',
];

export type HealthMetricInfo = {
  label: string;
  /** The Health Connect record type name used by react-native-health-connect. */
  recordType: string;
  /** The manifest permission it needs. */
  permission: string;
  unit: string;
  /** Why VITALIQ wants it, shown before the permission request. */
  why: string;
};

export const HEALTH_METRIC_INFO: Record<HealthMetricKey, HealthMetricInfo> = {
  restingHeartRate: {
    label: 'Resting heart rate',
    recordType: 'RestingHeartRate',
    permission: 'android.permission.health.READ_RESTING_HEART_RATE',
    unit: 'bpm',
    why: 'Compared with your own usual to notice changes in how well you are recovering.',
  },
  heartRate: {
    label: 'Heart rate',
    recordType: 'HeartRate',
    permission: 'android.permission.health.READ_HEART_RATE',
    unit: 'bpm',
    why: 'Shows which of your devices record heart rate at all.',
  },
  hrvRmssd: {
    label: 'Heart rate variability',
    recordType: 'HeartRateVariabilityRmssd',
    permission: 'android.permission.health.READ_HEART_RATE_VARIABILITY',
    unit: 'ms',
    why: 'One of the readings that moves with recovery and stress.',
  },
  respiratoryRate: {
    label: 'Respiratory rate',
    recordType: 'RespiratoryRate',
    permission: 'android.permission.health.READ_RESPIRATORY_RATE',
    unit: 'breaths/min',
    why: 'An overnight reading that can shift when your body is under strain.',
  },
  skinTemperature: {
    label: 'Skin temperature',
    recordType: 'SkinTemperature',
    permission: 'android.permission.health.READ_SKIN_TEMPERATURE',
    unit: '°C change from usual',
    why: 'Overnight change from your usual skin temperature. Not a body temperature.',
  },
  sleepSession: {
    label: 'Sleep',
    recordType: 'SleepSession',
    permission: 'android.permission.health.READ_SLEEP',
    unit: 'min',
    why: 'Sleep length and, where your device records them, sleep stages.',
  },
  steps: {
    label: 'Steps',
    recordType: 'Steps',
    permission: 'android.permission.health.READ_STEPS',
    unit: 'steps',
    why: 'Daily movement, totalled per local day across your apps.',
  },
};

/**
 * - `phone`: counted by this phone's own step sensor through Health Connect's built-in step
 *   tracking, verified by exact DataOrigin (see normalize.ts `withPhoneSource`). Never wearable,
 *   and only eligible for the steps metric.
 */
export type Provenance = 'synthetic' | 'wearable' | 'manual' | 'unknown' | 'phone';

export type DeviceInfo = {
  /** Raw Health Connect Device.type, kept as a number because the library enum omits some values. */
  type: number | null;
  typeLabel: string;
  manufacturer: string | null;
  model: string | null;
};

export type NormalizedReading = {
  metric: HealthMetricKey;
  /** Null when the record carries no measurement. Never 0 as a stand-in. */
  value: number | null;
  unit: string;
  /** ISO times. Instantaneous readings have start === end. */
  start: string;
  end: string;
  /** UTC offset in seconds at the start of the reading, when the record carries one. */
  zoneOffsetSeconds: number | null;
  /** Package name of the app that wrote the record. */
  origin: string | null;
  device: DeviceInfo | null;
  /** Raw Health Connect recordingMethod, and a readable name for it. */
  recordingMethod: number | null;
  recordingMethodLabel: string;
  provenance: Provenance;
  /** Representation details that must not be lost, per metric. */
  detail?: Record<string, string | number | boolean | null>;
};

export type PermissionState = 'granted' | 'not-granted' | 'unsupported' | 'error';

export type PermissionReport = {
  states: Record<HealthMetricKey, PermissionState>;
  error: string | null;
  checkedAt: string;
};

export type MetricReadStatus = 'ok' | 'no-data' | 'not-granted' | 'unsupported' | 'error';

export type MetricReadResult = {
  status: MetricReadStatus;
  readings: NormalizedReading[];
  /** Number of Health Connect records read (a skin temperature record can hold many deltas). */
  recordCount: number;
  earliest: string | null;
  latest: string | null;
  unit: string;
  origins: string[];
  provenance: Provenance[];
  error: string | null;
  /** True when the page limit stopped reading before the end of the window. */
  truncated: boolean;
};

/** One local calendar day of steps, totalled by Health Connect across every app that wrote them. */
export type DailySteps = {
  /** Local midnight that starts the day, as an ISO instant. */
  dayStart: string;
  dayEnd: string;
  /** Null when no app wrote steps for that day. */
  count: number | null;
  origins: string[];
};

export type HealthReadReport = {
  window: { start: string; end: string };
  metrics: Record<HealthMetricKey, MetricReadResult>;
  /** Null when steps were not granted or the daily totals could not be read. */
  dailySteps: DailySteps[] | null;
  dailyStepsError: string | null;
  readAt: string;
};

export const WINDOW_DAYS = 30;
