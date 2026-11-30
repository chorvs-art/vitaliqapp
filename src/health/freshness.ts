/**
 * How current the readings on screen are (FR-23, NFR-4, NFR-25).
 *
 * A successful read is not the same as current data: Health Connect can return a 30-day window
 * whose newest record is days old because a watch stopped syncing. This says, per source app,
 * when its newest reading ended, names the sources that have gone quiet, and flags the whole
 * picture as out of date when even the newest reading is old. Synthetic test data is ignored: it
 * never counts as a source being current.
 *
 * Pure; the Node self-tests load it.
 */
import type { HealthReadReport } from './health-data.types';

/** A source with nothing newer than this is named as quiet. */
export const QUIET_AFTER_MS = 48 * 3_600_000;
/** When the newest reading of all is older than this, the screen says it is not current. */
export const STALE_AFTER_MS = 36 * 3_600_000;

export type SourceFreshness = { origin: string; newest: string; quiet: boolean };

export type Freshness = {
  /** End time of the newest non-synthetic reading, or null when there is none. */
  newest: string | null;
  stale: boolean;
  sources: SourceFreshness[];
  /** Plain-language summary for the status card. */
  text: string;
};

function ago(ms: number): string {
  const hours = Math.round(ms / 3_600_000);
  if (hours < 1) return 'less than an hour ago';
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function readingFreshness(read: HealthReadReport, now: Date): Freshness {
  const newestBy = new Map<string, number>();
  for (const m of Object.values(read.metrics)) {
    for (const r of m.readings) {
      if (r.provenance === 'synthetic') continue;
      const t = Date.parse(r.end);
      if (!Number.isFinite(t)) continue;
      const key = r.origin ?? 'an unnamed app';
      newestBy.set(key, Math.max(newestBy.get(key) ?? -Infinity, t));
    }
  }
  const sources = [...newestBy.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([origin, t]) => ({ origin, newest: new Date(t).toISOString(), quiet: now.getTime() - t > QUIET_AFTER_MS }));
  if (!sources.length) {
    return { newest: null, stale: true, sources, text: 'No readings from a source in the last 30 days.' };
  }
  const newestMs = Date.parse(sources[0].newest);
  const stale = now.getTime() - newestMs > STALE_AFTER_MS;
  const quiet = sources.filter((s) => s.quiet).map((s) => s.origin);
  const parts = [
    stale
      ? `Your newest reading is from ${ago(now.getTime() - newestMs)}, so what you see is not current.`
      : `Newest reading ${ago(now.getTime() - newestMs)}.`,
  ];
  if (quiet.length && !stale) parts.push(`No new readings from ${quiet.join(', ')} for over 2 days.`);
  return { newest: sources[0].newest, stale, sources, text: parts.join(' ') };
}
