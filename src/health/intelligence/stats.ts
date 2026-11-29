/** Small pure helpers: robust statistics and local calendar date arithmetic. */
import type { DateBasis, DateKey } from './types';

/** Median of finite numbers. Null for an empty list, never 0. */
export function median(values: readonly number[]): number | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Median absolute deviation around the median. Unscaled. */
export function mad(values: readonly number[]): number | null {
  const m = median(values);
  if (m === null) return null;
  return median(values.map((x) => Math.abs(x - m)));
}

/** 0.6745 × (x − median) / MAD. Null when MAD is 0 or missing, so nothing is divided by zero. */
export function modifiedZScore(x: number, med: number, madValue: number | null, constant: number): number | null {
  if (madValue === null || !(madValue > 0)) return null;
  return (constant * (x - med)) / madValue;
}

const pad = (n: number) => String(n).padStart(2, '0');

const keyFromUtcParts = (d: Date): DateKey => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** The device's local calendar date of a Date. */
export function deviceDateKey(d: Date): DateKey {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Local calendar date of an instant. Uses the record's own UTC offset when it has one, so a
 * reading taken at 23:30 local time lands on that local date and not on the next UTC date.
 * Without an offset it falls back to the device's time zone and says so.
 */
export function localDateOf(iso: string, offsetSeconds: number | null): { date: DateKey; basis: DateBasis } | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  if (offsetSeconds !== null && Number.isFinite(offsetSeconds)) {
    return { date: keyFromUtcParts(new Date(ms + offsetSeconds * 1000)), basis: 'record-offset' };
  }
  return { date: deviceDateKey(new Date(ms)), basis: 'device-timezone' };
}

/** Calendar arithmetic on date keys, independent of time zones and daylight saving. */
export function addDays(key: DateKey, n: number): DateKey {
  const [y, m, d] = key.split('-').map(Number);
  return keyFromUtcParts(new Date(Date.UTC(y, m - 1, d + n)));
}

/** Inclusive list of date keys from start to end. */
export function dateRange(start: DateKey, end: DateKey): DateKey[] {
  const out: DateKey[] = [];
  for (let k = start; k <= end; k = addDays(k, 1)) out.push(k);
  return out;
}
