"""AI media generation routes: images, music (audio + symbolic), lessons."""
import asyncio
import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from ..ai.discovery import DiscoveryService
from ..ai.image_router import SmartImageService
from ..ai.lesson import LessonService
from ..ai.probes import ProbeService, assess
from ..ai.media import DiffusionImageService, MusicGenService
from ..ai.music_composer import SymbolicMusicComposer
from ..deps import get_learner, get_db
from ..db import User
from ..services import ConversationService, mastery
from ..logging_config import logger
from ..models import (
    DiscoverRequest,
    DiscoverResponse,
    LessonBuildResponse,
    LessonOutlineRequest,
    LessonOutlineResponse,
    LessonSceneRequest,
    LessonSceneResponse,
    MediaImageRequest,
    MediaImageResponse,
    MediaMusicRequest,
    MediaMusicResponse,
    MusicComposeRequest,
    MusicComposeResponse,
    ProbeAssessRequest,
    ProbeAssessResponse,
    ProbeRequest,
    ProbeResponse,
)

router = APIRouter(tags=["ai-media"])

diffusion_service = DiffusionImageService()
smart_image_service = SmartImageService(diffusion_service)
music_service = MusicGenService()
music_composer = SymbolicMusicComposer()
lesson_service = LessonService()
probe_service = ProbeService(lesson_service._engine)
discovery_service = DiscoveryService()


@router.post("/api/ai/media/image", response_model=MediaImageResponse)
async def ai_media_image(payload: MediaImageRequest) -> MediaImageResponse:
    """LLM-routed image generation: diagrams via matplotlib codegen,
    illustrations via prompt-enhanced diffusion."""
    result = await asyncio.to_thread(smart_image_service.generate, payload.prompt)
    if not result:
        raise HTTPException(status_code=503, detail="Image generation not available")
    url, model_used = result
    return MediaImageResponse(url=url, model=model_used)


@router.post("/api/ai/media/music", response_model=MediaMusicResponse)
async def ai_media_music(payload: MediaMusicRequest) -> MediaMusicResponse:
    url = await asyncio.to_thread(
        music_service.generate, payload.prompt, payload.duration_seconds
    )
    if not url:
        raise HTTPException(status_code=503, detail="Music generation not available")
    return MediaMusicResponse(url=url, model=music_service.model_id)


@router.post("/api/ai/music/compose", response_model=MusicComposeResponse)
async def ai_music_compose(payload: MusicComposeRequest) -> MusicComposeResponse:
    """Compose a symbolic score (JSON note events) with the local LLM.

    The frontend plays it via Web Audio and engraves it with VexFlow —
    fully local, explainable music generation."""
    if not music_composer.is_available():
        raise HTTPException(status_code=503, detail="Local LLM not available")
    score = await asyncio.to_thread(music_composer.compose, payload.prompt, payload.bars)
    if not score:
        raise HTTPException(status_code=502, detail="Composer produced no valid score")
    return MusicComposeResponse(**score)


@router.post("/api/ai/lesson/outline", response_model=LessonOutlineResponse)
async def ai_lesson_outline(payload: LessonOutlineRequest) -> LessonOutlineResponse:
    """Stage 1 of the lesson pipeline: structured outline for a topic."""
    if not lesson_service.is_available():
        raise HTTPException(status_code=503, detail="Local LLM not available")
    outline = await asyncio.to_thread(lesson_service.outline, payload.topic, payload.level)
    if not outline:
        raise HTTPException(status_code=502, detail="Could not generate a lesson outline")
    return LessonOutlineResponse(**outline)


@router.post("/api/ai/discover", response_model=DiscoverResponse)
async def ai_discover(payload: DiscoverRequest) -> DiscoverResponse:
    """Feynman discovery path for any topic (know → by-hand → derive → connect)."""
    if not discovery_service.is_available():
        raise HTTPException(status_code=503, detail="Local LLM not available")
    result = await asyncio.to_thread(discovery_service.discover, payload.topic, payload.level)
    if not result:
        raise HTTPException(status_code=502, detail="Could not build a discovery path")
    return DiscoverResponse(**result)


@router.post("/api/ai/probe", response_model=ProbeResponse)
async def ai_probe(payload: ProbeRequest) -> ProbeResponse:
    """Three quick checks of what the learner already knows, built from the topic's own material."""
    if not probe_service.is_available():
        raise HTTPException(status_code=503, detail="Local LLM not available")
    probes = await asyncio.to_thread(probe_service.make, payload.topic, payload.level)
    if not probes:
        raise HTTPException(status_code=502, detail="Could not write probe questions")
    return ProbeResponse(topic=payload.topic, probes=probes)


@router.post("/api/ai/probe/assess", response_model=ProbeAssessResponse)
async def ai_probe_assess(
    payload: ProbeAssessRequest,
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> ProbeAssessResponse:
    """Deterministic read of the probe answers: a level and a prior-knowledge block."""
    probes = [p.model_dump() for p in payload.probes]
    result = assess(payload.level, probes, payload.answers)
    if result["total"]:
        mastery.record(db, user.id if user else None, payload.topic, "probe",
                       result["score"] / result["total"], source_ref="probe")
    return ProbeAssessResponse(**result)


@router.post("/api/ai/lesson/build", response_model=LessonBuildResponse)
async def ai_lesson_build(
    payload: LessonOutlineRequest,
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> LessonBuildResponse:
    """Outline + all scenes in one call, scenes generated in parallel.

    Graph orchestration: ``outline -> [scene ‖ scene ‖ ...] -> assemble``. The
    learner gets the whole lesson at once instead of waiting per Next-click.
    """
    if not lesson_service.is_available():
        raise HTTPException(status_code=503, detail="Local LLM not available")
    lesson = await asyncio.to_thread(lesson_service.build, payload.topic, payload.level, payload.prior_knowledge)
    if not lesson:
        raise HTTPException(status_code=502, detail="Could not generate a lesson outline")

    service = ConversationService(db)
    if payload.conversation_id:
        conv = service.get_conversation(payload.conversation_id)
        if not conv:
            raise HTTPException(status_code=404, detail="Conversation not found")
    else:
        conv = service.create_conversation(
            title=lesson["title"], user_id=user.id if user else None
        )
    service.add_message(conv.id, role="user", content=payload.topic)
    service.add_message(conv.id, role="assistant", content=json.dumps(lesson))
    # Studied, not yet checked: the Today screen suggests testing it.
    mastery.record(db, user.id if user else None, payload.topic, "lesson", None, source_ref=f"conversation:{conv.id}")

    return LessonBuildResponse(**lesson, conversation_id=conv.id)


@router.post("/api/ai/lesson/stream")
def ai_lesson_stream(
    payload: LessonOutlineRequest,
    user: Optional[User] = Depends(get_learner),
) -> StreamingResponse:
    """The lesson as it is written, as Server-Sent Events: the outline first,
    then each scene the moment it is done (they are written in parallel), so
    the learner reads scene 1 while the rest are still being written.

    Frames: {"outline": {...}}, then {"scene": i, "data": {...} | null} per
    section in completion order, then {"done": true, "conversation_id": ...}.
    {"error": "..."} replaces the rest if the outline cannot be made.
    """
    if not lesson_service.is_available():
        raise HTTPException(status_code=503, detail="Local LLM not available")
    user_id = user.id if user else None

    def frames():
        from concurrent.futures import ThreadPoolExecutor, as_completed

        from ..db.base import SessionLocal

        def sse(obj: dict) -> str:
            return f"data: {json.dumps(obj, default=str)}\n\n"

        outline = lesson_service.outline(payload.topic, payload.level, payload.prior_knowledge)
        if not outline:
            yield sse({"error": "Could not generate a lesson outline"})
            return
        yield sse({"outline": outline})
        sections = outline["sections"]
        scenes: list = [None] * len(sections)
        with ThreadPoolExecutor(max_workers=4) as pool:
            futures = {
                pool.submit(
                    lesson_service.scene, outline["topic"], outline["level"], sec["title"], sec["type"],
                    sec.get("summary", ""), payload.prior_knowledge,
                ): i
                for i, sec in enumerate(sections)
            }
            for fut in as_completed(futures):
                i = futures[fut]
                try:
                    scenes[i] = fut.result()
                except Exception as exc:  # noqa: BLE001 - one scene failing leaves a retry, not a dead lesson
                    logger.warning(f"Lesson stream: scene {i} failed: {exc}")
                yield sse({"scene": i, "data": scenes[i]})

        # The same record the one-shot build keeps (the request's own session
        # is closed once streaming starts, so this one is opened here).
        db = SessionLocal()
        try:
            lesson = {**outline, "scenes": scenes}
            service = ConversationService(db)
            conv = service.create_conversation(title=outline["title"], user_id=user_id)
            service.add_message(conv.id, role="user", content=payload.topic)
            service.add_message(conv.id, role="assistant", content=json.dumps(lesson))
            mastery.record(db, user_id, payload.topic, "lesson", None, source_ref=f"conversation:{conv.id}")
            yield sse({"done": True, "conversation_id": conv.id})
        finally:
            db.close()

    return StreamingResponse(frames(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/api/ai/lesson/scene", response_model=LessonSceneResponse)
async def ai_lesson_scene(payload: LessonSceneRequest) -> LessonSceneResponse:
    """Stage 2 of the lesson pipeline: expand one outline section."""
    if not lesson_service.is_available():
        raise HTTPException(status_code=503, detail="Local LLM not available")
    scene = await asyncio.to_thread(
        lesson_service.scene,
        payload.topic,
        payload.level,
        payload.section_title,
        payload.section_type,
        payload.summary,
        payload.prior_knowledge,
    )
    if not scene:
        raise HTTPException(status_code=502, detail="Could not generate this scene")
    return LessonSceneResponse(**scene)
