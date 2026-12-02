/**
 * AI explanations for the Insights screen, and the chat call.
 *
 * Only offered while a VITALIQ Band is paired: the AI route lives in the rig on the PC, and the
 * rig only ever holds generated demonstration data. Readings from Health Connect never go
 * through it, because nothing here has the person's agreement to send them anywhere.
 *
 * Results are cached in memory by the signature of the findings, so reopening the screen does
 * not spend another call. Every failure leaves the built-in explanations exactly as they were.
 */
import { useEffect, useState } from 'react';

import type { InterpretationReport } from '@/health/interpretation/types';
import { useWatchLink } from '@/state/watch-link';

import { buildAiContext, contextSignature, type AiContext } from './ai-context';
import { parseAiAnswer, parseAiItems, parseAiSummary, type AiItem } from './ai-text';

export type AiPhase = 'off' | 'loading' | 'ready' | 'failed';

/** `summary`: one short paragraph for Insights. `suggestions`: up to three options for Home. */
export type AiSections = { phase: AiPhase; summary: string | null; suggestions: AiItem[] };

const OFF: AiSections = { phase: 'off', summary: null, suggestions: [] };
const LOADING: AiSections = { phase: 'loading', summary: null, suggestions: [] };
const cache = new Map<string, AiSections>();

/** Whether the AI can be used right now, given the mode and the pairing. */
export function useAiEnabled(mode: 'device' | 'phone'): boolean {
  const { paired } = useWatchLink();
  return mode === 'device' && paired;
}

export function useAiSections(report: InterpretationReport | null, enabled: boolean): AiSections {
  const { ai } = useWatchLink();
  // The last finished request, tagged with the findings it answered. Anything else is "loading".
  const [fetched, setFetched] = useState<{ signature: string; sections: AiSections } | null>(null);

  const context = report && enabled ? buildAiContext(report) : null;
  const signature = context ? contextSignature(context) : null;

  useEffect(() => {
    if (!context || !signature || cache.has(signature)) return;
    let current = true;
    void (async () => {
      const [a, b] = await Promise.all([ai('insights', { context }), ai('recommendations', { context })]);
      if (!current) return;
      const summary = a.ok ? parseAiSummary(a.value) : null;
      const suggestions = b.ok ? parseAiItems(b.value).items : [];
      const sections: AiSections =
        summary || suggestions.length ? { phase: 'ready', summary, suggestions } : { phase: 'failed', summary: null, suggestions: [] };
      if (sections.phase === 'ready') cache.set(signature, sections);
      setFetched({ signature, sections });
    })();
    return () => {
      current = false;
    };
    // `context` is derived from `signature`; the signature is what decides whether to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ai]);

  if (!signature) return OFF;
  const hit = cache.get(signature);
  if (hit) return hit;
  if (fetched?.signature === signature) return fetched.sections;
  return LOADING;
}

/** One chat answer from the model, or null when it is unavailable or fails the wording check. */
export async function askAi(
  ai: ReturnType<typeof useWatchLink>['ai'],
  context: AiContext,
  question: string,
): Promise<string | null> {
  const response = await ai('chat', { context, question });
  return response.ok ? parseAiAnswer(response.value) : null;
}
