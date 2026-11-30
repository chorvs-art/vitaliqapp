/**
 * Reading sync: which readings to upload, in what order, and what to do when it fails (FR-22,
 * NFR-18, NFR-23). Pure: storage, consent, upload and the clock are injected, so the Node
 * self-tests can drive it.
 *
 * - Nothing runs unless health sync is enabled, the person is signed in, and they hold an active
 *   consent for the source under the current purpose wording. The server checks consent again.
 * - Backfill: readings are sent oldest first, in chunks. The watermark (end time of the newest
 *   reading the server has confirmed) only moves after a chunk is stored, so a failure part-way
 *   resumes from the first unconfirmed reading next time, in order. Readings that end up to
 *   OVERLAP_MS before the watermark are sent again, to catch records that reached Health Connect
 *   late; the server stores each reading once (fingerprint), so the overlap cannot duplicate.
 * - Backfill reaches as far back as the phone's read window (WINDOW_DAYS). A gap older than that
 *   cannot be filled from this phone and stays a gap.
 * - A failure backs off exponentially (1 min, 2, 4, ... up to 6 h). A refusal for missing consent
 *   waits the full 6 h instead of retrying quickly.
 * - Failure never deletes or overwrites anything; the watermark never moves backwards.
 */
import type { NormalizedReading } from '../health/health-data.types';

export const OVERLAP_MS = 48 * 3_600_000;
export const CHUNK_SIZE = 500;
export const BASE_BACKOFF_MS = 60_000;
export const MAX_BACKOFF_MS = 6 * 3_600_000;

export type SyncState = {
  userId: string | null;
  /** ISO end time of the newest reading the server confirmed. */
  watermark: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastProblem: string | null;
};

export const EMPTY_SYNC_STATE: SyncState = {
  userId: null,
  watermark: null,
  attempts: 0,
  nextAttemptAt: null,
  lastSuccessAt: null,
  lastProblem: null,
};

export type ConsentCheck = 'active' | 'missing' | 'outdated' | 'unknown';

export type ChunkOutcome = { stored: number; problem: string | null };

export type SyncDeps = {
  enabled: boolean;
  now: () => Date;
  load: () => Promise<SyncState>;
  save: (s: SyncState) => Promise<void>;
  consent: () => Promise<ConsentCheck>;
  /** Uploads one chunk (already sorted). Must report problem === null only if all of it is stored. */
  uploadChunk: (readings: NormalizedReading[]) => Promise<ChunkOutcome>;
};

export type SyncReport = { ran: boolean; reason: string; uploaded: number; state: SyncState };

const endMs = (r: NormalizedReading) => Date.parse(r.end);

/** Readings at or after (watermark - overlap), oldest first. Unparseable times are left out. */
export function selectForUpload(readings: readonly NormalizedReading[], watermark: string | null): NormalizedReading[] {
  const from = watermark ? Date.parse(watermark) - OVERLAP_MS : -Infinity;
  return readings
    .filter((r) => Number.isFinite(endMs(r)) && endMs(r) >= from)
    .sort((a, b) => endMs(a) - endMs(b) || Date.parse(a.start) - Date.parse(b.start));
}

export function backoffMs(attempts: number, problem: string | null): number {
  if (problem === 'http_403' || problem === 'consent_missing') return MAX_BACKOFF_MS;
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
}

export async function runSync(userId: string | null, readings: readonly NormalizedReading[], deps: SyncDeps): Promise<SyncReport> {
  if (!deps.enabled) return { ran: false, reason: 'sync_disabled', uploaded: 0, state: EMPTY_SYNC_STATE };
  if (!userId) return { ran: false, reason: 'signed_out', uploaded: 0, state: EMPTY_SYNC_STATE };

  let state = await deps.load();
  // A different account on this phone starts from nothing, never from someone else's watermark.
  if (state.userId !== userId) state = { ...EMPTY_SYNC_STATE, userId };
  const now = deps.now();
  if (state.nextAttemptAt && Date.parse(state.nextAttemptAt) > now.getTime()) {
    return { ran: false, reason: 'backing_off', uploaded: 0, state };
  }

  const consent = await deps.consent();
  if (consent !== 'active') {
    // Not a failure to retry quickly: nothing is sent until the person agrees (again).
    return { ran: false, reason: `consent_${consent}`, uploaded: 0, state };
  }

  const pending = selectForUpload(readings, state.watermark);
  let uploaded = 0;
  for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
    const chunk = pending.slice(i, i + CHUNK_SIZE);
    const out = await deps.uploadChunk(chunk);
    if (out.problem !== null) {
      const attempts = state.attempts + 1;
      state = {
        ...state,
        attempts,
        lastProblem: out.problem,
        nextAttemptAt: new Date(now.getTime() + backoffMs(attempts, out.problem)).toISOString(),
      };
      await deps.save(state);
      return { ran: true, reason: out.problem, uploaded, state };
    }
    uploaded += chunk.length;
    const newest = chunk[chunk.length - 1].end;
    // Never move backwards (the overlap re-sends older readings).
    if (!state.watermark || Date.parse(newest) > Date.parse(state.watermark)) state = { ...state, watermark: newest };
  }
  state = { ...state, attempts: 0, nextAttemptAt: null, lastProblem: null, lastSuccessAt: now.toISOString() };
  await deps.save(state);
  return { ran: true, reason: 'ok', uploaded, state };
}
