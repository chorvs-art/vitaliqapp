/**
 * Output types of the on-device intelligence engine. Inputs are the existing
 * NormalizedReading and DailySteps types from Task 02; nothing here redefines them.
 */
import type { DeviceInfo, HealthMetricKey, Provenance } from '../health-data.types';

/** A local calendar date, YYYY-MM-DD. */
export type DateKey = string;

/**
 * What a daily value measures. A metric can have more than one basis (sleep), and bases are
 * never mixed in one stream or baseline.
 */
export type MeasurementBasis =
  | 'resting_bpm'
  | 'hr_series'
  | 'rmssd_ms'
  | 'breaths_per_min'
  | 'skin_temp_delta_c'
  | 'sleep_session_min'
  | 'sleep_asleep_min'
  | 'daily_steps';

/** How the local date of an observation was found. */
export type DateBasis = 'record-offset' | 'device-timezone' | 'aggregate-local-day';

export type DailyAggregation = 'median' | 'sum-of-sessions' | 'health-connect-aggregate' | 'descriptive';

export type DailyObservation = {
  date: DateKey;
  /** Null when the day has readings but none support a value (for example sleep without stages). */
  value: number | null;
  readingCount: number;
  aggregation: DailyAggregation;
  /** Every date basis used by the readings of this day. */
  dateBasis: DateBasis[];
  /** Descriptive extras that are never scored, such as heart rate sample counts. */
  detail?: Record<string, number | string | null>;
};

/** Provenance of a stream. Steps come from a Health Connect aggregate across apps. */
export type StreamProvenance = Provenance | 'aggregate';

/** One source of one measurement basis. Streams are never merged into a shared baseline. */
export type ObservationStream = {
  id: string;
  metric: HealthMetricKey;
  basis: MeasurementBasis;
  label: string;
  unit: string;
  provenance: StreamProvenance;
  origins: string[];
  device: DeviceInfo | null;
  /** Skin temperature measurement location, when given. */
  location: string | null;
  baselineEligible: boolean;
  /** Why the stream is descriptive only. Null when it is eligible. */
  ineligibleReason: string | null;
  /** Sorted oldest first; only days that have readings. A day with no entry is missing. */
  days: DailyObservation[];
};

export type ExclusionReason =
  | 'synthetic'
  | 'manual_entry'
  | 'provenance_not_allowed'
  | 'missing_value'
  | 'implausible_value'
  | 'invalid_timestamp'
  | 'synthetic_in_daily_aggregate';

export type Exclusion = {
  metric: HealthMetricKey;
  reason: ExclusionReason;
  count: number;
  origins: string[];
};

export type BaselineStatus = 'baseline_ready' | 'insufficient_data' | 'unscorable_baseline' | 'not_baseline_eligible';

export type Baseline = {
  streamId: string;
  metric: HealthMetricKey;
  basis: MeasurementBasis;
  unit: string;
  status: BaselineStatus;
  /** Null unless at least the minimum number of valid days exists. */
  median: number | null;
  mad: number | null;
  validDays: number;
  requiredDays: number;
  /** The baseline window, inclusive. It ends the day before the evaluation window starts. */
  window: { start: DateKey; end: DateKey };
  /** First and last dates with a valid observation inside the window. */
  observedRange: { first: DateKey; last: DateKey } | null;
  reason: string | null;
};

export type Direction = 'above' | 'below';

export type DayEvaluation = {
  date: DateKey;
  /** missing: no valid observation that day. not_scored: the baseline cannot score it. */
  status: 'deviation' | 'within_baseline' | 'missing' | 'not_scored';
  observed: number | null;
  difference: number | null;
  direction: Direction | null;
  modifiedZ: number | null;
};

export type Deviation = {
  streamId: string;
  metric: HealthMetricKey;
  basis: MeasurementBasis;
  label: string;
  unit: string;
  date: DateKey;
  observed: number;
  baselineMedian: number;
  mad: number;
  difference: number;
  direction: Direction;
  modifiedZ: number;
  provenance: StreamProvenance;
  origins: string[];
  device: DeviceInfo | null;
  explanation: string;
};

export type PersistenceClass =
  | 'repeated'
  | 'single_day'
  | 'mixed_directions'
  | 'no_deviation'
  | 'insufficient_observations'
  | 'not_scored';

export type Persistence = {
  streamId: string;
  metric: HealthMetricKey;
  classification: PersistenceClass;
  direction: Direction | null;
  /** Dates of the deviations that support the classification. */
  dates: DateKey[];
  observedDays: number;
  missingDays: number;
  evaluationDays: number;
  explanation: string;
};

export type CoOccurrenceMember = Pick<
  Deviation,
  'streamId' | 'metric' | 'basis' | 'label' | 'unit' | 'observed' | 'baselineMedian' | 'difference' | 'direction' | 'modifiedZ'
>;

export type CoOccurrence = {
  kind: 'single_day' | 'repeated';
  /** Dates on which every listed metric deviated in the listed direction. */
  dates: DateKey[];
  metrics: HealthMetricKey[];
  members: (CoOccurrenceMember & { date: DateKey })[];
  explanation: string;
};

export type MetricAvailability = {
  metric: HealthMetricKey;
  readings: number;
  streams: number;
  eligibleStreams: number;
  /** Notes such as several sources, or a read that stopped at the page limit. */
  notes: string[];
};

export type StreamAnalysis = {
  stream: ObservationStream;
  baseline: Baseline;
  evaluation: DayEvaluation[];
  persistence: Persistence;
};

export type IntelligenceReport = {
  today: DateKey;
  evaluationDates: DateKey[];
  baselineWindow: { start: DateKey; end: DateKey };
  availability: MetricAvailability[];
  streams: StreamAnalysis[];
  deviations: Deviation[];
  coOccurrences: CoOccurrence[];
  exclusions: Exclusion[];
};
