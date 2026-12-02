/**
 * What each watch face shows, worked out from the readings the watch actually sent.
 *
 * The phone draws the watch from its own copy of the data rather than asking the watch what
 * to render. That is the only way the two can be checked against each other: if the wrist and
 * this screen disagree, the collection is stale, and the freshness line says so.
 *
 * Every value here is the latest observation of a stream, or null. Nothing is averaged,
 * carried forward from an earlier day, or substituted when a stream is missing.
 */
import type { HealthMetricKey } from '@/health/health-data.types';
import type { IntelligenceReport } from '@/health/intelligence/types';
import type { LiveResult } from '@/health/pipeline';

export type FaceModel = {
  /** Latest observed value per metric, or null where the watch sent none. */
  latest: Partial<Record<HealthMetricKey, number>>;
  /** The personal median per metric, where a baseline has formed. */
  median: Partial<Record<HealthMetricKey, number>>;
  /** Metrics the engine flagged on the most recent evaluated day, strongest first. */
  moved: { metric: HealthMetricKey; delta: number }[];
  /** Heart-rate samples the watch reported for the latest day, and its last sample. */
  heart: { samples: number; lastBpm: number | null };
  /** True when the watch is sending nothing because it is not being worn. */
  idle: boolean;
};

const EMPTY: FaceModel = { latest: {}, median: {}, moved: [], heart: { samples: 0, lastBpm: null }, idle: false };

function heartDetail(analysis: IntelligenceReport): FaceModel['heart'] {
  const stream = analysis.streams.find((a) => a.stream.basis === 'hr_series');
  const day = stream?.stream.days[stream.stream.days.length - 1];
  const samples = typeof day?.detail?.samples === 'number' ? day.detail.samples : 0;
  const last = typeof day?.detail?.lastSampleBpm === 'number' ? day.detail.lastSampleBpm : null;
  return { samples, lastBpm: last };
}

export function faceModel(live: LiveResult | null): FaceModel {
  if (!live) return EMPTY;
  if (live.phase === 'not-worn') return { ...EMPTY, idle: true };

  const analysis = live.analysis;
  if (!analysis) return EMPTY;

  const latest: FaceModel['latest'] = {};
  const median: FaceModel['median'] = {};
  // A metric can arrive on more than one stream, for instance two apps writing steps. The most
  // recently observed one wins; they are never added together or averaged.
  const latestDate: Partial<Record<HealthMetricKey, string>> = {};

  for (const { stream, baseline } of analysis.streams) {
    if (stream.basis === 'hr_series') continue;
    const observed = stream.days.filter((d) => d.value !== null);
    const last = observed[observed.length - 1];
    if (last && (latestDate[stream.metric] === undefined || last.date > latestDate[stream.metric]!)) {
      latest[stream.metric] = last.value as number;
      latestDate[stream.metric] = last.date;
      if (baseline.median !== null) median[stream.metric] = baseline.median;
    }
  }

  // The engine's own deviations on the last evaluated day, with the engine's own difference,
  // so the face and the findings cannot disagree about how far something moved.
  const lastDay = analysis.evaluationDates[analysis.evaluationDates.length - 1];
  const moved = analysis.deviations
    .filter((d) => d.date === lastDay)
    .map((d) => ({ metric: d.metric, delta: d.difference }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return { latest, median, moved, heart: heartDetail(analysis), idle: false };
}
