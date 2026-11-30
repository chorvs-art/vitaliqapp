/**
 * Uploads Health Connect readings to the FastAPI ingestion API after each completed live read.
 *
 * Inert in this build: the effect returns before doing anything while HEALTH_SYNC_ENABLED is
 * false (src/sync/health-sync-policy.ts). When it is switched on, it uploads only for a
 * signed-in person with an active Health Connect consent under the current wording
 * (migration 0017), through src/api/health-upload.ts, with ordering, backfill and backoff from
 * reading-sync-core.ts.
 *
 * Kept outside HealthDataProvider on purpose: the provider (Task 06A) reads and analyses on the
 * phone and never uploads; this hook only observes its results.
 */
import { useEffect, useRef } from 'react';

import { API_BASE_URL } from '@/api/config';
import { uploadReadings } from '@/api/health-upload';
import { readJson, writeJson } from '@/lib/local-store';
import { requireSupabase } from '@/lib/supabase';
import { useAuth } from '@/state/auth';
import { useHealthData } from '@/state/health-data';

import { readConsents } from './consent';
import { HEALTH_SYNC_ENABLED } from './health-sync-policy';
import { EMPTY_SYNC_STATE, runSync, type ConsentCheck, type SyncState } from './reading-sync-core';

const STATE_KEY = 'vitaliq.readingSync.v1';

function newBatchId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (!c?.randomUUID) throw new Error('no secure random UUID source');
  return c.randomUUID();
}

export function useReadingSync(): void {
  const { active } = useHealthData();
  const { userId } = useAuth();
  const inFlight = useRef(false);
  const lastRead = useRef<string | null>(null);
  const live = active.mode === 'live' ? active.live : null;
  const completedAt = live?.phase === 'ready' ? live.completedAt : null;

  useEffect(() => {
    if (!HEALTH_SYNC_ENABLED) return;
    if (!live?.read || !completedAt || !userId || inFlight.current || lastRead.current === completedAt) return;
    lastRead.current = completedAt;
    inFlight.current = true;
    const readings = Object.values(live.read.metrics).flatMap((m) => m.readings);

    void runSync(userId, readings, {
      enabled: HEALTH_SYNC_ENABLED,
      now: () => new Date(),
      load: () => readJson<SyncState>(STATE_KEY, EMPTY_SYNC_STATE),
      save: (s) => writeJson(STATE_KEY, s),
      consent: async (): Promise<ConsentCheck> => {
        const r = await readConsents(userId);
        if (!r.ok) return 'unknown';
        const hc = r.value.health_connect;
        if (!hc?.active) return 'missing';
        return hc.outdated ? 'outdated' : 'active';
      },
      uploadChunk: async (chunk) => {
        let id: () => string;
        try {
          newBatchId();
          id = newBatchId;
        } catch {
          return { stored: 0, problem: 'no_uuid_source' };
        }
        const out = await uploadReadings(chunk, true, {
          baseUrl: API_BASE_URL,
          getAccessToken: async () => (await requireSupabase().auth.getSession()).data.session?.access_token ?? null,
          newId: id,
        });
        return { stored: out.stored, problem: out.problem };
      },
    }).finally(() => {
      inFlight.current = false;
    });
  }, [live, completedAt, userId]);
}

/** Mount once inside HealthDataProvider and AuthProvider. Renders nothing. */
export function ReadingSync(): null {
  useReadingSync();
  return null;
}
