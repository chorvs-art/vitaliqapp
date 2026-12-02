/**
 * Ask VitaliQ through the backend's Gemini route. Sends only the question and the finding
 * summaries the app already shows; never raw readings. Any failure returns `ok: false` and the
 * caller falls back to the rule-based answer.
 */
import { apiConfigured } from './config';
import { apiCall } from './client';

export type CoachAI = { answer: string; model: string };
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** The backend refuses more than 20 findings of more than 600 characters each. */
const MAX_FINDINGS = 20;
const MAX_FINDING_CHARS = 600;

export async function askCoachAI(question: string, findings: readonly string[]): Promise<Result<CoachAI>> {
  if (!apiConfigured) return { ok: false, error: 'not_configured' };
  try {
    const { status, body } = await apiCall('POST', '/v1/coach/answer', {
      question: question.slice(0, 500),
      findings: findings.slice(0, MAX_FINDINGS).map((f) => f.slice(0, MAX_FINDING_CHARS)),
    });
    const b = body as { answer?: unknown; model?: unknown } | null;
    if (status === 200 && b && typeof b.answer === 'string' && b.answer.trim()) {
      return { ok: true, value: { answer: b.answer.trim(), model: typeof b.model === 'string' ? b.model : 'gemini' } };
    }
    return { ok: false, error: `http_${status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message ? e.message : 'unavailable' };
  }
}
