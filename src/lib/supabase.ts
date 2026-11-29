/**
 * The Supabase client.
 *
 * Architecture (decided with the team): the on-device engine in src/health/
 * stays the computer of record. Supabase is a sync, history and sharing STORE.
 * Nothing in this file or below it recomputes a baseline, a finding or an
 * interpretation - those arrive already computed from the Task 03/04 engines
 * and are written as they are.
 *
 * Keys: only the publishable (anon) key is here, and it ships in the bundle by
 * design. RLS is the protection, not key secrecy (checklist D2, NFR-6). A
 * service-role key must never be imported into this app.
 */
import { AppState, Platform } from 'react-native';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { secureStorage } from './secure-store';
import type { Database } from './database.types';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

/**
 * True when the app has been given a project to talk to. The app must stay
 * fully usable without one: the whole point of the on-device engine is that a
 * student gets their readings with no account and no network, so a missing
 * config degrades to local-only rather than crashing on import (NFR-25).
 */
export const supabaseConfigured = Boolean(url && publishableKey);

function build(): SupabaseClient<Database> | null {
  if (!url || !publishableKey) return null;

  return createClient<Database>(url, publishableKey, {
    auth: {
      storage: secureStorage,
      autoRefreshToken: true,
      persistSession: true,
      // Native has no URL to read a session back from. On web a magic link
      // returns through the address bar, so detection has to be on there.
      detectSessionInUrl: Platform.OS === 'web',
      flowType: 'pkce',
    },
    global: {
      headers: { 'x-vitaliq-client': `${Platform.OS}` },
    },
  });
}

const client = build();

/**
 * Throws if the project is not configured. Call this from code that genuinely
 * needs the network; use `supabaseConfigured` to branch in UI instead of
 * letting this throw into a render.
 */
export function requireSupabase(): SupabaseClient<Database> {
  if (!client) {
    throw new Error(
      'Supabase is not configured. Copy .env.example to .env and set ' +
        'EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.',
    );
  }
  return client;
}

/** Null when unconfigured, so callers can degrade instead of throwing. */
export const supabase = client;

/**
 * Supabase refreshes the access token on a timer. That timer must not run while
 * the app is backgrounded, or the first foreground tick fires a burst of
 * refreshes. Expo's Supabase guide wires this to AppState; this is that, guarded
 * so it is harmless when unconfigured or on web.
 */
export function startAuthAutoRefresh(): () => void {
  if (!client || Platform.OS === 'web') return () => undefined;

  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') client.auth.startAutoRefresh();
    else client.auth.stopAutoRefresh();
  });
  // AppState does not fire for the state the app is already in.
  if (AppState.currentState === 'active') client.auth.startAutoRefresh();

  return () => {
    sub.remove();
    client.auth.stopAutoRefresh();
  };
}
