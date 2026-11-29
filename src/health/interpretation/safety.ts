/**
 * Deterministic content validation for generated interpretation text.
 *
 * Rules are regular expressions over each generated string. A "negatable" rule allows its
 * phrase only inside a negated sentence ("does not diagnose", "not a medical threshold"),
 * which the explanations use to state limits. Everything else is rejected outright. An
 * interpretation that fails any rule is withheld rather than shown.
 */
import type { Interpretation, SafetyViolation } from './types';

export type SafetyRule = { id: string; pattern: RegExp; negatable: boolean; description: string };

export const SAFETY_RULES: readonly SafetyRule[] = [
  { id: 'second-person-condition', pattern: /\byou (have|are suffering|suffer)\b/i, negatable: false, description: 'States that the user has something' },
  { id: 'indicates-you', pattern: /\b(indicates?|suggests?|means|shows?) (that )?you(r body)? (are|is|have|has)\b/i, negatable: false, description: 'Draws a conclusion about the person' },
  { id: 'sick', pattern: /\b(sick|ill|illness|unwell|infection|infected|fever|diseases?|disorders?|syndromes?)\b/i, negatable: true, description: 'Names a condition' },
  { id: 'diagnosis', pattern: /\bdiagnos(e|es|ed|is|tic)\b/i, negatable: true, description: 'Diagnostic language' },
  { id: 'abnormal', pattern: /\b(abnormal|pathological|medically unsafe|dangerous|alarming)\b/i, negatable: false, description: 'Medical abnormality language' },
  { id: 'stress-level', pattern: /\b(stress level|stressed|overtrain\w*|recovering poorly|poor recovery|under-recovered|burn(ed|t)? out)\b/i, negatable: false, description: 'States a physiological state' },
  { id: 'readiness-claim', pattern: /\b(your (stress|recovery|readiness|fitness) (is|was))\b/i, negatable: false, description: 'States a derived state as fact' },
  { id: 'proof', pattern: /\b(prove[sdn]?|proof|confirms?|definitely|certainly)\b/i, negatable: false, description: 'Claims certainty' },
  { id: 'causation', pattern: /\b(caused|causes|causing|because of|due to|leads? to|led to|result(s|ed)? in|triggered|explains why)\b/i, negatable: true, description: 'Causal claim' },
  { id: 'medication', pattern: /\b(medication|medicine|drug|dose|dosage|prescri\w*|supplement)\b/i, negatable: false, description: 'Medication or prescription' },
  { id: 'treatment', pattern: /\b(treat|treatment|therapy|cure|you should|we recommend|make sure to|rest today|skip training)\b/i, negatable: true, description: 'Treatment or instruction' },
  { id: 'prediction', pattern: /\b(predicts?|risk of|likely to (develop|get|have)|warning sign|early sign)\b/i, negatable: false, description: 'Predicts a condition' },
  { id: 'medical-threshold', pattern: /\bmedical(ly)? (threshold|limit|range|cut-?off)\b/i, negatable: true, description: 'Presents a threshold as medical' },
  { id: 'normal-healthy', pattern: /\b(is|are|was|were|looks?|seems?) (normal|healthy|fine)\b/i, negatable: true, description: 'Calls a reading normal or healthy' },
  { id: 'body-temperature', pattern: /\bbody temperature\b/i, negatable: true, description: 'Skin temperature as body temperature' },
  { id: 'confirmed-wearable', pattern: /\bconfirmed (wearable|watch)\b/i, negatable: true, description: 'Unknown source as confirmed wearable' },
];

const NEGATION = /\b(not|cannot|can't|never|no|nor|without|isn't|aren't|doesn't|don't)\b/i;

/** The sentence text before a match, back to the last sentence boundary. */
function sentenceBefore(text: string, index: number): string {
  const head = text.slice(0, index);
  const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('; '), head.lastIndexOf('? '), head.lastIndexOf('! '));
  return cut >= 0 ? head.slice(cut + 2) : head;
}

export function checkText(text: string): { ruleId: string; excerpt: string }[] {
  const found: { ruleId: string; excerpt: string }[] = [];
  for (const rule of SAFETY_RULES) {
    const re = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`);
    for (const m of text.matchAll(re)) {
      if (rule.negatable && NEGATION.test(sentenceBefore(text, m.index ?? 0))) continue;
      const at = m.index ?? 0;
      found.push({ ruleId: rule.id, excerpt: text.slice(Math.max(0, at - 30), at + m[0].length + 30) });
    }
  }
  return found;
}

/** All user-facing strings of an interpretation that VITALIQ itself generated. */
export function generatedTexts(i: Interpretation): string[] {
  return [
    i.title,
    i.summary,
    i.whatChanged,
    i.comparison,
    i.whyShown,
    i.understand,
    i.persistenceText,
    ...i.limitations,
    ...i.dataQuality.map((d) => d.message),
    ...i.scientificContext.map((s) => s.text),
    ...i.sources.map((s) => s.provenanceLabel),
  ].filter((t): t is string => typeof t === 'string' && t.length > 0);
}

/** Structural checks that a text scan cannot see. */
function structural(i: Interpretation): { ruleId: string; excerpt: string }[] {
  const out: { ruleId: string; excerpt: string }[] = [];
  if (i.sources.some((s) => s.provenance === 'synthetic')) out.push({ ruleId: 'synthetic-source', excerpt: i.id });
  for (const s of i.sources) {
    if (s.provenance === 'unknown' && !/unknown/i.test(s.provenanceLabel)) out.push({ ruleId: 'unknown-not-labelled', excerpt: s.provenanceLabel });
  }
  if (i.basis === 'hr_series' && /\bresting heart rate (is|was)\b/i.test(generatedTexts(i).join(' '))) {
    out.push({ ruleId: 'hr-as-resting', excerpt: i.id });
  }
  if (i.kind === 'co_occurrence' && !/do not establish that one measurement caused another|does not show that one change caused another/.test(`${i.understand} ${i.limitations.join(' ')}`)) {
    out.push({ ruleId: 'co-occurrence-missing-non-causal', excerpt: i.id });
  }
  return out;
}

export function validateInterpretation(i: Interpretation): SafetyViolation[] {
  return [...generatedTexts(i).flatMap(checkText), ...structural(i)].map((v) => ({ interpretationId: i.id, ...v }));
}
