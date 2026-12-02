/**
 * Where the paired watch is reached, and whether this build can reach one at all.
 *
 * The VITALIQ Band talks to the phone over the local network rather than Bluetooth, so the
 * app needs its address. It comes from EXPO_PUBLIC_VITALIQ_WATCH_LINK_URL, which Expo inlines
 * at build time.
 *
 * Leaving it unset removes the device transport from the build entirely: `watchLinkConfigured`
 * is false, no screen offers pairing, and the app falls back to Health Connect. That is the
 * point of the gate - a shipped build cannot be pointed at a device source after the fact, and
 * cannot present readings that did not come from the person's own phone.
 *
 * It must only ever hold a URL. Everything prefixed EXPO_PUBLIC_ is readable by anyone who
 * downloads the app, so no token belongs here; the pairing token is obtained at runtime and
 * kept in the platform keystore (link-store.ts).
 */

function normalise(raw: string | undefined): string | null {
  const value = raw?.trim().replace(/\/+$/, '') ?? '';
  return /^https?:\/\/[^\s/]+/i.test(value) ? value : null;
}

// Read as a static property access so Expo can inline it at build time.
export const WATCH_LINK_URL: string | null = normalise(process.env.EXPO_PUBLIC_VITALIQ_WATCH_LINK_URL);

export const watchLinkConfigured = WATCH_LINK_URL !== null;

/** How often a paired watch is asked whether it has new readings. */
export const WATCH_POLL_MS = 4000;

/** A link request that has not answered in this long is treated as out of range. */
export const WATCH_TIMEOUT_MS = 6000;

/** An AI request is a language-model call behind the rig, so it gets far longer than a watch poll. */
export const AI_TIMEOUT_MS = 30000;
