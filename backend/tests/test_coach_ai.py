"""Ask VitaliQ through Gemini: what is sent, how replies are read, and how the route fails.

No test reaches Gemini: the route's caller is replaced on ``app.state.coach_ai`` and the service
is exercised with a fake opener.
"""

from __future__ import annotations

import io
import json
import urllib.error
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.services.coach_ai import CoachAIError, ask_gemini, build_request_body, parse_answer
from tests.conftest import TEST_SUPABASE_URL, TokenFactory, auth
from tests.fakes import InMemoryReadingRepository

FINDINGS = ["Change from baseline: resting heart rate above your usual range on 2 of the last 3 days."]


def _settings(**extra: Any) -> Settings:
    return Settings(
        _env_file=None, environment="test", auth_mode="jwks", supabase_url=TEST_SUPABASE_URL, **extra
    )


def _client(settings: Settings, verifier: Any, coach_ai: Any = None) -> TestClient:
    app = create_app(settings, verifier=verifier, repository=InMemoryReadingRepository())
    app.state.coach_ai = coach_ai
    return TestClient(app)


# ------------------------------------------------------------------ request and reply


def test_request_sends_only_question_and_findings() -> None:
    body = build_request_body("Why is my heart rate up?", FINDINGS)
    user_text = body["contents"][0]["parts"][0]["text"]
    assert FINDINGS[0] in user_text and "Why is my heart rate up?" in user_text
    assert body["contents"][0]["role"] == "user"
    system = body["systemInstruction"]["parts"][0]["text"]
    assert "Never diagnose" in system and "Answer only from the findings" in system


def test_reply_text_is_read_from_the_first_candidate() -> None:
    payload = {
        "candidates": [
            {"finishReason": "STOP", "content": {"parts": [{"text": " Hello "}, {"text": "there."}]}}
        ]
    }
    assert parse_answer(payload) == "Hello there."


@pytest.mark.parametrize(
    ("payload", "reason"),
    [
        ({"promptFeedback": {"blockReason": "SAFETY"}}, "blocked"),
        ({"candidates": []}, "no_answer"),
        ({"candidates": [{"finishReason": "SAFETY", "content": {"parts": [{"text": "x"}]}}]}, "blocked"),
        (
            {"candidates": [{"finishReason": "MAX_TOKENS", "content": {"parts": [{"text": "x"}]}}]},
            "truncated",
        ),
        ({"candidates": [{"finishReason": "STOP", "content": {"parts": []}}]}, "no_answer"),
    ],
)
def test_unusable_replies_raise(payload: dict[str, Any], reason: str) -> None:
    with pytest.raises(CoachAIError) as exc:
        parse_answer(payload)
    assert exc.value.reason == reason


class _Response(io.BytesIO):
    def __enter__(self) -> _Response:
        return self

    def __exit__(self, *_: object) -> None:
        return None


def test_key_travels_in_a_header_not_the_url() -> None:
    seen: dict[str, Any] = {}

    def opener(request: Any, timeout: float) -> _Response:
        seen["url"], seen["key"], seen["timeout"] = (
            request.full_url,
            request.get_header("X-goog-api-key"),
            timeout,
        )
        reply = {"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": "ok"}]}}]}
        return _Response(json.dumps(reply).encode())

    text = ask_gemini(
        api_key="k-123", model="gemini-test", question="q", findings=FINDINGS, timeout=5, opener=opener
    )
    assert text == "ok"
    assert seen["key"] == "k-123" and "k-123" not in seen["url"] and "gemini-test" in seen["url"]


def test_upstream_errors_become_a_fixed_reason() -> None:
    def opener(request: Any, timeout: float) -> _Response:
        raise urllib.error.HTTPError(request.full_url, 429, "too many", {}, None)  # type: ignore[arg-type]

    with pytest.raises(CoachAIError) as exc:
        ask_gemini(api_key="k", model="m", question="q", findings=[], timeout=5, opener=opener)
    assert exc.value.reason == "upstream_429"


# ------------------------------------------------------------------ route


def test_route_needs_a_signed_in_user(verifier: Any) -> None:
    client = _client(_settings(GEMINI_API_KEY="k"), verifier)
    assert client.post("/v1/coach/answer", json={"question": "hi"}).status_code == 401


def test_route_fails_closed_without_a_key(verifier: Any, make_token: TokenFactory) -> None:
    client = _client(_settings(), verifier)
    res = client.post("/v1/coach/answer", json={"question": "hi"}, headers=auth(make_token()))
    assert res.status_code == 503 and res.json()["detail"] == "coach_ai_not_configured"


def test_route_answers_from_gemini(verifier: Any, make_token: TokenFactory) -> None:
    calls: list[dict[str, Any]] = []

    def fake(**kwargs: Any) -> str:
        calls.append(kwargs)
        return "Your resting heart rate sat above your usual range on two days."

    client = _client(_settings(VITALIQ_GEMINI_API_KEY="k", gemini_model="gemini-test"), verifier, fake)
    res = client.post(
        "/v1/coach/answer",
        json={"question": " What changed? ", "findings": FINDINGS},
        headers=auth(make_token()),
    )
    assert res.status_code == 200
    assert res.json() == {
        "answer": "Your resting heart rate sat above your usual range on two days.",
        "model": "gemini-test",
        "source": "gemini",
    }
    assert (
        calls[0]["question"] == "What changed?"
        and calls[0]["findings"] == FINDINGS
        and calls[0]["api_key"] == "k"
    )


def test_route_reports_gemini_failure_as_502(verifier: Any, make_token: TokenFactory) -> None:
    def fake(**_: Any) -> str:
        raise CoachAIError("blocked")

    client = _client(_settings(GEMINI_API_KEY="k"), verifier, fake)
    res = client.post("/v1/coach/answer", json={"question": "hi"}, headers=auth(make_token()))
    assert res.status_code == 502 and res.json()["detail"] == "coach_ai_unavailable"


@pytest.mark.parametrize(
    "body",
    [
        {"question": ""},
        {"question": "x" * 501},
        {"question": "hi", "findings": ["x" * 601]},
        {"question": "hi", "findings": ["f"] * 21},
        {"question": "hi", "readings": [1, 2]},
    ],
)
def test_route_refuses_oversized_or_extra_input(
    verifier: Any, make_token: TokenFactory, body: dict[str, Any]
) -> None:
    client = _client(_settings(GEMINI_API_KEY="k"), verifier, lambda **_: "x")
    assert client.post("/v1/coach/answer", json=body, headers=auth(make_token())).status_code == 422
