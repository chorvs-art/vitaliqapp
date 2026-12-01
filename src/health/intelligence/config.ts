/**
 * Every tunable parameter of the on-device intelligence engine, in one place.
 *
 * These are prototype statistical heuristics chosen before any validation against real users.
 * They are not medical thresholds. Revise them here once there is data to validate against.
 */
import type { HealthMetricKey, Provenance } from '../health-data.types';

export const INTELLIGENCE_CONFIG = {
  /** Completed local days before the evaluation window that form the baseline. */
  baselineDays: 21,
  /** The most recent completed local days that are compared against the baseline. Today is never included. */
  evaluationDays: 3,
  /** Distinct days with a valid observation needed inside the baseline window before a baseline exists. */
  minBaselineDays: 14,
  /** Modified Z-score constant (Iglewicz and Hoaglin): 0.6745 × (x − median) / MAD. */
  modifiedZConstant: 0.6745,
  /** |modified Z| at or above this is flagged as a statistical outlier. */
  modifiedZThreshold: 3.5,
  /** Same-direction deviations needed within the evaluation window to call a deviation repeated. */
  persistenceMinDays: 2,
  /** Distinct metrics that must deviate on the same local date to report a co-occurrence. */
  coOccurrenceMinMetrics: 2,
  /** Evaluation days a co-occurrence must appear on to be called repeated. */
  coOccurrenceRepeatMinDays: 2,
  /**
   * Provenance allowed into baselines. Synthetic is never allowed. Manual entries are left out by
   * default. Unknown is allowed but each unknown source is its own stream, labelled as not
   * confirmed to be a wearable.
   */
  baselineProvenance: ['wearable', 'unknown', 'phone'] as readonly Provenance[],
  /** Metrics a `phone` (built-in step counter) reading may enter. Anything else is excluded. */
  phoneMetrics: ['steps'] as readonly HealthMetricKey[],
  /**
   * Readings outside these ranges are treated as invalid and excluded, not clamped. They are wide
   * bounds meant to catch unit or device errors only, not to judge a reading.
   */
  plausibleRange: {
    restingHeartRate: [20, 250],
    heartRate: [20, 300],
    hrvRmssd: [1, 500],
    respiratoryRate: [3, 60],
    skinTemperature: [-10, 10],
    sleepSession: [1, 1440],
    steps: [0, 200000],
  } as Record<HealthMetricKey, readonly [number, number]>,
} as const;

export type IntelligenceConfig = typeof INTELLIGENCE_CONFIG;
