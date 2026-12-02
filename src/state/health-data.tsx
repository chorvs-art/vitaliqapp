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
  runLivePipeline,
  type ActiveHealth,
  type ExperienceMode,
  type HealthConnectDeps,
  type LiveResult,
} from '@/health/pipeline';
import { notifyNow, registerPushToken, summariseForNotification } from '@/notify/notify';
import { useAuth } from '@/state/auth';
import { useWatchLink } from '@/state/watch-link';

const DEPS: HealthConnectDeps = { getHealthConnectStatus, getPermissionReport, readHealthData };

/** On return to the foreground with unchanged permissions, re-read only if the last read is older than this. */
const STALE_AFTER_MS = 30 * 60 * 1000;

type HealthData = {
  mode: ExperienceMode;
  /** The result for the chosen source only. Never a result from the other one. */
  active: ActiveHealth;
  /** True while a read of the chosen source is running. */
  busy: boolean;
  /** True when a paired watch is available to switch to. */
  deviceAvailable: boolean;
  refresh: () => void;
  /** Opens the Health Connect permission screen. Only call from a button press. */
  requestAccess: () => void;
  setMode: (mode: ExperienceMode) => void;
};

const Ctx = createContext<HealthData | null>(null);

/**
 * Shared health results for Health, Metrics, Insights and Evidence.
 *
 * Two sources: the paired watch and this phone's Health Connect records. The watch is
 * preferred whenever one is paired, because a wearable measures overnight heart rate, HRV,
 * respiratory rate and skin temperature that a phone in a pocket cannot. Unpairing it hands
 * the app back to Health Connect without anything else changing.
 *
 * Everything stays in memory; readings are never written to the device (src/lib/local-store).
 * Each source's result lives in its own slot and only the chosen slot is exposed.
 */
export function HealthDataProvider({ children }: { children: ReactNode }) {
  // Used only to register this device's push token, which is not health data. The id is not a
  // dependency of runLive, so a sign-in or session restore does not trigger a read or an upload.
  const { userId } = useAuth();
  const watch = useWatchLink();

  const [mode, setModeState] = useState<ExperienceMode>(watch.available ? 'device' : 'phone');
  /** Set once the person picks a source by hand, so pairing a watch later cannot override them. */
  const chosenByHand = useRef(false);
  // Starts as loading: the first Health Connect check begins as soon as the provider mounts.
  const [live, setLive] = useState<LiveResult | null>(() => loadingLive(null));
  const [busy, setBusy] = useState(true);
  const modeRef = useRef<ExperienceMode>(mode);
  const liveRef = useRef<LiveResult | null>(null);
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
  const announce = useCallback((analysed: LiveResult | null) => {
    if (!analysed?.analysis) return;
    const summary = summariseForNotification(analysed.analysis, analysed.interpretation);
    if (!summary) {
      notified.current = null;
      return;
    }
    // Identity of the finding set, not of the read: re-reading the same days
    // must stay quiet.
    const signature = [
      analysed.source,
      analysed.analysis.deviations.map((d) => `${d.metric}@${d.date}`).sort().join(','),
      analysed.analysis.coOccurrences.map((c) => `${c.metrics.sort().join('+')}@${c.dates.sort().join('/')}`).sort().join(','),
    ].join('|');

    if (signature === notified.current) return;
    notified.current = signature;

    // Local only. The notification text is derived from the person's findings, so it is not
    // mirrored to the account while health sync is disabled (src/sync/health-sync-policy.ts).
    void notifyNow(summary.title, summary.body);
  }, []);

  // Health-data sync is disabled (src/sync/health-sync-policy.ts). A completed result is used
  // on this phone only: no read, session change or foreground return uploads it.

  const runLive = useCallback(
    (opts: { permissions?: PermissionReport; force?: boolean } = {}) => {
      if (inFlight.current && !opts.force) return;
      const gen = ++generation.current;
      inFlight.current = true;
      setBusy(true);
      applyLive(opts.permissions ? invalidateLive(liveRef.current, opts.permissions) : loadingLive(liveRef.current));
      runLivePipeline(DEPS, { permissions: opts.permissions })
        .then((r) => {
          if (gen !== generation.current) return;
          applyLive(r);
          if (modeRef.current === 'phone') announce(r);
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
    runLivePipeline(DEPS)
      .then((r) => {
        if (gen !== generation.current) return;
        applyLive(r);
        if (modeRef.current === 'phone') announce(r);
      })
      .finally(() => {
        if (gen === generation.current) {
          inFlight.current = false;
          setBusy(false);
        }
      });
  }, [applyLive, announce]);

  // A watch paired after launch becomes the source, unless the person already chose one.
  useEffect(() => {
    if (watch.paired && !chosenByHand.current && modeRef.current !== 'device') {
      modeRef.current = 'device';
      setModeState('device');
    }
    // Unpairing hands the app back to Health Connect rather than leaving an empty screen.
    if (!watch.paired && modeRef.current === 'device') {
      modeRef.current = 'phone';
      setModeState('phone');
      chosenByHand.current = false;
    }
  }, [watch.paired]);

  // Findings from the watch are announced the same way findings from the phone are.
  useEffect(() => {
    if (modeRef.current === 'device') announce(watch.live);
  }, [watch.live, announce]);

  // Back in the foreground: re-check Health Connect permissions. A change clears old data
  // before re-reading. Skipped while the watch is the source, which has its own loop.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || modeRef.current !== 'phone' || inFlight.current || requesting.current) return;
      const prev = liveRef.current;
      if (prev?.phase === 'unsupported') return;
      if (!prev || prev.phase === 'unavailable') {
        runLive();
        return;
      }
      getPermissionReport()
        .then((report) => {
          if (modeRef.current !== 'phone' || inFlight.current || requesting.current) return;
          if (permissionsChanged(prev.permissions, report)) runLive({ permissions: report, force: true });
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
    if (modeRef.current === 'device') watch.refresh();
    else runLive();
  }, [runLive, watch]);

  const requestAccess = useCallback(() => {
    if (modeRef.current !== 'phone' || inFlight.current || requesting.current) return;
    requesting.current = true;
    setBusy(true);
    requestHealthPermissions()
      .then((report) => {
        requesting.current = false;
        runLive({ permissions: report, force: true });
      })
      .catch((e: unknown) => {
        requesting.current = false;
        applyLive({ ...(liveRef.current ?? loadingLive(null)), phase: 'error', error: errorMessage(e) });
        setBusy(false);
      });
  }, [applyLive, runLive]);

  const setMode = useCallback(
    (next: ExperienceMode) => {
      chosenByHand.current = true;
      modeRef.current = next;
      setModeState(next);
      if (next === 'phone') runLive({ force: true });
      else watch.refresh();
    },
    [runLive, watch],
  );

  const value = useMemo<HealthData>(
    () => ({
      mode,
      active: activeHealth(mode, watch.live, live),
      busy: mode === 'device' ? watch.busy : busy,
      deviceAvailable: watch.available,
      refresh,
      requestAccess,
      setMode,
    }),
    [mode, live, busy, watch.live, watch.busy, watch.available, refresh, requestAccess, setMode],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useHealthData() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useHealthData must be used inside HealthDataProvider');
  return v;
}
