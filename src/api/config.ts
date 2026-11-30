/**
 * Base URL of the VITALIQ FastAPI backend, for the development connectivity probe only.
 *
 * Set EXPO_PUBLIC_VITALIQ_API_URL to the backend origin, for example http://10.0.2.2:8000 on the
 * Android emulator, or http://localhost:8000 after `adb reverse tcp:8000 tcp:8000`. Expo inlines
 * EXPO_PUBLIC_* values into the bundle, so this must only ever hold a URL, never a secret.
 *
 * Unset, empty or not an http(s) URL: the probe is disabled. Health-data sync does not use this;
 * it stays disabled (src/sync/health-sync-policy.ts).
 */

function normalise(raw: string | undefined): string | null {
  const value = raw?.trim().replace(/\/+$/, '') ?? '';
  return /^https?:\/\/[^\s/]+/i.test(value) ? value : null;
}

// Read with a static property access so Expo can inline it at build time.
export const API_BASE_URL: string | null = normalise(process.env.EXPO_PUBLIC_VITALIQ_API_URL);

export const apiConfigured = API_BASE_URL !== null;
