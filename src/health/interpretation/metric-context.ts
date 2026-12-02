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
  'This is compared only with your own past readings. It does not use ranges meant for everyone, or medical limits.';

export const BASIS_CONTEXT: Record<MeasurementBasis, BasisContext> = {
  resting_bpm: {
    meaning: 'Resting heart rate is how fast your heart beats at rest, in beats per minute (bpm). It comes from the app that recorded it.',
    evidence: [
      { referenceId: 'R01', text: 'Wearable heart rate is among the better-validated measures, with a mean bias of roughly ±3% across reviews, though accuracy differs between devices.' },
      { referenceId: 'R01', text: 'Only about 11% of the consumer wearables identified had validation for at least one measure.' },
    ],
    limitations: [
      PERSONAL,
      'Each app decides for itself which moments count as resting. We cannot see how.',
      'A change from your usual does not show what caused it. This data cannot tell the reason.',
    ],
  },
  hr_series: {
    meaning: 'Heart rate samples taken at any time of day, resting or moving. We show them, but never treat them as your resting heart rate.',
    evidence: [{ referenceId: 'R01', text: 'Wearable heart rate shows a mean bias of roughly ±3% across reviews, with differences between devices.' }],
    limitations: [
      'One heart rate sample depends on what you were doing, which we do not know.',
      'We do not build a usual range for this reading, so nothing is flagged for it.',
    ],
  },
  rmssd_ms: {
    meaning: 'Heart rate variability (HRV) is how much the time between heartbeats changes, in milliseconds (ms). This app uses one common type, called RMSSD. It is not the same as other HRV types, and we never convert between them.',
    evidence: [
      { referenceId: 'R02', text: 'HRV is not a reliable sign of stress or of the balance of the nervous system, so claims about it need caution.' },
      { referenceId: 'R02', text: 'Age, sex, fitness, exercise, the type of sensor, how long it records, where you are, and how you breathe all affect HRV values.' },
    ],
    limitations: [
      PERSONAL,
      'We do not treat HRV as a measure of stress, recovery or readiness.',
      'Conditions differ from night to night and between devices, which affects comparisons.',
    ],
  },
  breaths_per_min: {
    meaning: 'Breathing rate is how many breaths you take per minute. It comes from the app that recorded it.',
    evidence: [
      { referenceId: 'R06', text: 'Respiratory-rate agreement with reference methods was generally high, but mostly in small laboratory or fixed-posture studies.' },
      { referenceId: 'R06', text: 'Varied devices and processing limit how comparable real-world breathing measurements are.' },
    ],
    limitations: [PERSONAL, 'Readings depend on the device, how it is worn and when it measures.'],
  },
  skin_temp_delta_c: {
    meaning: 'Skin temperature change is how far your skin temperature moved from your device’s own usual level, in °C. It is a change, not body temperature.',
    evidence: [
      { referenceId: 'R05', text: 'Wearables may report skin temperature as a change from the person’s own previous average rather than in absolute units.' },
      { referenceId: 'R05', text: 'Skin-temperature readings are often affected by room temperature and poor contact between sensor and skin.' },
    ],
    limitations: [
      PERSONAL,
      'Room temperature, bedding and how tight the device is worn can shift the reading.',
      'Readings from different devices or body spots are kept apart and never compared.',
      'One temperature change does not point to a cause.',
    ],
  },
  sleep_session_min: {
    meaning: 'Sleep length is the time from when a sleep session starts to when it ends, in minutes. It includes any time you were awake during the session.',
    evidence: [
      { referenceId: 'R03', text: 'Consumer sleep devices had not been checked against lab sleep tests, so they cannot be used to diagnose or treat sleep disorders.' },
      { referenceId: 'R01', text: 'Wearables usually overestimated total sleep time, typically by more than 10%.' },
      { referenceId: 'R05', text: 'Consumer sleep algorithms are largely undisclosed and misclassify some sleep and wake time.' },
      { referenceId: 'R04', text: 'Understanding both the usefulness and the limitations of consumer sleep technology is an important first step.' },
    ],
    limitations: [
      PERSONAL,
      'Sleep length is not the same as time asleep. We never mix the two.',
      'A sleep session counts on the day it ends. Several sessions that end on the same day are added together.',
    ],
  },
  sleep_asleep_min: {
    meaning: 'Time asleep adds up the sleep stages your device recorded, in minutes. Days with no stage data have no value.',
    evidence: [
      { referenceId: 'R03', text: 'Consumer sleep devices had not been checked against lab sleep tests, so they cannot be used to diagnose or treat sleep disorders.' },
      { referenceId: 'R05', text: 'Consumer sleep algorithms are largely undisclosed and misclassify some sleep and wake time.' },
    ],
    limitations: [
      PERSONAL,
      'Sleep stages are device estimates. We do not treat them as clinical sleep scoring.',
      'Missing stage data counts as missing, never as zero time asleep.',
    ],
  },
  daily_steps: {
    meaning: 'Daily steps is your step total for each day, added up by Health Connect across your apps. We do not add up the raw step records ourselves.',
    evidence: [
      { referenceId: 'R07', text: 'Daily step totals differ by device type and wear location; wrist-worn devices counted more steps than hip-worn devices.' },
      { referenceId: 'R01', text: 'Wearable step counts were mostly underestimated across reviews.' },
    ],
    limitations: [
      PERSONAL,
      'VITALIQ sets no daily step goal and makes no judgement about you from your steps.',
      'Changing device, or where you wear it, can change totals even if you moved the same.',
    ],
  },
};

export const CO_OCCURRENCE_LIMITATIONS: readonly string[] = [
  'Changes on the same day do not show that one caused another.',
  'This data cannot tell the cause of any of these changes.',
  'Each reading is compared only with its own usual. We do not measure how readings relate to each other.',
];

export const GENERAL_NOTES: readonly string[] = [
  'VITALIQ compares your readings with your own past readings. It is not a medical device. It does not diagnose conditions, find causes or recommend treatment.',
  'The rules it uses to flag a change are for this prototype. They are not medical limits, and they have not been checked by doctors.',
  'If you are worried about your health, talk to a qualified health professional. These explanations do not replace their advice.',
];
