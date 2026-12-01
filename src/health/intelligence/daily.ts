/**
 * Daily observation layer. Turns normalized readings and Health Connect daily step totals into
 * one value per stream per local calendar day.
 *
 * - A stream is one measurement basis from one source (provenance, origin package, device and,
 *   for skin temperature, measurement location). Streams are never merged.
 * - Synthetic readings never enter a stream. Manual entries and other provenance not listed in
 *   the config are excluded and counted, not dropped silently.
 * - A day with no valid reading has no observation. Nothing is filled in as 0 or interpolated.
 */
import type { DailySteps, DeviceInfo, HealthMetricKey, NormalizedReading } from '../health-data.types';
import { isSyntheticOrigin } from '../normalize';
import { INTELLIGENCE_CONFIG, type IntelligenceConfig } from './config';
import { deviceDateKey, localDateOf, median } from './stats';
import type {
  DailyAggregation,
  DailyObservation,
  DateBasis,
  DateKey,
  Exclusion,
  ExclusionReason,
  MeasurementBasis,
  ObservationStream,
  StreamProvenance,
} from './types';

export const BASIS_INFO: Record<
  MeasurementBasis,
  { metric: HealthMetricKey; label: string; unit: string; aggregation: DailyAggregation }
> = {
  resting_bpm: { metric: 'restingHeartRate', label: 'Resting heart rate', unit: 'bpm', aggregation: 'median' },
  hr_series: { metric: 'heartRate', label: 'Heart rate series', unit: 'bpm', aggregation: 'descriptive' },
  rmssd_ms: { metric: 'hrvRmssd', label: 'HRV (RMSSD)', unit: 'ms', aggregation: 'median' },
  breaths_per_min: { metric: 'respiratoryRate', label: 'Respiratory rate', unit: 'breaths/min', aggregation: 'median' },
  skin_temp_delta_c: {
    metric: 'skinTemperature',
    label: 'Skin temperature change from device baseline',
    unit: '°C delta',
    aggregation: 'median',
  },
  sleep_session_min: { metric: 'sleepSession', label: 'Sleep session length', unit: 'min', aggregation: 'sum-of-sessions' },
  sleep_asleep_min: {
    metric: 'sleepSession',
    label: 'Time asleep from sleep stages',
    unit: 'min',
    aggregation: 'sum-of-sessions',
  },
  daily_steps: { metric: 'steps', label: 'Daily steps', unit: 'steps', aggregation: 'health-connect-aggregate' },
};

const HR_NOT_ELIGIBLE =
  'Heart rate series are described only. They are recorded at any activity level, so they are not used as, or in place of, resting heart rate.';

type Entry = { date: DateKey; dateBasis: DateBasis; value: number | null; samples?: number };

type Group = {
  metric: HealthMetricKey;
  basis: MeasurementBasis;
  provenance: StreamProvenance;
  origins: Set<string>;
  device: DeviceInfo | null;
  location: string | null;
  entries: Entry[];
};

const deviceKey = (d: DeviceInfo | null) => (d ? `${d.type ?? '-'}/${d.manufacturer ?? '-'}/${d.model ?? '-'}` : 'no-device');

export type DailyBuild = { streams: ObservationStream[]; exclusions: Exclusion[] };

export function buildDailyObservations(
  readings: readonly NormalizedReading[],
  dailySteps: readonly DailySteps[] | null,
  config: IntelligenceConfig = INTELLIGENCE_CONFIG,
): DailyBuild {
  const groups = new Map<string, Group>();
  const excluded = new Map<string, Exclusion>();

  const exclude = (metric: HealthMetricKey, reason: ExclusionReason, origins: (string | null)[]) => {
    const key = `${metric}|${reason}`;
    const e = excluded.get(key) ?? { metric, reason, count: 0, origins: [] };
    e.count += 1;
    for (const o of origins) if (o && !e.origins.includes(o)) e.origins.push(o);
    excluded.set(key, e);
  };

  const push = (r: NormalizedReading, basis: MeasurementBasis, entry: Entry) => {
    const location = r.metric === 'skinTemperature' && typeof r.detail?.location === 'string' ? r.detail.location : null;
    const key = [basis, r.provenance, r.origin ?? 'no-origin', deviceKey(r.device), location ?? '-'].join('|');
    let g = groups.get(key);
    if (!g) {
      g = { metric: r.metric, basis, provenance: r.provenance, origins: new Set(), device: r.device, location, entries: [] };
      groups.set(key, g);
    }
    if (r.origin) g.origins.add(r.origin);
    g.entries.push(entry);
  };

  const inRange = (metric: HealthMetricKey, v: number) => {
    const [lo, hi] = config.plausibleRange[metric];
    return v >= lo && v <= hi;
  };

  for (const r of readings) {
    // Raw step records are never summed. Daily totals come from the Health Connect aggregate below.
    if (r.metric === 'steps') continue;

    if (r.provenance === 'synthetic' || isSyntheticOrigin(r.origin)) {
      exclude(r.metric, 'synthetic', [r.origin]);
      continue;
    }
    if (!config.baselineProvenance.includes(r.provenance)) {
      exclude(r.metric, r.provenance === 'manual' ? 'manual_entry' : 'provenance_not_allowed', [r.origin]);
      continue;
    }
    // The phone's own sensor is a steps source only (System Map). Any other metric from it is out.
    if (r.provenance === 'phone' && !config.phoneMetrics.includes(r.metric)) {
      exclude(r.metric, 'provenance_not_allowed', [r.origin]);
      continue;
    }

    // Sleep belongs to the local day the session ends on (the wake-up day).
    const at = r.metric === 'sleepSession' ? r.end : r.start;
    const local = localDateOf(at, r.zoneOffsetSeconds);
    if (!local) {
      exclude(r.metric, 'invalid_timestamp', [r.origin]);
      continue;
    }

    if (r.metric === 'heartRate') {
      const samples = typeof r.detail?.samples === 'number' ? r.detail.samples : 0;
      push(r, 'hr_series', { date: local.date, dateBasis: local.basis, value: null, samples });
      continue;
    }

    if (r.value === null) {
      exclude(r.metric, 'missing_value', [r.origin]);
      continue;
    }
    if (!inRange(r.metric, r.value)) {
      exclude(r.metric, 'implausible_value', [r.origin]);
      continue;
    }

    if (r.metric === 'sleepSession') {
      push(r, 'sleep_session_min', { date: local.date, dateBasis: local.basis, value: r.value });
      // Asleep time only exists when the session has stages. A session without stages makes that
      // day's asleep total unknown rather than smaller.
      const asleep = r.detail?.stagesPresent === true && typeof r.detail.asleepMinutes === 'number' ? r.detail.asleepMinutes : null;
      push(r, 'sleep_asleep_min', { date: local.date, dateBasis: local.basis, value: asleep });
      continue;
    }

    const basis: MeasurementBasis =
      r.metric === 'restingHeartRate'
        ? 'resting_bpm'
        : r.metric === 'hrvRmssd'
          ? 'rmssd_ms'
          : r.metric === 'respiratoryRate'
            ? 'breaths_per_min'
            : 'skin_temp_delta_c';
    push(r, basis, { date: local.date, dateBasis: local.basis, value: r.value });
  }

  const streams: ObservationStream[] = [];
  for (const [id, g] of groups) {
    // A stream of sessions that never had stages has no asleep time at all; it is not a stream.
    if (g.basis === 'sleep_asleep_min' && g.entries.every((e) => e.value === null)) continue;
    const info = BASIS_INFO[g.basis];
    streams.push({
      id,
      metric: g.metric,
      basis: g.basis,
      label: info.label,
      unit: info.unit,
      provenance: g.provenance,
      origins: [...g.origins],
      device: g.device,
      location: g.location,
      baselineEligible: g.basis !== 'hr_series',
      ineligibleReason: g.basis === 'hr_series' ? HR_NOT_ELIGIBLE : null,
      days: aggregateDays(g.basis, g.entries),
    });
  }

  const steps = stepsStream(dailySteps, config, exclude);
  if (steps) streams.push(steps);

  return { streams, exclusions: [...excluded.values()] };
}

function aggregateDays(basis: MeasurementBasis, entries: Entry[]): DailyObservation[] {
  const byDate = new Map<DateKey, Entry[]>();
  for (const e of entries) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  const days: DailyObservation[] = [];
  for (const [date, es] of byDate) {
    const dateBasis = [...new Set(es.map((e) => e.dateBasis))];
    const base = { date, readingCount: es.length, aggregation: BASIS_INFO[basis].aggregation, dateBasis };
    if (basis === 'hr_series') {
      const samples = es.reduce((n, e) => n + (e.samples ?? 0), 0);
      days.push({ ...base, value: null, detail: { series: es.length, samples } });
    } else if (basis === 'sleep_session_min' || basis === 'sleep_asleep_min') {
      const missing = es.filter((e) => e.value === null).length;
      const value = missing ? null : es.reduce((n, e) => n + (e.value ?? 0), 0);
      days.push({ ...base, value, detail: { sessions: es.length, sessionsWithoutStages: basis === 'sleep_asleep_min' ? missing : null } });
    } else {
      days.push({ ...base, value: median(es.map((e) => e.value).filter((v): v is number => v !== null)) });
    }
  }
  return days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * Daily steps straight from the Health Connect aggregate, one value per local day. A day whose
 * aggregate includes a synthetic origin is excluded as a whole, because the aggregate cannot be
 * split back into sources. Partial days (the first and last day of the read window) are skipped.
 */
function stepsStream(
  dailySteps: readonly DailySteps[] | null,
  config: IntelligenceConfig,
  exclude: (metric: HealthMetricKey, reason: ExclusionReason, origins: (string | null)[]) => void,
): ObservationStream | null {
  if (!dailySteps) return null;
  const origins = new Set<string>();
  const days: DailyObservation[] = [];
  for (const d of dailySteps) {
    if (d.count === null) continue;
    const start = new Date(d.dayStart);
    const end = new Date(d.dayEnd);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
      exclude('steps', 'invalid_timestamp', d.origins);
      continue;
    }
    const startsAtMidnight = start.getHours() === 0 && start.getMinutes() === 0;
    const endsAtMidnight = end.getHours() === 0 && end.getMinutes() === 0;
    if (!startsAtMidnight || !endsAtMidnight) continue;
    if (d.origins.some(isSyntheticOrigin)) {
      exclude('steps', 'synthetic_in_daily_aggregate', d.origins);
      continue;
    }
    const [lo, hi] = config.plausibleRange.steps;
    if (d.count < lo || d.count > hi) {
      exclude('steps', 'implausible_value', d.origins);
      continue;
    }
    for (const o of d.origins) origins.add(o);
    days.push({
      date: deviceDateKey(start),
      value: d.count,
      readingCount: 1,
      aggregation: 'health-connect-aggregate',
      dateBasis: ['aggregate-local-day'],
    });
  }
  days.sort((a, b) => (a.date < b.date ? -1 : 1));
  const provenance: StreamProvenance = 'aggregate';
  return {
    id: 'daily_steps|aggregate',
    metric: 'steps',
    basis: 'daily_steps',
    label: BASIS_INFO.daily_steps.label,
    unit: BASIS_INFO.daily_steps.unit,
    provenance,
    origins: [...origins],
    device: null,
    location: null,
    baselineEligible: true,
    ineligibleReason: null,
    days,
  };
}

