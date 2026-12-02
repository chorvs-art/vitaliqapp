/**
 * The paired watch, as the rest of the app sees it.
 *
 * Owns three things: whether a watch is paired, what it last reported about itself, and the
 * analysed result of the readings it sent. The polling loop runs only while the app is in the
 * foreground - a phone does not keep a radio busy for a screen nobody is looking at - and
 * stops entirely when no watch is paired.
 *
 * The token never leaves this file and the client. It is not put in React state that a screen
 * could render, and it is not logged.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import * as Device from 'expo-device';

import type { LiveResult } from '@/health/pipeline';
import { result } from '@/health/pipeline';
import { collect, EMPTY_DEVICE, failureMessage, type DeviceState } from '@/watch/device-pipeline';
import { aiRequest, discover, pair as pairDevice, type AiRoute, type LinkFailure, type LinkResult } from '@/watch/link-client';
import { WATCH_POLL_MS, watchLinkConfigured , WATCH_LINK_URL } from '@/watch/link-config';
import type { WatchHello, WatchStatus } from '@/watch/link-protocol';
import { clearPairing, loadPairing, savePairing } from '@/watch/link-store';

export type PairOutcome = { ok: true } | { ok: false; message: string };

type WatchLink = {
  /** False in a build with no device link. Every device screen hides itself on this. */
  available: boolean;
  /** True until the stored pairing has been read, so no screen offers pairing too early. */
  loading: boolean;
  paired: boolean;
  /** What the watch last said about itself: battery, wrist, firmware, revision. */
  device: WatchStatus | null;
  /** The analysed readings from the watch, or null before the first collection. */
  live: LiveResult | null;
  /** True while a collection is in flight. */
  busy: boolean;
  /** Device found at the configured address, before pairing. */
  found: WatchHello | null;
  refresh: () => void;
  pair: (code: string) => Promise<PairOutcome>;
  unpair: () => Promise<void>;
  /** An AI request through the paired rig. The token stays in this file; screens only pass data. */
  ai: (route: AiRoute, body: unknown) => Promise<LinkResult<unknown>>;
};

const Ctx = createContext<WatchLink | null>(null);

/** How this phone names itself to the watch. No account details: the watch has no business with them. */
function phoneLabel(): string {
  const name = Device.modelName?.trim();
  if (name) return name.slice(0, 40);
  return Platform.OS === 'android' ? 'Android phone' : Platform.OS === 'ios' ? 'iPhone' : 'Phone';
}

export function WatchLinkProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(watchLinkConfigured);
  const [paired, setPaired] = useState(false);
  const [state, setState] = useState<DeviceState>(EMPTY_DEVICE);
  const [found, setFound] = useState<WatchHello | null>(null);
  const [busy, setBusy] = useState(false);

  const token = useRef<string | null>(null);
  const stateRef = useRef<DeviceState>(EMPTY_DEVICE);
  const inFlight = useRef(false);
  const foreground = useRef(true);

  const apply = useCallback((next: DeviceState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const runCollect = useCallback(async () => {
    if (!token.current || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const next = await collect(token.current, stateRef.current);
      apply(next);
      // The watch told us this phone is no longer on its list: stop polling and ask to pair.
      if (next.live?.phase === 'not-paired') {
        token.current = null;
        setPaired(false);
        await clearPairing();
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [apply]);

  // Restore a pairing from the keystore, then start collecting.
  useEffect(() => {
    if (!watchLinkConfigured || !WATCH_LINK_URL) return;
    let alive = true;
    void (async () => {
      const stored = await loadPairing(WATCH_LINK_URL);
      if (!alive) return;
      if (stored) {
        token.current = stored.token;
        setPaired(true);
        apply({ ...EMPTY_DEVICE, live: result('device', 'loading') });
      }
      setLoading(false);
      if (stored) void runCollect();
    })();
    return () => {
      alive = false;
    };
  }, [apply, runCollect]);

  // Look for a watch at the configured address while none is paired, so the pairing screen
  // can say "VITALIQ Band found" instead of asking for a code into the void.
  useEffect(() => {
    if (!watchLinkConfigured || paired || loading) return;
    let alive = true;
    const look = () => {
      void discover().then((r) => {
        if (alive) setFound(r.ok ? r.value : null);
      });
    };
    look();
    const timer = setInterval(look, WATCH_POLL_MS * 2);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [paired, loading]);

  // Collect on a timer while paired and in the foreground.
  useEffect(() => {
    if (!paired) return;
    const timer = setInterval(() => {
      if (foreground.current) void runCollect();
    }, WATCH_POLL_MS);
    return () => clearInterval(timer);
  }, [paired, runCollect]);

  // Coming back to the foreground: collect at once rather than waiting out the interval.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      foreground.current = next === 'active';
      if (next === 'active' && paired) void runCollect();
    });
    return () => sub.remove();
  }, [paired, runCollect]);

  const pair = useCallback(
    async (code: string): Promise<PairOutcome> => {
      if (!WATCH_LINK_URL) return { ok: false, message: failureMessage('not-configured') };
      setBusy(true);
      try {
        const response = await pairDevice(code.trim(), phoneLabel());
        if (!response.ok) return { ok: false, message: failureMessage(response.reason as LinkFailure) };
        token.current = response.value.token;
        await savePairing({
          url: WATCH_LINK_URL,
          token: response.value.token,
          deviceName: response.value.device.name,
          pairedAt: new Date().toISOString(),
        });
        setPaired(true);
        apply({ ...EMPTY_DEVICE, device: response.value.device, live: result('device', 'loading') });
        void runCollect();
        return { ok: true };
      } finally {
        setBusy(false);
      }
    },
    [apply, runCollect],
  );

  const unpair = useCallback(async () => {
    token.current = null;
    setPaired(false);
    apply(EMPTY_DEVICE);
    await clearPairing();
  }, [apply]);

  const ai = useCallback(async (route: AiRoute, body: unknown): Promise<LinkResult<unknown>> => {
    if (!token.current) return { ok: false, reason: 'pair-required' };
    return aiRequest(token.current, route, body);
  }, []);

  const value = useMemo<WatchLink>(
    () => ({
      available: watchLinkConfigured,
      loading,
      paired,
      device: state.device,
      live: state.live,
      busy,
      found,
      refresh: () => void runCollect(),
      pair,
      unpair,
      ai,
    }),
    [loading, paired, state, busy, found, runCollect, pair, unpair, ai],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWatchLink() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWatchLink must be used inside WatchLinkProvider');
  return v;
}
