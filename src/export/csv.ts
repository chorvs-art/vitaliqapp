/**
 * "Export my data" (FR-19).
 *
 * The export is built from the on-device engine result, not from Supabase. Two
 * reasons: it works with no account and no network, and the engine is the
 * computer of record, so the file matches exactly what the student is looking
 * at on screen.
 *
 * Uses the SDK 58 File/Paths API. The older FileSystem.writeAsStringAsync now
 * lives in expo-file-system/legacy and throws if imported from the root.
 */
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { IntelligenceReport } from '@/health/intelligence/types';
import type { InterpretationReport } from '@/health/interpretation/types';

/**
 * A cell beginning =, +, - or @ is treated as a formula by Excel, Numbers and
 * Sheets. Our own values are numbers and metric keys, but interpretation text
 * is free-form, and an export is exactly the kind of file that gets opened in a
 * spreadsheet. Prefixing with an apostrophe makes the cell literal text.
 */
function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  // Standard CSV quoting: double the quotes, wrap if it holds a delimiter.
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

const row = (cells: (string | number | null | undefined)[]) => cells.map(cell).join(',');

/**
 * One file, three sections. A single flat table would have to invent columns
 * that only apply to some rows; separate blocks keep each row honest about what
 * it is.
 */
export function buildCsv(
  analysis: IntelligenceReport,
  interpretation: InterpretationReport | null,
): string {
  const lines: string[] = [];

  lines.push('# VITALIQ export');
  lines.push(`# generated,${new Date().toISOString()}`);
  lines.push(`# analysis date,${analysis.today}`);
  lines.push(`# baseline window,${analysis.baselineWindow.start} to ${analysis.baselineWindow.end}`);
  lines.push('# A blank value is a day with no reading. Blanks are never filled in.');
  lines.push('');

  // --- daily observations, one row per stream per day
  lines.push('## daily readings');
  lines.push(row(['stream', 'metric', 'basis', 'unit', 'date', 'value', 'readings', 'aggregation', 'provenance', 'device']));
  for (const s of analysis.streams) {
    for (const d of s.stream.days) {
      lines.push(
        row([
          s.stream.id,
          s.stream.metric,
          s.stream.basis,
          s.stream.unit,
          d.date,
          d.value,
          d.readingCount,
          d.aggregation,
          s.stream.provenance,
          s.stream.device?.model ?? '',
        ]),
      );
    }
  }
  lines.push('');

  // --- baselines
  lines.push('## personal baselines');
  lines.push(row(['stream', 'metric', 'status', 'median', 'mad', 'valid days', 'required days', 'window start', 'window end', 'reason']));
  for (const s of analysis.streams) {
    const b = s.baseline;
    lines.push(
      row([
        b.streamId,
        b.metric,
        b.status,
        b.median,
        b.mad,
        b.validDays,
        b.requiredDays,
        b.window.start,
        b.window.end,
        b.reason ?? '',
      ]),
    );
  }
  lines.push('');

  // --- deviations
  lines.push('## deviations from your baseline');
  lines.push(row(['date', 'metric', 'observed', 'baseline median', 'difference', 'direction', 'modified z']));
  for (const d of analysis.deviations) {
    lines.push(row([d.date, d.metric, d.observed, d.baselineMedian, d.difference, d.direction, d.modifiedZ]));
  }
  lines.push('');

  // --- interpretations, including the ones the safety gate withheld
  if (interpretation) {
    lines.push('## interpretations');
    lines.push(row(['id', 'kind', 'status', 'dates', 'metrics', 'what changed', 'what it does not mean', 'references']));
    for (const i of interpretation.items) {
      lines.push(
        row([
          i.id,
          i.kind,
          i.status,
          i.dates.join(' '),
          i.metrics.join(' '),
          i.whatChanged ?? '',
          i.understand,
          i.referenceIds.join(' '),
        ]),
      );
    }
    lines.push('');
  }

  lines.push('## excluded readings');
  lines.push(row(['metric', 'reason', 'count']));
  for (const e of analysis.exclusions) lines.push(row([e.metric, e.reason, e.count]));

  return lines.join('\n');
}

export type ExportResult =
  | { ok: true; uri: string; bytes: number }
  | { ok: false; reason: string };

/**
 * Writes the CSV to the cache directory and opens the share sheet.
 *
 * Cache rather than documents: an export is a hand-off, not something the app
 * needs to keep, and the OS may reclaim it. Nothing reads it back.
 */
export async function exportHealthData(
  analysis: IntelligenceReport,
  interpretation: InterpretationReport | null,
): Promise<ExportResult> {
  try {
    const csv = buildCsv(analysis, interpretation);
    const stamp = new Date().toISOString().slice(0, 10);
    const file = new File(Paths.cache, `vitaliq-export-${stamp}.csv`);

    // create() throws when the file already exists, so overwrite explicitly -
    // exporting twice on the same day is normal.
    file.create({ overwrite: true });
    await file.write(csv);

    if (!(await Sharing.isAvailableAsync())) {
      // Still a success: the file exists. The caller tells the student where.
      return { ok: true, uri: file.uri, bytes: csv.length };
    }

    await Sharing.shareAsync(file.uri, {
      dialogTitle: 'Export your Vitaliq readings',
      // Android only for the intent type; on iOS a mimeType can append a second
      // extension, so the dialog title carries the meaning instead.
      mimeType: 'text/csv',
      UTI: 'public.comma-separated-values-text',
    });

    return { ok: true, uri: file.uri, bytes: csv.length };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'Export failed.' };
  }
}
