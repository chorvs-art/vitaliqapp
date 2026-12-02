/**
 * Turns what the watch sent into the same HealthReadReport a Health Connect read produces.
 *
 * This is the whole point of the device transport. The readings do not get their own screens,
 * their own formatting or their own thresholds: they are assembled into the app's existing
 * read shape and handed to `analyzeReadReport` and `interpret`, exactly as records read off
 * this phone would be. Everything downstream - baselines, deviations, co-occurrences, the
 * wording of every finding - is computed by the same code either way.
 *
 * Nothing is invented here. A metric the watch sent no readings for is reported `no-data`,
 * not filled in, and the daily step totals are passed through as the watch counted them
 * rather than re-totalled from the individual records.
 */
import { WINDOW_DAYS, type DailySteps, type HealthMetricKey, type HealthReadReport, type MetricReadResult, type NormalizedReading, type PermissionReport, type PermissionState } from '@/health/health-data.types';
import { HEALTH_METRICS } from '@/health/health-data.types';
import { emptyResult, summarize } from '@/health/normalize';

import type { WatchSync } from './link-protocol';

/**
 * A paired watch is a granted source for everything it sends and nothing it does not.
 *
 * The app's permission model exists for Health Connect, where the person grants record types
 * one at a time. A watch paired by entering its code granted the lot in one action, so every
 * metric it actually sent readings for reports `granted`, and a metric it sent nothing for
 * reports `not-granted` - which is what makes the Metrics screen say "this device does not
 * record that" rather than "you denied it".
 */
export function permissionsFromWatch(readings: readonly NormalizedReading[], checkedAt: string): PermissionReport {
  const present = new Set(readings.map((r) => r.metric));
  const states = Object.fromEntries(
    HEALTH_METRICS.map((metric) => [metric, present.has(metric) ? 'granted' : 'not-granted']),
  ) as Record<HealthMetricKey, PermissionState>;
  return { states, error: null, checkedAt };
}

function dailyStepsFrom(sync: WatchSync): DailySteps[] | null {
  if (!sync.dailySteps.length) return null;
  return sync.dailySteps.map((day) => ({
    dayStart: day.dayStart,
    dayEnd: day.dayEnd,
    count: day.count,
    origins: day.origins,
  }));
}

/** The window the readings actually cover, from the readings themselves. */
function windowOf(readings: readonly NormalizedReading[], readAt: string): { start: string; end: string } {
  if (!readings.length) {
    const end = Date.parse(readAt);
    return { start: new Date(end - WINDOW_DAYS * 86400000).toISOString(), end: readAt };
  }
  let earliest = Number.POSITIVE_INFINITY;
  let latest = Number.NEGATIVE_INFINITY;
  for (const reading of readings) {
    const start = Date.parse(reading.start);
    const end = Date.parse(reading.end);
    if (Number.isFinite(start) && start < earliest) earliest = start;
    if (Number.isFinite(end) && end > latest) latest = end;
  }
  return {
    start: new Date(earliest).toISOString(),
    end: new Date(Math.max(latest, Date.parse(readAt))).toISOString(),
  };
}

export function readReportFromWatch(sync: WatchSync, readAt: string = new Date().toISOString()): HealthReadReport {
  const byMetric = new Map<HealthMetricKey, NormalizedReading[]>();
  for (const reading of sync.readings) {
    const bucket = byMetric.get(reading.metric);
    if (bucket) bucket.push(reading);
    else byMetric.set(reading.metric, [reading]);
  }

  const metrics = Object.fromEntries(
    HEALTH_METRICS.map((metric) => {
      const readings = byMetric.get(metric);
      if (!readings?.length) return [metric, emptyResult(metric, 'no-data')];
      // recordCount is the number of records the source held, which for a watch is one per
      // reading: it has already split them the way Health Connect would.
      return [metric, summarize(metric, readings, readings.length, false)];
    }),
  ) as Record<HealthMetricKey, MetricReadResult>;

  return {
    window: windowOf(sync.readings, readAt),
    metrics,
    dailySteps: dailyStepsFrom(sync),
    dailyStepsError: null,
    readAt,
  };
}
