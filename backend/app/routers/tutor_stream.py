"""Streaming variant of /api/ai/tutor.

`/api/ai/tutor` returns one JSON blob; `/api/chat/stream` streams but is grounded
only by the concept graph. The React tutor wants both, so this endpoint keeps the
tutor's tier routing and full grounding — curated catalog, uploaded reference
library (RAG), concept graph, learner level, teaching style — and delivers the
answer as Server-Sent Events.

Frames (each a `data:` line holding one JSON object):
  {"meta": {...}}  once, before any text — source, matched topic, level
  {"t": "..."}     answer text, incrementally
  {"done": true, "takeaways": [...], "next_questions": [...]}  once, at the end
  {"error": "..."} on failure, in place of the remaining text
"""
import asyncio
import json
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai.applications import is_uses_question, uses_answer
from ..ai.ask_routing import ASK_STREAM_OPTS, decide
from ..ai.cloud_usage import record_stored
from ..ai.engine import LocalLLMEngine
from ..ai.library import get_library
from ..ai.service import GenerativeTutorService
from ..content import TopicCatalog
from ..db import User
from ..deps import get_learner, get_db
from ..services import ConversationService
from ..settings_store import SettingsStore

logger = logging.getLogger("euclids_window")

router = APIRouter(tags=["tutor"])

_catalog = TopicCatalog()
_service = GenerativeTutorService()

# Mirrors the marker list in main.py's ai_tutor: a follow-up should get a genuine
# conversational answer from the model rather than a canned curated topic.
FOLLOWUP_MARKERS = (
    "why", "how come", "what about", "can you", "explain more", "tell me more",
    "elaborate", "go deeper", "again", "instead",
)

LEVEL_FIELDS = {
    "kids": "kids_content",
    "teen": "teen_content",
    "college": "college_content",
    "adult": "adult_content",
}


class TutorStreamMessage(BaseModel):
    role: str = Field(..., pattern="^(user|assistant)$")
    content: str


class TutorStreamRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    history: List[TutorStreamMessage] = Field(default_factory=list)
    learner_level: Optional[str] = "teen"
    # In-memory semantic context window (see context_service below) — distinct
    # from conversation_id, which is the SQL-persisted chat history.
    session_id: Optional[str] = None
    conversation_id: Optional[str] = None
    # Skip the curated keyword tier entirely. For long, specific prompts (e.g.
    # the Cogito Gallery's per-visualization requests) the keyword matcher binds
    # to an unrelated topic ("support vectors" -> Vectors), so neither its canned
    # answer nor its summary hint should be used.
    skip_curated: bool = False


def _is_followup(question: str, history: List[TutorStreamMessage]) -> bool:
    q = question.strip().lower()
    return bool(history) or any(marker in q for marker in FOLLOWUP_MARKERS)


def _merge_history(client: List[dict], session: List[dict]) -> List[dict]:
    """The client's framing (e.g. the lesson being read) first, then the session's
    memory, without repeats. The session never saw the lesson, so replacing the
    client's history with it loses what "this equation" refers to."""
    seen, out = set(), []
    for m in client + session:
        key = (m.get("role"), (m.get("content") or "").strip()[:200])
        if key[1] and key not in seen:
            seen.add(key)
            out.append(m)
    return out


def _focus(question: str, history: List[dict]) -> str:
    """What a follow-up is about: the client's framing plus the learner's most
    recent earlier question. Empty for a fresh question."""
    q = question.strip()
    earlier = [m["content"] for m in history if m.get("role") == "user" and m.get("content", "").strip() != q]
    framing = [m["content"] for m in history if m.get("role") == "assistant" and m.get("content", "").startswith("In the lesson")]
    parts = framing[-1:] + earlier[-1:]
    return " ".join(p.strip()[:300] for p in parts)


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload)}\n\n"


def _closing_aids(req: "TutorStreamRequest", answer: str) -> dict:
    """Takeaways and follow-ups for the final frame, plus session bookkeeping.

    Runs after the answer is complete, so the learning aids see the whole text.
    Never raises into the stream — the answer has already been delivered and a
    missing set of follow-ups is not worth failing over.
    """
    aids: dict = {"takeaways": [], "next_questions": []}
    if not answer.strip():
        return aids
    try:
        from ..ai.didactics import build_learning_aids, extract_learning_focus

        takeaways, next_questions = build_learning_aids(
            extract_learning_focus(req.question), answer, [], req.learner_level or "teen"
        )
        aids["takeaways"] = list(takeaways or [])
        aids["next_questions"] = list(next_questions or [])
    except Exception as exc:  # noqa: BLE001
        logger.warning("Tutor stream: learning aids failed: %s", exc)
    if req.session_id:
        try:
            from ..main import context_service

            context_service.add_message(req.session_id, "assistant", answer)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Tutor stream: could not record the reply: %s", exc)
    return aids


@router.post("/api/ai/tutor/stream")
async def tutor_stream(
    req: TutorStreamRequest,
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    conv_service = ConversationService(db)
    if req.conversation_id:
        conv = conv_service.get_conversation(req.conversation_id)
        if not conv:
            raise HTTPException(status_code=404, detail="Conversation not found")
    else:
        conv = conv_service.create_conversation(
            title=req.question[:50], user_id=user.id if user else None
        )
    conv_service.add_message(conv.id, role="user", content=req.question)
    conversation_id = conv.id

    raw_history = [m.model_dump() for m in req.history]

    # With a session, the semantic context window supplies the history — the same
    # continuity /api/ai/tutor gives, so a long conversation keeps its thread
    # without the client resending everything.
    history = raw_history
    if req.session_id:
        from ..main import context_service

        context_service.create_session(req.session_id)
        await asyncio.to_thread(
            context_service.add_message, req.session_id, "user", req.question
        )
        session_history = await asyncio.to_thread(
            context_service.build_context, req.session_id, req.question, raw_history
        )
        history = _merge_history(raw_history, session_history)
    focus = _focus(req.question, history)

    # --- Tier 1: curated catalog, unless this is a follow-up or the user's own
    # library covers the question better (the keyword matcher can misfire).
    topic = None if req.skip_curated else await asyncio.to_thread(_catalog.match_topic, req.question)
    library_override = await asyncio.to_thread(get_library().has_strong_match, req.question)
    followup = bool(focus) or _is_followup(req.question, req.history)
    use_curated = bool(topic) and not followup and not library_override

    level_key = (req.learner_level or "teen").strip().lower()
    curated_text = ""
    # "Where is X used?" is answered from X's checked uses, not X's explanation.
    if use_curated and topic and is_uses_question(req.question):
        curated_text = uses_answer(topic.get("id", ""), level_key)
    stored_kind = "uses" if curated_text else "lesson"
    if use_curated and topic and not curated_text:
        # Same level→field mapping as main.py's ai_tutor; an unknown level falls
        # back to the generic response_text rather than an invented field name.
        level_field = LEVEL_FIELDS.get(level_key)
        curated_text = (level_field and topic.get(level_field)) or topic.get("response_text") or ""
        if not curated_text.strip():
            use_curated = False

    meta = {
        "source": "curated" if use_curated else "llm",
        "topic_id": (topic or {}).get("id", "") if use_curated else "",
        "learner_level": level_key,
        "library_grounded": bool(library_override) or not use_curated,
        "conversation_id": conversation_id,
    }

    if use_curated:
        def curated_source():
            yield _sse({"meta": meta})
            yield _sse({"t": curated_text})
            record_stored(stored_kind)
            conv_service.add_message(conversation_id, role="assistant", content=curated_text)
            yield _sse(
                {
                    "done": True,
                    "takeaways": [],
                    "next_questions": [],
                    "conversation_id": conversation_id,
                }
            )

        return StreamingResponse(
            curated_source(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    # --- Tier 2: the local model, grounded exactly as answer_reasoning grounds it.
    curated_hint = topic.get("response_text", "")[:500] if topic else None
    sources: list = []
    messages = await asyncio.to_thread(
        _service.build_reasoning_messages, req.question, history, curated_hint, level_key, focus, sources
    )
    meta["sources"] = sources
    engine = LocalLLMEngine()
    # Routing by difficulty (Settings): hard questions to the cloud model.
    route, why = decide(req.question, level_key, SettingsStore().get_effective_settings().get("ask_routing"))
    if route:
        meta["route"], meta["route_reason"] = route, why

    def event_source():
        yield _sse({"meta": meta})
        got_any = False
        collected: List[str] = []
        try:
            for chunk in engine.chat_stream(messages, route=route, **ASK_STREAM_OPTS):
                got_any = True
                collected.append(chunk)
                yield _sse({"t": chunk})
        except Exception as exc:  # noqa: BLE001
            logger.warning("Tutor stream failed: %s", exc)
            yield _sse({"error": str(exc)})
            yield _sse({"done": True})
            return
        if not got_any:
            # Neither the cloud nor the local stream produced anything: try the
            # one-shot call rather than showing an empty answer.
            text = engine.chat(messages, route=route, **ASK_STREAM_OPTS)
            collected.append(text or "The tutor is unavailable right now.")
            yield _sse({"t": collected[-1]})
        answer_text = "".join(collected)
        conv_service.add_message(conversation_id, role="assistant", content=answer_text)
        yield _sse(
            {
                "done": True,
                "conversation_id": conversation_id,
                **_closing_aids(req, answer_text),
            }
        )

    return StreamingResponse(
        event_source(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
