import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import {
  getHealthConnectStatus,
  getPermissionReport,
  readHealthData,
  requestHealthPermissions,
} from '@/health/health-connect';
import { errorMessage } from '@/health/health-connect.types';
import type { PermissionReport } from '@/health/health-data.types';
import {
  activeHealth,
  invalidateLive,
  loadingLive,
  permissionsChanged,
  runEngineDemo,
  runLivePipeline,
  type ActiveHealth,
  type EngineDemoResult,
  type ExperienceMode,
  type HealthConnectDeps,
  type LiveResult,
} from '@/health/pipeline';
import { notifyNow, registerPushToken, summariseForNotification } from '@/notify/notify';
import { useAuth } from '@/state/auth';

const DEPS: HealthConnectDeps = { getHealthConnectStatus, getPermissionReport, readHealthData };

/** On return to the foreground with unchanged permissions, re-read only if the last read is older than this. */
const STALE_AFTER_MS = 30 * 60 * 1000;

type HealthData = {
  mode: ExperienceMode;
  /** The result for the chosen mode only. Never a result from another mode. */
  active: ActiveHealth;
  /** True while a live read is running. */
  busy: boolean;
  refresh: () => void;
  /** Opens the Health Connect permission screen. Only call from a button press. */
  requestAccess: () => void;
  setMode: (mode: ExperienceMode) => void;
};

const Ctx = createContext<HealthData | null>(null);

/**
 * The mode the app opens in. Live unless a build sets EXPO_PUBLIC_VITALIQ_START_MODE.
 *
 * It exists for presenting the app on a device with no wearable data of its own, such as an
 * emulator, where live mode correctly but unhelpfully reports "no data" on every screen. A
 * presenter would otherwise have to re-pick the mode after every reload, because the choice is
 * held in memory only.
 *
 * It changes only which mode is selected first. Every mode still carries its own banner, the
 * person can still switch, and no demonstration result is ever mixed with a live one. An unset
 * or unrecognised value means live, so a shipped build that never sets it is unaffected.
 */
const START_MODES: readonly ExperienceMode[] = ['live', 'engine-demo', 'sample-preview'];

function startMode(): ExperienceMode {
  const raw = process.env.EXPO_PUBLIC_VITALIQ_START_MODE?.trim();
  return START_MODES.find((m) => m === raw) ?? 'live';
}

/**
 * Shared health results for Today, Metrics, Insights and Evidence. Live mode is the default.
 * Everything stays in memory; nothing is persisted. Live and engine-demo results are held in
 * separate slots and only the slot for the chosen mode is exposed.
 */
export function HealthDataProvider({ children }: { children: ReactNode }) {
  // Used only to register this device's push token, which is not health data. The id is not a
  // dependency of runLive, so a sign-in or session restore does not trigger a read or an upload.
  const { userId } = useAuth();
  const [mode, setModeState] = useState<ExperienceMode>(startMode);
  // Starts as loading: the first live check begins as soon as the provider mounts.
  const [live, setLive] = useState<LiveResult | null>(() => loadingLive(null));
  const [demo, setDemo] = useState<EngineDemoResult | null>(null);
  const [busy, setBusy] = useState(true);
  const modeRef = useRef<ExperienceMode>(mode);
  const liveRef = useRef<LiveResult | null>(null);
  // Mirrors `live` for callbacks; written whenever `live` is set through applyLive.
  // Each live read gets a number; only the newest one may write its result.
  const generation = useRef(0);
  const inFlight = useRef(false);
  // True while the Android permission screen is open; the foreground check waits for it.
  const requesting = useRef(false);

  // Signature of the findings already notified about. Without it, every
  // foreground return would re-announce the same deviation.
  const notified = useRef<string | null>(null);

  const applyLive = useCallback((next: LiveResult | null) => {
    liveRef.current = next;
    setLive(next);
  }, []);

  /**
   * Local notification for a new finding (FR-14).
   *
   * Local, not push: the engine is on this phone, so this works offline and
   * with no account. No preference and no plan is consulted - a health-change
   * alert is never switched off or paywalled (NFR-29).
   */
  const announce = useCallback((result: LiveResult) => {
    if (!result.analysis) return;
    const summary = summariseForNotification(result.analysis, result.interpretation);
    if (!summary) {
      notified.current = null;
      return;
    }
    // Identity of the finding set, not of the read: re-reading the same days
    // must stay quiet.
    const signature = [
      result.analysis.deviations.map((d) => `${d.metric}@${d.date}`).sort().join(','),
      result.analysis.coOccurrences.map((c) => `${c.metrics.sort().join('+')}@${c.dates.sort().join('/')}`).sort().join(','),
    ].join('|');

    if (signature === notified.current) return;
    notified.current = signature;

    // Local only. The notification text is derived from the person's findings, so it is not
    // mirrored to the account while health sync is disabled (src/sync/health-sync-policy.ts).
    void notifyNow(summary.title, summary.body);
  }, []);

  // Health-data sync is disabled (src/sync/health-sync-policy.ts). A completed live result is
  // used on this phone only: no read, session change or foreground return uploads it. The old
  // direct Supabase uploader (src/sync/push.ts) is deprecated and has no caller.

  const runLive = useCallback(
    (opts: { permissions?: PermissionReport; force?: boolean } = {}) => {
      if (inFlight.current && !opts.force) return;
      const gen = ++generation.current;
      inFlight.current = true;
      setBusy(true);
      applyLive(opts.permissions ? invalidateLive(liveRef.current, opts.permissions) : loadingLive(liveRef.current));
      runLivePipeline(DEPS, { permissions: opts.permissions })
        .then((result) => {
          if (gen !== generation.current) return;
          applyLive(result);
          announce(result);
        })
        .finally(() => {
          if (gen === generation.current) {
            inFlight.current = false;
            setBusy(false);
          }
        });
    },
    [applyLive, announce],
  );

  // Initial launch: check availability and existing permissions, read only if access exists.
  // runLivePipeline never requests permissions, so this cannot open the Android permission screen.
  useEffect(() => {
    const gen = ++generation.current;
    inFlight.current = true;
    // State is only set once the pipeline settles, never synchronously in the effect.
    runLivePipeline(DEPS)
      .then((result) => {
        if (gen !== generation.current) return;
        applyLive(result);
        announce(result);
      })
      .finally(() => {
        if (gen === generation.current) {
          inFlight.current = false;
          setBusy(false);
        }
      });
  }, [applyLive, announce]);

  // Back in the foreground: re-check permissions. A change clears old data before re-reading.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || modeRef.current !== 'live' || inFlight.current || requesting.current) return;
      const prev = liveRef.current;
      if (prev?.phase === 'unsupported') return;
      if (!prev || prev.phase === 'unavailable') {
        runLive();
        return;
      }
      getPermissionReport()
        .then((next) => {
          if (modeRef.current !== 'live' || inFlight.current || requesting.current) return;
          if (permissionsChanged(prev.permissions, next)) runLive({ permissions: next, force: true });
          // Same permissions: re-read only when the last read is old, to avoid repeated heavy reads.
          else if (Date.now() - Date.parse(prev.completedAt) > STALE_AFTER_MS) runLive();
        })
        .catch(() => undefined);
    });
    return () => sub.remove();
  }, [runLive]);

  // Server-sent notifications need a token; local ones do not. Harmless when
  // signed out or on a simulator.
  useEffect(() => {
    void registerPushToken(userId);
  }, [userId]);

  const refresh = useCallback(() => {
    if (modeRef.current === 'live') runLive();
    else if (modeRef.current === 'engine-demo') setDemo(runEngineDemo());
  }, [runLive]);

  const requestAccess = useCallback(() => {
    if (modeRef.current !== 'live' || inFlight.current || requesting.current) return;
    requesting.current = true;
    setBusy(true);
    requestHealthPermissions()
      .then((next) => {
        requesting.current = false;
        runLive({ permissions: next, force: true });
      })
      .catch((e: unknown) => {
        requesting.current = false;
        applyLive({ ...(liveRef.current ?? loadingLive(null)), phase: 'error', error: errorMessage(e) });
        setBusy(false);
      });
  }, [applyLive, runLive]);

  const setMode = useCallback(
    (next: ExperienceMode) => {
      modeRef.current = next;
      setModeState(next);
      if (next === 'live') {
        // The demo result is dropped and live data is read afresh.
        setDemo(null);
        runLive({ force: true });
      } else if (next === 'engine-demo') {
        setDemo(runEngineDemo());
      } else {
        setDemo(null);
      }
    },
    [runLive],
  );

  const value = useMemo<HealthData>(
    () => ({ mode, active: activeHealth(mode, live, demo), busy, refresh, requestAccess, setMode }),
    [mode, live, demo, busy, refresh, requestAccess, setMode],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useHealthData() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useHealthData must be used inside HealthDataProvider');
  return v;
}
