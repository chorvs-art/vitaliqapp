"""Ask VitaliQ: a question answered by Gemini from the app's own finding summaries.

Signed-in users only. The request carries text the app already shows the person (finding summaries)
plus their question; nothing is stored and neither is logged.
"""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.api.dependencies import CurrentPrincipal, get_settings
from app.core.config import Settings
from app.services.coach_ai import CoachAIError, ask_gemini

logger = logging.getLogger("vitaliq.coach")

router = APIRouter(prefix="/v1/coach", tags=["coach"])


class CoachQuestion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=500)
    #: Finding summaries as the app shows them. Text only, no readings.
    findings: list[Annotated[str, Field(min_length=1, max_length=600)]] = Field(
        default_factory=list, max_length=20
    )


class CoachAnswer(BaseModel):
    answer: str
    model: str
    source: str = "gemini"


@router.post(
    "/answer",
    summary="Ask VitaliQ",
    description="Answers a question from the finding summaries the app sends, using Gemini. "
    "Nothing is stored.",
    responses={
        401: {"description": "Missing or invalid access token."},
        502: {"description": "Gemini could not give a usable answer; use the rule-based answer."},
        503: {"description": "Gemini is not configured on this server."},
    },
)
def answer(
    body: CoachQuestion,
    request: Request,
    principal: CurrentPrincipal,
    settings: Annotated[Settings, Depends(get_settings)],
) -> CoachAnswer:
    if settings.gemini_api_key is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="coach_ai_not_configured")
    ask = getattr(request.app.state, "coach_ai", None) or ask_gemini
    try:
        text = ask(
            api_key=settings.gemini_api_key.get_secret_value(),
            model=settings.gemini_model,
            question=body.question.strip(),
            findings=[f.strip() for f in body.findings],
            timeout=settings.gemini_timeout_seconds,
        )
    except CoachAIError as exc:
        # The reason is a fixed code; the question and findings are never logged.
        logger.info("coach answer unavailable: %s", exc.reason)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail="coach_ai_unavailable") from None
    return CoachAnswer(answer=text, model=settings.gemini_model)
