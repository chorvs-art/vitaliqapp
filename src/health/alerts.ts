/**
 * The notifications VitaliQ has actually raised, built from the interpretation report.
 *
 * Nothing is composed here. Each alert's title and body are interpretation fields copied
 * verbatim, so a notification can never say more than the finding behind it - which is the
 * same rule the Coach follows, for the same reason: the one place a health app is most
 * tempted to overstate is the line that arrives on a lock screen.
 *
 * A source with no findings produces no alerts. There is no filler.
 */
import type { AlertItem, AlertKind } from '@/data/sample';
import type { IntelligenceReport } from './intelligence/types';
import type { Interpretation, InterpretationReport } from './interpretation/types';

/** Local date to a short, unambiguous label: "2 Dec". */
function dayLabel(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  if (!Number.isFinite(parsed.getTime())) return date;
  return parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

const KIND: Record<string, AlertKind> = {
  co_occurrence: 'pattern',
  deviation: 'pattern',
  data_quality: 'data',
  no_findings: 'summary',
};

/** The dates an interpretation covers, for the time column. */
function timeOf(item: Interpretation, analysis: IntelligenceReport | null): string {
  if (item.dates.length) return dayLabel(item.dates[item.dates.length - 1]);
  const evaluated = analysis?.evaluationDates ?? [];
  return evaluated.length ? dayLabel(evaluated[evaluated.length - 1]) : '';
}

/**
 * Findings as notifications, most significant first: patterns across several readings before
 * single-metric deviations, because several readings moving together is the finding the app
 * exists to surface.
 */
export function alertsFrom(
  interpretation: InterpretationReport | null,
  analysis: IntelligenceReport | null,
): AlertItem[] {
  if (!interpretation) return [];

  const ranked = [...interpretation.items]
    .filter((item) => item.status === 'ok' && (item.kind === 'co_occurrence' || item.kind === 'deviation'))
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'co_occurrence' ? -1 : 1));

  return ranked.map((item) => ({
    id: item.id,
    kind: KIND[item.kind] ?? 'data',
    time: timeOf(item, analysis),
    title: item.whatChanged ?? item.title,
    body: item.understand,
    // Everything here is new since the last analysis: the engine re-derives findings from
    // scratch on every read, so there is no "already seen" state to carry.
    unread: true,
    safety: item.kind === 'co_occurrence' || item.kind === 'deviation',
  }));
}

/** Data-quality notes as their own, quieter list: these are about the readings, not the body. */
export function dataNotesFrom(interpretation: InterpretationReport | null): AlertItem[] {
  if (!interpretation) return [];
  return interpretation.dataQuality.map((note, index) => ({
    id: `quality-${note.code}-${index}`,
    kind: 'data' as const,
    time: '',
    title: 'About your readings',
    body: note.message,
    unread: false,
  }));
}
