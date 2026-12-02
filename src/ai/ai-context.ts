/**
 * What the language model is allowed to see: the interpretation results the person is already
 * looking at, trimmed. Nothing from the readings themselves, no identifiers, no device names.
 *
 * Withheld items are left out, so a wording the safety check rejected cannot come back through
 * the model. The signature lets callers ask once per distinct set of findings.
 */
import type { Interpretation, InterpretationReport } from '@/health/interpretation/types';

export type AiFinding = {
  title: string;
  kind: Interpretation['kind'];
  summary: string;
  whatChanged: string | null;
  comparison: string | null;
  persistence: string | null;
  direction: string | null;
  dates: string[];
};

export type AiContext = {
  today: string;
  findings: AiFinding[];
};

const MAX_ITEMS = 8;
const MAX_TEXT = 500;

const clip = (text: string | null): string | null => (text ? text.slice(0, MAX_TEXT) : null);

export function buildAiContext(report: InterpretationReport): AiContext {
  const findings = report.items
    .filter((i) => i.status === 'ok')
    .slice(0, MAX_ITEMS)
    .map<AiFinding>((i) => ({
      title: i.title,
      kind: i.kind,
      summary: i.summary.slice(0, MAX_TEXT),
      whatChanged: clip(i.whatChanged),
      comparison: clip(i.comparison),
      persistence: clip(i.persistenceText),
      direction: i.direction,
      dates: i.dates.slice(0, 7),
    }));
  return { today: report.today, findings };
}

/** Same findings, same signature. Used to avoid asking again when nothing changed. */
export function contextSignature(context: AiContext): string {
  return JSON.stringify(context);
}
