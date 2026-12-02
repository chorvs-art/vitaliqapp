/**
 * Small JSON blobs that must survive an app restart.
 *
 * This sits on the same chunked SecureStore adapter the auth session uses.
 * Preferences are not secrets, so the keystore is not strictly needed for them -
 * but it is already wired, it works on every platform the app targets, and it
 * avoids adding a second storage dependency (and a second native module) for a
 * few hundred bytes.
 *
 * Health readings are deliberately NOT stored here. They are large, they are
 * the most sensitive data in the app, and the engine re-reads them from Health
 * Connect on launch anyway.
 */
import { secureStorage } from './secure-store';

export async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await secureStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return fallback;
    // Merge over the fallback so a stored blob written by an older build that
    // lacks a newly added key still produces a complete object.
    return { ...fallback, ...(parsed as Partial<T>) };
  } catch {
    // Corrupt or unreadable: fall back rather than crash on launch.
    return fallback;
  }
}

export async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await secureStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A failed preference write must never break the screen the user is on.
  }
}

export async function removeKey(key: string): Promise<void> {
  try {
    await secureStorage.removeItem(key);
  } catch {
    // ignored
  }
}

export const STORE_KEYS = {
  preferences: 'vitaliq.preferences.v1',
  profile: 'vitaliq.profile.v1',
} as const;
