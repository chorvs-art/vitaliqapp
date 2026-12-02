/**
 * Which mascot each watch face shows, from what that face is showing.
 *
 * Everywhere else in the app the mascot follows the data state only (mascotPose). The band is the
 * one exception: each face has its own mascot that reacts to the face's own numbers, so the wrist
 * feels alive. It stays inside the same limits, though:
 * - Data state comes first: off the wrist, loading, waiting and errors win over any reading.
 * - A reading never makes it apologetic or slump; those stay for things that went wrong.
 * - Attentive means "something here left your range, take a look", never a diagnosis.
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
      const n = model.moved.length;
      // Nothing read yet is not the same as "everything is in range".
      if (n === 0 && Object.keys(latest).length === 0) return at('patient', `${face}:none`);
      return n === 0 ? calm(`${face}:0`) : at('attentive', `${face}:${n}`);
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
