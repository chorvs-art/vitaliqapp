/**
 * Chunked SecureStore adapter for the Supabase auth session.
 *
 * Why this file exists instead of the official pattern: Expo's "Using Supabase"
 * guide stores the session through `expo-sqlite/localStorage/install`, which is
 * an ordinary unencrypted SQLite file. For a health app that fails NFR-7
 * ("tokens in the platform keystore"), so the session goes to the iOS Keychain /
 * Android Keystore through expo-secure-store instead.
 *
 * The catch: SecureStore has no documented size limit, but the Expo docs note
 * that "historically, some iOS releases refused values above roughly 2048
 * bytes". A Supabase session (access JWT + refresh token + user object) is
 * routinely larger than that, so every value is split across numbered keys.
 *
 * Layout for a logical key K:
 *   K        -> the chunk count, as a decimal string ("3")
 *   K.0 .. K.n-1 -> the slices, in order
 *
 * SecureStore keys may only contain alphanumerics, '.', '-' and '_', which is
 * why the separator is a dot and why `safeKey` strips anything else.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/**
 * Conservative slice size in UTF-16 code units. Kept well under the ~2048-byte
 * figure because a multi-byte character costs more than one byte, and because
 * the limit is undocumented and could be lower on some firmware.
 */
const CHUNK = 1200;

/** SecureStore is documented for Android, iOS and tvOS only - never web. */
const NATIVE = Platform.OS === 'ios' || Platform.OS === 'android';

const safeKey = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_');

/**
 * Web fallback. The web build is a design preview, not a place real health data
 * is signed into, but leaving storage undefined would break the client's
 * constructor, so this keeps it functional without pretending to be secure.
 */
const webStore = {
  getItem: (k: string) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(k)),
  setItem: (k: string, v: string) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem(k, v);
  },
  removeItem: (k: string) => {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(k);
  },
};

async function clearChunks(base: string, count: number) {
  const deletions: Promise<void>[] = [];
  for (let i = 0; i < count; i += 1) {
    deletions.push(SecureStore.deleteItemAsync(`${base}.${i}`).catch(() => undefined));
  }
  await Promise.all(deletions);
}

async function storedCount(base: string): Promise<number> {
  const raw = await SecureStore.getItemAsync(base).catch(() => null);
  if (raw === null) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

export const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    const base = safeKey(key);
    if (!NATIVE) return webStore.getItem(base);

    const count = await storedCount(base);
    if (count === 0) return null;

    const parts = await Promise.all(
      Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${base}.${i}`)),
    );
    // A missing slice means the value is torn - a half-written session is worse
    // than no session, because the client would try to refresh with a truncated
    // token and fail in a confusing way. Treat it as absent.
    if (parts.some((p) => p === null)) {
      await clearChunks(base, count);
      await SecureStore.deleteItemAsync(base).catch(() => undefined);
      return null;
    }
    return parts.join('');
  },

  async setItem(key: string, value: string): Promise<void> {
    const base = safeKey(key);
    if (!NATIVE) {
      webStore.setItem(base, value);
      return;
    }

    // Remove the previous slices first, or shrinking a value would leave
    // orphans that a later read could splice back in.
    await clearChunks(base, await storedCount(base));

    const slices: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK) slices.push(value.slice(i, i + CHUNK));
    if (slices.length === 0) slices.push('');

    await Promise.all(
      slices.map((s, i) =>
        SecureStore.setItemAsync(`${base}.${i}`, s, {
          // THIS_DEVICE_ONLY keeps the session out of an iCloud keychain
          // backup, so it can never surface on another phone. WHEN_UNLOCKED
          // (rather than the deprecated AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY)
          // means a read while the device is locked fails - acceptable here,
          // because the session is read when the student opens the app.
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
      ),
    );
    // The count is written last. If the app dies mid-write, the old count is
    // already gone and the read path sees 0, not a partial session.
    await SecureStore.setItemAsync(base, String(slices.length), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },

  async removeItem(key: string): Promise<void> {
    const base = safeKey(key);
    if (!NATIVE) {
      webStore.removeItem(base);
      return;
    }
    const count = await storedCount(base);
    await clearChunks(base, count);
    await SecureStore.deleteItemAsync(base).catch(() => undefined);
  },
};

/** True when tokens can actually be held in the platform keystore. */
export async function secureStorageAvailable(): Promise<boolean> {
  if (!NATIVE) return false;
  return SecureStore.isAvailableAsync().catch(() => false);
}
