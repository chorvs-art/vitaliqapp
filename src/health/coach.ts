/**
 * Deterministic Coach answers built only from an InterpretationReport (Task 04). No LLM and no
 * new findings: every sentence is copied from interpretation fields, or is a fixed statement
 * about what the report does not contain.
 *
 * Five categories, chosen by keyword rules:
 *   changed      → whatChanged
 *   baseline     → comparison
 *   repeated     → persistenceText
 *   meaning      → understand + scientificContext
 *   limitations  → limitations + dataQuality + generalNotes
 */
import type { ExperienceMode, LivePhase } from './pipeline';
import { citation, type ReferenceId } from './interpretation/references';
import { checkText } from './interpretation/safety';
import type { Interpretation, InterpretationReport } from './interpretation/types';

export type CoachCategory = 'changed' | 'baseline' | 'repeated' | 'meaning' | 'limitations' | 'unsupported';

export type CoachContext = {
  mode: ExperienceMode;
  /** Live phase, when there is no report to answer from. */
  phase: LivePhase | null;
  interpretation: InterpretationReport | null;
  /** A provider error or status message, for honest answers without a report. */
  statusMessage: string | null;
};

export type CoachAnswer = {
  category: CoachCategory;
  text: string;
  referenceIds: ReferenceId[];
  /** Interpretation ids the answer was taken from. */
  basedOn: string[];
};

export const COACH_SUGGESTIONS = [
  'What changed in my readings?',
  'How does this compare with my usual?',
  'Has this happened before?',
  'What do these readings mean?',
  'How much can I trust this?',
] as const;

/**
 * The suggestions this report can actually answer: "happened before" only when a finding
 * repeated, comparison and meaning only when there is something to compare or explain.
 */
export function suggestionsFor(r: InterpretationReport | null): string[] {
  const [changed, baseline, repeated, meaning, limitations] = COACH_SUGGESTIONS;
  if (!r) return [changed, limitations];
  const ok = r.items.filter((i) => i.status === 'ok');
  const findings = ok.filter((i) => i.kind === 'deviation' || i.kind === 'co_occurrence');
  if (!findings.length) return ok.some((i) => i.kind === 'baseline_status') ? [changed, baseline, limitations] : [changed, limitations];
  const didRepeat = findings.some((i) => i.derivedFrom.persistence?.classification === 'repeated');
  return [changed, baseline, ...(didRepeat ? [repeated] : []), meaning, limitations];
}

/** Ordered: the first rule that matches wins. */
const RULES: { category: Exclude<CoachCategory, 'unsupported'>; pattern: RegExp }[] = [
  { category: 'limitations', pattern: /\b(limit\w*|uncertain\w*|reliab\w*|accura\w*|trust|caveat\w*|confiden\w*|caution)\b/i },
  { category: 'repeated', pattern: /\b(repeat\w*|again|persist\w*|pattern\w*|how often|in a row|happened before|recurr\w*)\b/i },
  { category: 'baseline', pattern: /\b(baseline|compare\w*|comparison|usual|average|typical|my normal|history)\b/i },
  { category: 'meaning', pattern: /\b(mean\w*|explain\w*|why|interpret\w*|signific\w*|research|evidence)\b/i },
  { category: 'changed', pattern: /\b(chang\w*|happened|different|deviat\w*|recent\w*|today|moved|shift\w*)\b/i },
];

export function classifyQuestion(q: string): CoachCategory {
  return RULES.find((r) => r.pattern.test(q))?.category ?? 'unsupported';
}

const MAX_ITEMS = 3;

const isFinding = (i: Interpretation) => i.status === 'ok' && (i.kind === 'deviation' || i.kind === 'co_occurrence');

function withheldNote(r: InterpretationReport): string {
  const n = r.items.filter((i) => i.status === 'withheld').length;
  return n ? ` ${n} explanation${n === 1 ? ' was' : 's were'} held back by our wording check and ${n === 1 ? 'is' : 'are'} not used here.` : '';
}

function noReportAnswer(ctx: CoachContext, category: CoachCategory): CoachAnswer {
  const byPhase: Partial<Record<LivePhase, string>> = {
    idle: 'Health data has not been checked yet.',
    loading: 'Your Health Connect data is still being read. Ask again in a moment.',
    unsupported: 'Health Connect is only available on Android, so there is no connected health data to answer from on this device.',
    unavailable: 'Health Connect is not available on this phone right now, so connected health data cannot be retrieved.',
    'permission-required': 'VITALIQ has no read access to Health Connect yet, so there is no personal data to answer from. You can grant access from the Today screen.',
    error: 'Your health data could not be read, so there is nothing to answer from.',
  };
  const base = (ctx.phase && byPhase[ctx.phase]) ?? 'There is no interpretation available to answer from.';
  const detail = ctx.statusMessage ? ` Details: ${ctx.statusMessage}` : '';
  return { category, text: `${base}${detail}`, referenceIds: [], basedOn: [] };
}

const unique = (xs: string[]) => [...new Set(xs.filter(Boolean))];

/** The answer for one category from a report. */
function fromReport(category: Exclude<CoachCategory, 'unsupported'>, r: InterpretationReport): Omit<CoachAnswer, 'category'> {
  const ok = r.items.filter((i) => i.status === 'ok');
  const findings = ok.filter(isFinding).slice(0, MAX_ITEMS);
  const none = ok.find((i) => i.kind === 'no_findings');
  const statuses = ok.filter((i) => i.kind === 'baseline_status').slice(0, MAX_ITEMS);
  const ids = (items: Interpretation[]) => items.map((i) => i.id);
  const refs = (items: Interpretation[]) => [...new Set(items.flatMap((i) => i.referenceIds))].sort() as ReferenceId[];
  const noFindings = none ? `${none.summary} ${none.understand}` : 'There are no findings to show yet.';

  switch (category) {
    case 'changed': {
      if (findings.length) {
        return { text: unique(findings.map((i) => i.whatChanged ?? i.summary)).join(' '), referenceIds: refs(findings), basedOn: ids(findings) };
      }
      return { text: noFindings, referenceIds: [], basedOn: none ? [none.id] : [] };
    }
    case 'baseline': {
      const items = findings.length ? findings : statuses;
      if (!items.length) return { text: `${noFindings} There is nothing to compare with your usual yet.`, referenceIds: [], basedOn: none ? [none.id] : [] };
      // Findings: the comparison carries the values. Baseline states: the summary says why no
      // comparison exists, and the comparison says how much history there is.
      const text = items
        .map((i) => (findings.length ? `${i.title}. ${i.comparison ?? i.summary}` : `${i.title}. ${i.summary} ${i.comparison ?? ''}`.trim()))
        .join(' ');
      return { text, referenceIds: refs(items), basedOn: ids(items) };
    }
    case 'repeated': {
      if (findings.length) {
        return { text: unique(findings.map((i) => `${i.title}: ${i.persistenceText ?? 'no persistence result'}`)).join(' '), referenceIds: [], basedOn: ids(findings) };
      }
      const text = `Nothing stood out on the recent days, so there is nothing that repeated. ${none?.understand ?? ''}`.trim();
      return { text, referenceIds: [], basedOn: none ? [none.id] : [] };
    }
    case 'meaning': {
      const items = findings.length ? findings : none ? [none, ...statuses] : statuses;
      const understand = unique(items.map((i) => i.understand));
      const evidence = unique(items.flatMap((i) => i.scientificContext.map((s) => `${s.text} (${s.referenceId}, ${citation(s.referenceId)})`))).slice(0, 4);
      const text = [...understand, ...(evidence.length ? ['What research says about measuring this in general:', ...evidence] : [])].join(' ');
      return { text: text || noFindings, referenceIds: refs(items), basedOn: ids(items) };
    }
    case 'limitations': {
      const items = findings.length ? findings : statuses;
      const limits = unique(items.flatMap((i) => i.limitations)).slice(0, 4);
      const quality = unique([...items.flatMap((i) => i.dataQuality.map((w) => w.message)), ...r.dataQuality.map((w) => w.message)]).slice(0, 4);
      return { text: [...r.generalNotes, ...limits, ...quality].join(' '), referenceIds: [], basedOn: ids(items) };
    }
  }
}

const SUPPORTED =
  'I can answer about: what changed, how it compares with your usual, whether it happened before, what your readings mean, and how much to trust this.';

const SAFE_FALLBACK = 'This answer did not pass our wording check, so it is not shown.';

export function answerQuestion(question: string, ctx: CoachContext): CoachAnswer {
  const category = classifyQuestion(question);
  if (category === 'unsupported') return { category, text: SUPPORTED, referenceIds: [], basedOn: [] };
  if (!ctx.interpretation) return noReportAnswer(ctx, category);

  const a = fromReport(category, ctx.interpretation);
  const text = `${a.text}${withheldNote(ctx.interpretation)}`;
  // The source fields were already checked by Task 04; check the assembled answer again anyway.
  if (checkText(text).length) return { category, text: SAFE_FALLBACK, referenceIds: [], basedOn: a.basedOn };
  return { category, text, referenceIds: a.referenceIds, basedOn: a.basedOn };
}
