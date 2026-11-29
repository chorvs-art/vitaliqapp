/**
 * Deterministic synthetic fixtures for algorithm self-tests ONLY.
 *
 * These are hand-made inputs for the pure functions. They are never read from or written to
 * Health Connect and are imported only by self-test.ts, never by the real-user pipeline
 * (analyzeReadReport). Their origins use the reserved "test.vitaliq.fixture" prefix.
 */
import type { DailySteps, DeviceInfo, HealthMetricKey, NormalizedReading, Provenance } from '../health-data.types';
import { HEALTH_METRIC_INFO } from '../health-data.types';
import { addDays } from './stats';
import type { DateKey } from './types';

/** Fixed "today" for every fixture. Evaluation days are 06-27..06-29, baseline 06-06..06-26. */
export const FIXTURE_TODAY: DateKey = '2026-06-30';
export const FIXTURE_ORIGIN = 'test.vitaliq.fixture.wearable';
export const FIXTURE_WATCH: DeviceInfo = { type: 1, typeLabel: 'Watch', manufacturer: 'FixtureCo', model: 'Fixture Watch' };

/** First baseline day: today − 3 evaluation days − 21 baseline days. */
export const FIRST_DAY = addDays(FIXTURE_TODAY, -24);

export type FixtureOptions = {
  hour?: number;
  minute?: number;
  /** UTC offset of the reading in seconds. Default +2 h. */
  offset?: number | null;
  origin?: string;
  provenance?: Provenance;
  device?: DeviceInfo | null;
  recordingMethod?: number;
  detail?: NormalizedReading['detail'];
  durationMinutes?: number;
};

/** Instant of a local wall-clock time on a local date at a fixed UTC offset. */
function instant(date: DateKey, hour: number, minute: number, offset: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hour, minute) - offset * 1000).toISOString();
}

export function reading(metric: HealthMetricKey, date: DateKey, value: number | null, o: FixtureOptions = {}): NormalizedReading {
  const offset = o.offset === undefined ? 7200 : o.offset;
  const endAt = instant(date, o.hour ?? 7, o.minute ?? 0, offset ?? 0);
  const startAt = o.durationMinutes ? new Date(Date.parse(endAt) - o.durationMinutes * 60000).toISOString() : endAt;
  const method = o.recordingMethod ?? 2;
  return {
    metric,
    value,
    unit: HEALTH_METRIC_INFO[metric].unit,
    start: startAt,
    end: endAt,
    zoneOffsetSeconds: offset,
    origin: o.origin ?? FIXTURE_ORIGIN,
    device: o.device === undefined ? FIXTURE_WATCH : o.device,
    recordingMethod: method,
    recordingMethodLabel: method === 3 ? 'Manual entry' : 'Automatically recorded',
    provenance: o.provenance ?? 'wearable',
    detail: o.detail,
  };
}

/**
 * One reading per day starting at FIRST_DAY. `values` has up to 24 entries: 21 baseline days
 * then 3 evaluation days. A null entry means no reading that day (missing, not zero).
 */
export function series(metric: HealthMetricKey, values: readonly (number | null)[], o: FixtureOptions = {}): NormalizedReading[] {
  const out: NormalizedReading[] = [];
  values.forEach((v, i) => {
    if (v !== null) out.push(reading(metric, addDays(FIRST_DAY, i), v, o));
  });
  return out;
}

/** 21 baseline values with median 55 and MAD 1. */
export const RHR_BASELINE = [55, 56, 54, 57, 55, 53, 56, 58, 54, 55, 57, 56, 54, 55, 53, 56, 57, 55, 54, 56, 55];

/** 21 baseline values with median 50 and MAD 2. */
export const HRV_BASELINE = [50, 52, 48, 51, 49, 53, 47, 50, 52, 48, 50, 54, 46, 50, 51, 49, 52, 48, 50, 53, 47];

/** Health Connect style daily step totals for local days, built at device-local midnights like the real reader. */
export function dailySteps(values: readonly (number | null)[], origins: string[] = [FIXTURE_ORIGIN]): DailySteps[] {
  return values.map((count, i) => {
    const [y, m, d] = addDays(FIRST_DAY, i).split('-').map(Number);
    const start = new Date(y, m - 1, d);
    const end = new Date(y, m - 1, d + 1);
    return { dayStart: start.toISOString(), dayEnd: end.toISOString(), count, origins: count === null ? [] : origins };
  });
}
