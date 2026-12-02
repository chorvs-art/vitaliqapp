/**
 * Checking what the model sent back. The rig's answer is untrusted text: it is parsed
 * defensively, cut down to a short length, then every string goes through the same wording
 * check as the built-in explanations (diagnosis, causes, treatment, certainty, "you should").
 * Anything that fails is dropped, and the caller falls back to the built-in text.
 */
import { checkText } from '@/health/interpretation/safety';

export type AiItem = { title: string; body: string; metrics: string[] };

/** Hard limits, so a long answer from the model still reads short. */
export const SUMMARY_MAX_SENTENCES = 4;
export const SUMMARY_MAX_CHARS = 300;
export const ANSWER_MAX_SENTENCES = 3;
export const ANSWER_MAX_CHARS = 280;
export const ITEM_BODY_MAX_CHARS = 110;
export const ITEM_TITLE_MAX_CHARS = 40;
export const MAX_ITEMS = 3;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The first sentences of a text, cut at a word and ended with a full stop. */
export function shorten(text: string, maxSentences: number, maxChars: number): string {
  const parts = text.trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  const joined = parts.slice(0, maxSentences).join(' ');
  if (joined.length <= maxChars) return joined;
  const cut = joined.slice(0, maxChars).replace(/\s+\S*$/, '').replace(/[,;:]$/, '');
  return /[.!?]$/.test(cut) ? cut : `${cut}.`;
}

/** Items that parsed and passed the wording check. `dropped` counts the ones that did not. */
export function parseAiItems(body: unknown): { items: AiItem[]; dropped: number } {
  if (!isRecord(body) || !Array.isArray(body.items)) return { items: [], dropped: 0 };
  const items: AiItem[] = [];
  let dropped = 0;
  for (const raw of body.items.slice(0, MAX_ITEMS)) {
    if (!isRecord(raw) || typeof raw.title !== 'string' || typeof raw.body !== 'string') {
      dropped += 1;
      continue;
    }
    const title = raw.title.trim();
    const text = shorten(raw.body, 1, ITEM_BODY_MAX_CHARS);
    if (!title || !text || checkText(`${title}. ${text}`).length > 0) {
      dropped += 1;
      continue;
    }
    const metrics = Array.isArray(raw.metrics) ? raw.metrics.filter((m): m is string => typeof m === 'string').slice(0, 6) : [];
    items.push({ title: title.slice(0, ITEM_TITLE_MAX_CHARS), body: text, metrics });
  }
  return { items, dropped };
}

/** The one short summary, or null when it is missing or fails the wording check. */
export function parseAiSummary(body: unknown): string | null {
  if (!isRecord(body) || typeof body.summary !== 'string') return null;
  const text = shorten(body.summary, SUMMARY_MAX_SENTENCES, SUMMARY_MAX_CHARS);
  return text && checkText(text).length === 0 ? text : null;
}

/** The chat answer, or null when it is missing or fails the wording check. */
export function parseAiAnswer(body: unknown): string | null {
  if (!isRecord(body) || typeof body.text !== 'string') return null;
  const text = shorten(body.text, ANSWER_MAX_SENTENCES, ANSWER_MAX_CHARS);
  return text && checkText(text).length === 0 ? text : null;
}
