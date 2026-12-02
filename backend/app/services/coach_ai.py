"""Ask VitaliQ answers written by Gemini.

What leaves the server: the user's question and the finding summaries the app already computed
on the phone. Never raw readings, dates of birth, names or emails. Gemini is told to explain only
those findings, never to diagnose or advise treatment, and to say plainly when the findings cannot
answer the question. The app still runs its own safety rules over the reply and falls back to its
rule-based answer if anything fails, so this service only has to fail loudly, never quietly.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from typing import Any

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

SYSTEM_INSTRUCTION = """You are the Ask VitaliQ helper inside VitaliQ, a wellbeing app for students. \
VitaliQ compares a person's wearable readings with their own recent history and lists findings. \
You will get the person's question and the findings VitaliQ produced.

Rules:
- Answer only from the findings given. Do not invent readings, numbers, dates or trends.
- If the findings cannot answer the question, say so in one sentence and suggest what to ask instead.
- Never diagnose, name a condition or disease, or say what caused a change. Never recommend \
medication, treatment or dosage.
- Do not tell the person they are healthy or unhealthy; describe changes against their own baseline.
- If a question is about feeling unwell, chest pain, fainting or breathlessness, tell them to \
contact a health professional or emergency services.
- Plain, calm language. At most 4 short sentences. No lists, no markdown, no emoji."""


class CoachAIError(Exception):
    """Gemini could not give a usable answer. ``reason`` is safe to log and return."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def build_request_body(question: str, findings: Sequence[str]) -> dict[str, Any]:
    listed = "\n".join(f"- {f}" for f in findings) if findings else "- (no findings yet)"
    return {
        "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
        "contents": [
            {
                "role": "user",
                "parts": [{"text": f"Findings from VitaliQ:\n{listed}\n\nQuestion: {question}"}],
            }
        ],
        "generationConfig": {"maxOutputTokens": 400, "temperature": 0.3},
    }


def parse_answer(payload: dict[str, Any]) -> str:
    """The reply text, or ``CoachAIError`` when Gemini blocked, truncated or returned nothing."""
    feedback = payload.get("promptFeedback") or {}
    if feedback.get("blockReason"):
        raise CoachAIError("blocked")
    candidates = payload.get("candidates") or []
    if not candidates:
        raise CoachAIError("no_answer")
    first = candidates[0]
    finish = first.get("finishReason")
    if finish and finish not in ("STOP", "FINISH_REASON_UNSPECIFIED"):
        # SAFETY, RECITATION, MAX_TOKENS and the like: a cut or filtered answer is not shown.
        raise CoachAIError("blocked" if finish != "MAX_TOKENS" else "truncated")
    parts = (first.get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict)).strip()
    if not text:
        raise CoachAIError("no_answer")
    return text


Opener = Callable[..., Any]


def ask_gemini(
    *,
    api_key: str,
    model: str,
    question: str,
    findings: Sequence[str],
    timeout: float,
    opener: Opener = urllib.request.urlopen,
) -> str:
    body = json.dumps(build_request_body(question, findings)).encode("utf-8")
    # Fixed https URL to Gemini; no caller-supplied scheme ever reaches urlopen.
    request = urllib.request.Request(  # noqa: S310
        GEMINI_URL.format(model=model),
        data=body,
        method="POST",
        # The key travels in a header, never in the URL, so it cannot end up in a log line.
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
    )
    try:
        with opener(request, timeout=timeout) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise CoachAIError(f"upstream_{exc.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        raise CoachAIError("unreachable") from None
    return parse_answer(payload)
