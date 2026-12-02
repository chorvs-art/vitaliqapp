/**
 * Which mascot each watch face shows, from what that face is showing.
 *
 * Everywhere else in the app the mascot follows the data state only (mascotPose). The band is the
 * one exception: each face has its own mascot that reacts to the face's own numbers, so the wrist
 * feels alive. It stays inside the same limits, though:
 * - Data state comes first: off the wrist, loading, waiting and errors win over any reading.
 * - The Today and Pattern faces (and Health, which mirrors Today) show a mood from what moved on
 *   the latest day, so each simulator scenario reads at a glance (moodMascot below). The mood names
 *   a pattern of readings, never a diagnosis.
 * - Attentive means "something here left your range, take a look".
 *
 * The simulator's watch.html carries the same table (`faceMascot`); change both together.
 * Pure and free of React so it can run in Node.
 */
import type { MascotAction, MascotPose } from '@/components/ui/mascot';
import type { HealthMetricKey } from '@/health/health-data.types';
import type { LivePhase } from '@/health/pipeline';
import type { FaceModel } from './face-model';

export type FaceKey = 'today' | 'sleep' | 'heart' | 'body' | 'activity' | 'pattern';

export type FaceMascot = {
  pose: MascotPose;
  action: MascotAction | null;
  /** Changes whenever the data behind the face changes, so the mascot settles in again. */
  key: string;
};

export const STEP_GOAL = 8000;

const at = (pose: MascotPose, key: string, action: MascotAction | null = null): FaceMascot => ({ pose, action, key });

/** Calm greets fresh data with a nod; it is the only pose here that has one. */
const calm = (key: string) => at('calm', key, 'nod');

export function faceMascot(face: FaceKey, model: FaceModel, phase: LivePhase | null): FaceMascot {
  // Data state first, the same order the rest of the app uses.
  if (model.idle || phase === 'not-worn') return at('resting', 'not-worn');
  if (phase === 'loading') return at('working', 'loading');
  if (phase === 'out-of-range') return at('patient', 'out-of-range'); // its clock: waiting for the band
  if (phase === 'permission-required') return at('patient', 'permission');
  if (phase === 'error' || phase === 'unavailable' || phase === 'unsupported') return at('apologetic', phase, 'slump');
  if (phase === 'idle' || phase === 'no-data') return at('resting', phase);

  const moved = new Set<HealthMetricKey>(model.moved.map((m) => m.metric));
  const anyMoved = (...metrics: HealthMetricKey[]) => metrics.some((m) => moved.has(m));
  const { latest } = model;

  switch (face) {
    case 'today':
    case 'pattern': {
      // Nothing read yet is not the same as "everything is in range".
      if (model.moved.length === 0 && Object.keys(latest).length === 0) return at('patient', `${face}:none`);
      return moodMascot(model.moved, face);
    }
    case 'sleep': {
      const minutes = latest.sleepSession;
      if (minutes === undefined) return at('patient', 'sleep:none');
      const key = `sleep:${Math.round(minutes)}`;
      return anyMoved('sleepSession') ? at('attentive', key) : at('resting', key);
    }
    case 'heart': {
      const bpm = model.heart.lastBpm;
      if (bpm === null && latest.restingHeartRate === undefined && latest.hrvRmssd === undefined) {
        return at('patient', 'heart:none');
      }
      const key = `heart:${bpm ?? '-'}:${show(latest.restingHeartRate)}:${show(latest.hrvRmssd)}`;
      return anyMoved('restingHeartRate', 'hrvRmssd') ? at('attentive', key) : calm(key);
    }
    case 'body': {
      if (latest.respiratoryRate === undefined && latest.skinTemperature === undefined) return at('patient', 'body:none');
      const key = `body:${show(latest.respiratoryRate, 1)}:${show(latest.skinTemperature, 2)}`;
      return anyMoved('respiratoryRate', 'skinTemperature') ? at('attentive', key) : calm(key);
    }
    case 'activity': {
      const steps = latest.steps;
      if (steps === undefined) return at('patient', 'activity:none');
      // Settle again every thousand steps, not on every step.
      const key = `activity:${Math.floor(steps / 1000)}`;
      return steps >= STEP_GOAL ? at('pleased', key, 'wave') : calm(key);
    }
  }
}

const show = (v: number | undefined, digits = 0) => (v === undefined ? '-' : v.toFixed(digits));

/**
 * The overall mood from the metrics flagged on the latest day, first match wins:
 * - skin temperature or respiratory rate flagged (the body signals that move when you are run
 *   down, as in the Illness onset scenario): apologetic, slumping. "Sad";
 * - steps far above your usual (Hard training): pleased, waving;
 * - sleep below your usual (One late night, Exam week): resting. "Tired";
 * - anything else flagged: attentive;
 * - nothing flagged (Ordinary week): calm, with a nod.
 * The simulator's watch.html has the same rules (`moodMascot`); change both together.
 */
export function moodMascot(moved: readonly { metric: HealthMetricKey; delta: number }[], face: FaceKey = 'today'): FaceMascot {
  const delta = (m: HealthMetricKey) => moved.find((x) => x.metric === m)?.delta;
  const key = `${face}:${moved.map((m) => `${m.metric}${m.delta > 0 ? '+' : '-'}`).sort().join(',') || '0'}`;
  if (delta('skinTemperature') !== undefined || delta('respiratoryRate') !== undefined) return at('apologetic', key, 'slump');
  if ((delta('steps') ?? 0) > 0) return at('pleased', key, 'wave');
  if ((delta('sleepSession') ?? 0) < 0) return at('resting', key);
  return moved.length ? at('attentive', key) : calm(key);
}
