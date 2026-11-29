/**
 * Per-measurement context for interpretations. Two kinds of text are kept apart:
 *
 * - `evidence`: what published research says about measuring this in general. Each statement
 *   names the reference it paraphrases.
 * - `limitations` and `meaning`: VITALIQ's own rules for how far its statistics can be read.
 *   These are design decisions, not literature claims.
 */
import type { MeasurementBasis } from '../intelligence/types';
import type { ReferenceId } from './references';

export type EvidenceStatement = { referenceId: ReferenceId; text: string };

export type BasisContext = {
  /** What the value is, in plain words. */
  meaning: string;
  evidence: readonly EvidenceStatement[];
  limitations: readonly string[];
};

const PERSONAL =
  'VITALIQ compares this only with your own history. It does not use population normal ranges or medical thresholds.';

export const BASIS_CONTEXT: Record<MeasurementBasis, BasisContext> = {
  resting_bpm: {
    meaning: 'Resting heart rate as recorded by the source app, in beats per minute. It is a separate record type from general heart-rate series.',
    evidence: [
      { referenceId: 'R01', text: 'Wearable heart rate is among the better-validated measures, with a mean bias of roughly ±3% across reviews, though accuracy differs between devices.' },
      { referenceId: 'R01', text: 'Only about 11% of the consumer wearables identified had validation for at least one measure.' },
    ],
    limitations: [
      PERSONAL,
      'How the source app decides which period counts as resting is device-specific and not visible to VITALIQ.',
      'A change from baseline does not show what caused it. The available data cannot establish the reason.',
    ],
  },
  hr_series: {
    meaning: 'General heart-rate samples recorded at any activity level. They are described only and are never used as, or to derive, resting heart rate.',
    evidence: [{ referenceId: 'R01', text: 'Wearable heart rate shows a mean bias of roughly ±3% across reviews, with differences between devices.' }],
    limitations: [
      'Isolated heart-rate samples depend on what was happening at the time, which VITALIQ does not know.',
      'No personal baseline is formed for this measurement, so no statistical deviation is reported for it.',
    ],
  },
  rmssd_ms: {
    meaning: 'Heart rate variability as RMSSD (root mean square of successive differences), in milliseconds. It is not SDNN or any other HRV measure, and values are not converted between measures.',
    evidence: [
      { referenceId: 'R02', text: 'HRV is not appropriate as a specific marker of sympathetic activity or sympathovagal balance, and "vagal tone" readings need caution.' },
      { referenceId: 'R02', text: 'Age, sex, fitness, exercise, the sensor signal (ECG or PPG), recording length, setting, and breathing rate and depth all affect HRV values.' },
    ],
    limitations: [
      PERSONAL,
      'VITALIQ does not equate RMSSD with stress, recovery, readiness or autonomic balance.',
      'Recording conditions vary from night to night and between devices, which affects comparisons.',
    ],
  },
  breaths_per_min: {
    meaning: 'Respiratory rate as recorded by the source app, in breaths per minute.',
    evidence: [
      { referenceId: 'R06', text: 'Respiratory-rate agreement with reference methods was generally high, but mostly in small laboratory or fixed-posture studies.' },
      { referenceId: 'R06', text: 'Varied devices and processing limit how comparable real-world breathing measurements are.' },
    ],
    limitations: [PERSONAL, 'Readings depend on the device, how it is worn and the measurement period it uses.'],
  },
  skin_temp_delta_c: {
    meaning: 'Skin temperature as a change in °C from the device’s own baseline. It is a relative measure, not body temperature.',
    evidence: [
      { referenceId: 'R05', text: 'Wearables may report skin temperature as a change from the person’s own previous average rather than in absolute units.' },
      { referenceId: 'R05', text: 'Skin-temperature readings are often affected by room temperature and poor contact between sensor and skin.' },
    ],
    limitations: [
      PERSONAL,
      'Room temperature, bedding and how tightly the device is worn can all shift the reading.',
      'Readings from different devices or body locations are kept separate and are not compared with each other.',
      'An isolated temperature change does not identify a cause.',
    ],
  },
  sleep_session_min: {
    meaning: 'Sleep session length: the time from the start to the end of the sessions the source app recorded, in minutes. It includes any time awake within the session.',
    evidence: [
      { referenceId: 'R03', text: 'Consumer sleep technology had not been validated against polysomnography, so it cannot be used to diagnose or treat sleep disorders.' },
      { referenceId: 'R01', text: 'Wearables usually overestimated total sleep time, typically by more than 10%.' },
      { referenceId: 'R05', text: 'Consumer sleep algorithms are largely undisclosed and misclassify some sleep and wake time.' },
      { referenceId: 'R04', text: 'Understanding both the usefulness and the limitations of consumer sleep technology is an important first step.' },
    ],
    limitations: [
      PERSONAL,
      'Session length is a different measure from time asleep and the two are never combined.',
      'Sessions are dated by the local day they end on. Several sessions ending on the same day are added together.',
    ],
  },
  sleep_asleep_min: {
    meaning: 'Time asleep, summed from the sleep stages the source app recorded, in minutes. Days where a session has no stage data have no value.',
    evidence: [
      { referenceId: 'R03', text: 'Consumer sleep technology had not been validated against polysomnography, so it cannot be used to diagnose or treat sleep disorders.' },
      { referenceId: 'R05', text: 'Consumer sleep algorithms are largely undisclosed and misclassify some sleep and wake time.' },
    ],
    limitations: [
      PERSONAL,
      'Sleep stages are device estimates. VITALIQ does not treat them as clinically validated stage scoring.',
      'Missing stage data is treated as missing, never as zero time asleep.',
    ],
  },
  daily_steps: {
    meaning: 'Daily step total for each local day, from Health Connect aggregation across the apps that wrote steps. Raw step records are not added up by VITALIQ.',
    evidence: [
      { referenceId: 'R07', text: 'Daily step totals differ by device type and wear location; wrist-worn devices counted more steps than hip-worn devices.' },
      { referenceId: 'R01', text: 'Wearable step counts were mostly underestimated across reviews.' },
    ],
    limitations: [
      PERSONAL,
      'VITALIQ sets no daily step goal and makes no judgement about a person from step totals.',
      'Changing device or where it is worn can change totals without any change in movement.',
    ],
  },
};

export const CO_OCCURRENCE_LIMITATIONS: readonly string[] = [
  'Simultaneous changes do not establish that one measurement caused another.',
  'The available data cannot establish the cause of any of these changes.',
  'Each metric is compared only with its own baseline; VITALIQ does not calculate correlations between metrics.',
];

export const GENERAL_NOTES: readonly string[] = [
  'VITALIQ compares your recorded measurements with your own history. It is not a medical device, and it does not diagnose conditions, identify causes or recommend treatment.',
  'Its thresholds are statistical heuristics for this prototype, not medical thresholds, and these explanations have not been clinically validated.',
  'For any health concern, speak to a qualified healthcare professional. These interpretations are not a substitute for their assessment.',
];
