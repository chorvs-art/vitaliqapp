import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { readJson, STORE_KEYS, writeJson } from '@/lib/local-store';
import { supabase } from '@/lib/supabase';
import { scenarioById, type Scenario, type ScenarioId } from '@/data/sample';
import { useAuth } from '@/state/auth';

type Prefs = {
  examMode: boolean;
  morningSummary: boolean;
  research: boolean;
  familyMonitoring: boolean;
};

/** What is written to the keystore. `scenarioId` is demo state and is not kept. */
type Persisted = Prefs & { onboarded: boolean };

const DEFAULTS: Persisted = {
  examMode: true,
  morningSummary: true,
  research: false,
  familyMonitoring: true,
  onboarded: false,
};

type AppState = Prefs & {
  set: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  /** False until the welcome flow is finished. */
  onboarded: boolean;
  /** True until the stored preferences have been read; screens should not
   *  redirect on `onboarded` before this is false, or a returning student is
   *  sent back through the welcome flow on every cold start. */
  loading: boolean;
  finishOnboarding: () => void;
  replayOnboarding: () => void;
  /** Which set of readings today shows. Switched from the demo sheet. */
  scenarioId: ScenarioId;
  scenario: Scenario;
  setScenario: (id: ScenarioId) => void;
};

const Ctx = createContext<AppState | null>(null);

/** Maps the local camelCase prefs onto the preferences table's columns. */
const toRow = (p: Persisted) => ({
  exam_mode: p.examMode,
  morning_summary: p.morningSummary,
  research: p.research,
  family_monitoring: p.familyMonitoring,
  onboarded: p.onboarded,
});

/**
 * Preferences shared by Today, You and Family.
 *
 * Persistence is local-first: the keystore is the source of truth for an
 * unsigned-in student, and that is a fully supported way to use the app. When a
 * session exists the same values are mirrored to `public.preferences` so a new
 * device starts where the last one left off. A remote read wins over the local
 * copy on sign-in, because the server copy is the one shared across devices.
 */
export function AppStateProvider({ children }: { children: ReactNode }) {
  const { status, userId } = useAuth();
  const [state, setState] = useState<Persisted>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [scenarioId, setScenarioId] = useState<ScenarioId>('normal');
  // Guards the first remote pull so a later re-render cannot re-apply it over
  // a change the student just made.
  const pulled = useRef(false);

  // 1. Local load, once, before anything is shown.
  useEffect(() => {
    let alive = true;
    readJson<Persisted>(STORE_KEYS.preferences, DEFAULTS).then((stored) => {
      if (!alive) return;
      setState(stored);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 2. On sign-in, pull the server copy and adopt it.
  useEffect(() => {
    if (status !== 'signed-in' || !userId || !supabase || pulled.current) return;
    let alive = true;

    supabase
      .from('preferences')
      .select('exam_mode, morning_summary, research, family_monitoring, onboarded')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive || error || !data) return;
        pulled.current = true;
        const next: Persisted = {
          examMode: data.exam_mode,
          morningSummary: data.morning_summary,
          research: data.research,
          familyMonitoring: data.family_monitoring,
          // Onboarding is sticky: having finished it on any device counts.
          onboarded: data.onboarded,
        };
        setState((prev) => ({ ...next, onboarded: prev.onboarded || next.onboarded }));
      });

    return () => {
      alive = false;
    };
  }, [status, userId]);

  // Reset the pull guard when the account changes, so the next sign-in pulls.
  useEffect(() => {
    if (status === 'signed-out') pulled.current = false;
  }, [status]);

  /** Writes locally always, and remotely when there is somewhere to write to. */
  const persist = useCallback(
    (next: Persisted) => {
      void writeJson(STORE_KEYS.preferences, next);
      if (userId && supabase) {
        void supabase
          .from('preferences')
          .upsert({ user_id: userId, ...toRow(next) }, { onConflict: 'user_id' })
          .then(() => undefined);
      }
    },
    [userId],
  );

  const apply = useCallback(
    (mutate: (prev: Persisted) => Persisted) => {
      setState((prev) => {
        const next = mutate(prev);
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const value = useMemo<AppState>(
    () => ({
      examMode: state.examMode,
      morningSummary: state.morningSummary,
      research: state.research,
      familyMonitoring: state.familyMonitoring,
      onboarded: state.onboarded,
      loading,
      set: (key, v) => apply((prev) => ({ ...prev, [key]: v })),
      finishOnboarding: () => apply((prev) => ({ ...prev, onboarded: true })),
      replayOnboarding: () => apply((prev) => ({ ...prev, onboarded: false })),
      scenarioId,
      scenario: scenarioById(scenarioId),
      setScenario: setScenarioId,
    }),
    [state, loading, apply, scenarioId],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppState must be used inside AppStateProvider');
  return v;
}
