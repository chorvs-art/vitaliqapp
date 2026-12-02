/**
 * Pure view models for the main screens. Every value comes from an IntelligenceReport
 * (Task 03) and is formatted with the Task 04 valueText helper. Nothing is estimated, filled in
 * or borrowed from sample data. Kept free of React so it can be tested in Node.
 */
import { INTELLIGENCE_CONFIG } from './intelligence/config';
import type { BaselineStatus, DateKey, IntelligenceReport, MeasurementBasis } from './intelligence/types';
import { valueText } from './interpretation/interpret';
import type { HealthMetricKey } from './health-data.types';
import type { ExperienceMode, LiveResult } from './pipeline';

export type MetricRowModel = {
  streamId: string;
  metric: HealthMetricKey;
  basis: MeasurementBasis;
  label: string;
  /** Most recent day with a value, or null when the stream has none. */
  latest: { date: DateKey; text: string } | null;
  baselineStatus: BaselineStatus;
  baselineText: string;
  sourceText: string;
  descriptiveOnly: boolean;
  /** Up to the last 7 observed daily values, oldest first. Missing days are left out, not zeroed. */
  trend: number[];
};

const PROVENANCE: Record<string, string> = {
  wearable: 'Wearable',
  unknown: 'Unknown source',
  manual: 'Manual entry',
  synthetic: 'Synthetic',
  aggregate: 'Health Connect daily total',
};

export function metricRows(analysis: IntelligenceReport): MetricRowModel[] {
  return analysis.streams.map(({ stream, baseline }) => {
    const valued = stream.days.filter((d) => d.value !== null);
    const last = stream.days[stream.days.length - 1];
    let latest: MetricRowModel['latest'] = null;
    if (stream.basis === 'hr_series') {
      if (last) latest = { date: last.date, text: `${last.detail?.series ?? 0} series · ${last.detail?.samples ?? 0} samples` };
    } else if (valued.length) {
      const d = valued[valued.length - 1];
      latest = { date: d.date, text: valueText(stream.basis, d.value as number) };
    }
    let baselineText: string;
    switch (baseline.status) {
      case 'baseline_ready':
        baselineText = `Personal median ${valueText(stream.basis, baseline.median as number)} from ${baseline.validDays} days`;
        break;
      case 'unscorable_baseline':
        baselineText = `Median ${valueText(stream.basis, baseline.median as number)}; too little variation to score deviations`;
        break;
      case 'insufficient_data':
        baselineText = `No personal baseline yet: ${baseline.validDays} of ${baseline.requiredDays} days needed`;
        break;
      default:
        baselineText = 'Descriptive only; no personal baseline is formed';
    }
    const source = [PROVENANCE[stream.provenance] ?? stream.provenance, stream.device?.model ?? stream.device?.manufacturer ?? null, stream.location]
      .filter(Boolean)
      .join(' · ');
    return {
      streamId: stream.id,
      metric: stream.metric,
      basis: stream.basis,
      label: stream.label,
      latest,
      baselineStatus: baseline.status,
      baselineText,
      sourceText: source,
      descriptiveOnly: !stream.baselineEligible,
      trend: valued.slice(-7).map((d) => d.value as number),
    };
  });
}

/** Where the readings on screen came from. Stated plainly, because the two sources differ. */
export function experienceLabel(mode: ExperienceMode): string {
  return mode === 'device' ? 'VITALIQ Band' : 'Health Connect on this phone';
}

/** Honest status text for each live phase. */
export function livePhaseMessage(live: LiveResult | null): { title: string; body: string } {
  const c = INTELLIGENCE_CONFIG;
  if (!live || live.phase === 'idle' || live.phase === 'loading') {
    return { title: 'Reading Health Connect…', body: 'Checking availability and read access on this phone.' };
  }
  const detail = live.error ? ` (${live.error})` : '';
  if (live.source === 'device') {
    switch (live.phase) {
      case 'not-paired':
        return { title: 'No watch paired', body: 'Pair your VITALIQ Band to start collecting readings from your wrist.' };
      case 'out-of-range':
        return {
          title: 'Watch out of range',
          body: 'The watch did not answer. Readings below are the last ones it sent; nothing has been filled in since.',
        };
      case 'not-worn':
        return {
          title: 'Watch is off your wrist',
          body: 'Nothing is being measured while the watch is not worn. No readings are shown in their place.',
        };
      case 'no-data':
        return { title: 'No measurements yet', body: 'The watch is paired but has not sent any eligible measurements.' };
      case 'error':
        return { title: 'Readings could not be collected', body: `The last attempt failed${detail}. Nothing from it is shown.` };
      default:
        break;
    }
  }
  switch (live.phase) {
    case 'unsupported':
      return { title: 'Connected data not available here', body: 'Connected health data is only available on Android, through Health Connect.' };
    case 'unavailable':
      return {
        title: 'Health Connect unavailable',
        body: `Connected health data cannot currently be retrieved: Health Connect reports "${live.status?.sdkStatusLabel ?? 'unknown'}".${detail}`,
      };
    case 'permission-required':
      return {
        title: 'Read access needed',
        body: 'VITALIQ has no read access to Health Connect yet. Nothing is read until you grant it, and you can grant some record types and not others.',
      };
    case 'no-data':
      return {
        title: 'No eligible measurements',
        body: 'Read access is granted, but no eligible measurements were found in the last 30 days. Nothing is shown in their place.',
      };
    case 'insufficient-history':
      return {
        title: 'Personal baseline not established yet',
        body: `A personal baseline needs at least ${c.minBaselineDays} days with valid observations within the ${c.baselineDays} completed days before the last ${c.evaluationDays} days. Until then no deviations are scored.`,
      };
    case 'error':
      return { title: 'Health data could not be read', body: `The last attempt failed${detail}. Nothing from it is shown.` };
    default:
      return {
        title: 'Compared with your personal baseline',
        body:
          live.source === 'device'
            ? 'Values and findings below come from your VITALIQ Band, analysed on this phone.'
            : 'Values and findings below come from your Health Connect records, analysed on this phone.',
      };
  }
}

/** One-line source status for list rows. States only what the last check found. */
export function liveStatusShort(live: LiveResult | null): string {
  if (live?.source === 'device') {
    switch (live.phase) {
      case 'idle':
      case 'loading':
        return 'Watch: checking';
      case 'not-paired':
        return 'Watch: not paired';
      case 'out-of-range':
        return 'Watch: out of range';
      case 'not-worn':
        return 'Watch: not on your wrist';
      case 'error':
        return 'Watch: could not be read';
      default: {
        const n = live.permissions ? Object.values(live.permissions.states).filter((s) => s === 'granted').length : 0;
        return `Watch: sending ${n} of 7 record types`;
      }
    }
  }
  switch (live?.phase) {
    case undefined:
    case 'idle':
    case 'loading':
      return 'Health Connect: checking';
    case 'unsupported':
      return 'Health Connect: not on this device';
    case 'unavailable':
      return 'Health Connect: unavailable';
    case 'permission-required':
      return 'Health Connect: access not granted';
    case 'error':
      return 'Health Connect: read failed';
    default: {
      const n = live?.permissions ? Object.values(live.permissions.states).filter((s) => s === 'granted').length : 0;
      return `Health Connect: ${n} of 7 record types granted`;
    }
  }
}
