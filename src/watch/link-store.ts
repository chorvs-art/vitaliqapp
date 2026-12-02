/**
 * Where the pairing token lives between launches.
 *
 * The token lets whoever holds it read the watch's measurements, so it goes in the platform
 * keystore alongside the auth session, never in a plain JSON file (NFR-7). It is kept with the
 * address it was issued for: a token means nothing to a different watch, and silently reusing
 * one against another address would be the kind of bug that only shows up on stage.
 */
import { readJson, removeKey, writeJson } from '@/lib/local-store';

const KEY = 'vitaliq.watch.link.v1';

export type StoredPairing = {
  /** Base URL the token was issued by. A change here invalidates the token. */
  url: string;
  token: string;
  /** Name the watch gave itself when it was paired, for the screen before the first sync. */
  deviceName: string;
  pairedAt: string;
};

const EMPTY: { pairing: StoredPairing | null } = { pairing: null };

export async function loadPairing(url: string): Promise<StoredPairing | null> {
  const { pairing } = await readJson(KEY, EMPTY);
  if (!pairing || typeof pairing.token !== 'string' || pairing.url !== url) return null;
  return pairing;
}

export async function savePairing(pairing: StoredPairing): Promise<void> {
  await writeJson(KEY, { pairing });
}

export async function clearPairing(): Promise<void> {
  await removeKey(KEY);
}
