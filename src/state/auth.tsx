/**
 * Account state (FR-19).
 *
 * Two rules shape this file:
 *
 *  1. Signing in is OPTIONAL. The on-device engine works with no account and no
 *     network, and that must keep being true - a student who never signs in
 *     still gets their readings and findings. So `status` has a 'signed-out'
 *     state that is a normal, fully functional way to use the app, not an error.
 *  2. The session lives in the platform keystore, never in app state. This
 *     module holds the user id and email only; the tokens stay inside
 *     supabase-js and the SecureStore adapter (NFR-7, checklist D1).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';

import { startAuthAutoRefresh, supabase, supabaseConfigured } from '@/lib/supabase';
import { unregisterPushToken } from '@/notify/notify';

export type AuthStatus =
  /** Still reading the keystore for an existing session. */
  | 'loading'
  /** No project configured. Local-only mode; nothing can sync. */
  | 'unconfigured'
  /** Working offline-capable local mode by choice. */
  | 'signed-out'
  | 'signed-in';

type AuthState = {
  status: AuthStatus;
  userId: string | null;
  email: string | null;
  /** Last auth error, for display. Cleared on the next attempt. */
  error: string | null;
  busy: boolean;
  /** Sends a one-time code to the address. Returns true when it was sent. */
  signInWithEmail: (email: string) => Promise<boolean>;
  /** Verifies the emailed code and establishes the session. */
  verifyCode: (email: string, code: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  clearError: () => void;
};

const Ctx = createContext<AuthState | null>(null);

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

/** Basic shape check only. The server is the real validator. */
const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(supabaseConfigured ? 'loading' : 'unconfigured');
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Read any stored session once, then follow auth changes.
  useEffect(() => {
    if (!supabase) return;
    let alive = true;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!alive) return;
        setSession(data.session);
        setStatus(data.session ? 'signed-in' : 'signed-out');
      })
      .catch(() => {
        if (alive) setStatus('signed-out');
      });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setStatus(next ? 'signed-in' : 'signed-out');
    });

    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // Pause token refresh while backgrounded.
  useEffect(() => startAuthAutoRefresh(), []);

  const signInWithEmail = useCallback(async (email: string) => {
    if (!supabase) {
      setError('This build has no Supabase project configured.');
      return false;
    }
    const address = email.trim().toLowerCase();
    if (!looksLikeEmail(address)) {
      setError('That does not look like an email address.');
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      // shouldCreateUser: a student signing in for the first time is the normal
      // case, and handle_new_user() provisions their rows on insert.
      const { error: e } = await supabase.auth.signInWithOtp({
        email: address,
        options: { shouldCreateUser: true },
      });
      if (e) throw e;
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const verifyCode = useCallback(async (email: string, code: string) => {
    if (!supabase) return false;
    setBusy(true);
    setError(null);
    try {
      const { error: e } = await supabase.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token: code.replace(/\s/g, ''),
        type: 'email',
      });
      if (e) throw e;
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    setBusy(true);
    try {
      // While the session is still valid: this phone stops receiving this account's alerts.
      await unregisterPushToken();
      await supabase.auth.signOut();
    } catch {
      // A failed network sign-out still clears the local session below.
    } finally {
      setSession(null);
      setStatus('signed-out');
      setBusy(false);
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      status,
      userId: session?.user.id ?? null,
      email: session?.user.email ?? null,
      error,
      busy,
      signInWithEmail,
      verifyCode,
      signOut,
      clearError: () => setError(null),
    }),
    [status, session, error, busy, signInWithEmail, verifyCode, signOut],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
