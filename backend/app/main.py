"""Euclid's Window API - Main application."""
import asyncio
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
import json
import urllib.request
import urllib.error
import concurrent.futures
import time
from sqlalchemy import text
from sqlalchemy.orm import Session

from .config import get_settings
from .content import TopicCatalog
from .db import Concept, EvalRun, Resource, User, get_db, init_db
from .deps import get_current_user, get_learner, require_admin, require_user
from .logging_config import logger
from .metrics import metrics
from .middleware import MetricsMiddleware, RateLimitMiddleware
from .ai.service import GenerativeTutorService
from .routers.ai_media import (
    router as ai_media_router,
    diffusion_service,
    music_service,
)
from .routers.polya import router as polya_router
from .routers.practice import router as practice_router
from .routers.classes import router as classes_router
from .routers.syllabus import router as syllabus_router
from .routers.translate import router as translate_router
from .routers.learning import router as learning_router
from .routers.assist import router as assist_router
from .routers.library import router as library_router
from .routers.tuning import router as tuning_router
from .routers.graph import router as graph_router
from .routers.chat import router as chat_router
from .routers.voice import router as voice_router
from .routers.learn import router as learn_router
from .routers.tutor_stream import router as tutor_stream_router
from .routers.tutor_eval import router as tutor_eval_router
from .routers.quest import router as quest_router
from .routers.cards import router as cards_router
from .ai.viz_agent import VizAgent
from .ai.animation_pipeline import AnimationPipeline
from .ai.animation_story import StoryAnimator
from .ai.checker import SymbolicChecker
from .ai.handwriting import HandwritingService
from .ai.web_rag import WebMathRAG
from .ai.didactics import (
    adapt_plain_for_learner_level,
    build_learning_aids,
    build_self_correction,
    build_structured_explanations,
    compose_solution_for_mode,
    extract_learning_focus,
)
from .settings_store import SettingsStore
from .context import ContextWindowService
from .models import (
    ChatMessageRequest,
    ChatMessageResponse,
    ConceptListResponse,
    ConceptResponse,
    ContextSessionResponse,
    ContextStatsResponse,
    ConversationListResponse,
    ConversationResponse,
    EuclidEntryResponse,
    EuclidSearchResponse,
    HealthResponse,
    MessageResponse,
    MindMapLink,
    MindMapNode,
    MindMapResponse,
    ProgressListResponse,
    ProgressResponse,
    ProgressUpdateRequest,
    ResourceResponse,
    ResourceSearchResponse,
    PromptCollectionCategory,
    PromptCollectionTopic,
    PromptCollectionsResponse,
    AwesomeMathImportRequest,
    AwesomeMathImportResponse,
    TokenResponse,
    TutorRequest,
    TutorResponse,
    UserLoginRequest,
    UserRegisterRequest,
    UserResponse,
    UserUpdateRequest,
    VisualizationPayload,
    VisualizationType,
    AppSettingsResponse,
    AppSettingsUpdate,
    SettingsValidationResponse,
    ModelCheckResponse,
    SettingsTestRequest,
    SettingsTestResponse,
    OllamaModelInfo,
    OllamaModelsResponse,
    OllamaPullRequest,
    OllamaPullResponse,
    AgentInfo,
    AgentListResponse,
    EvalPromptResult,
    EvalReportResponse,
    EvalHistoryResponse,
    EvalRunSummary,
    VisualizationOnDemandRequest,
    VisualizationOnDemandResponse,
    VisualizationJobResponse,
    VisualizationJobListResponse,
    HandwritingRecognizeRequest,
    HandwritingRecognizeResponse,
    HandwritingValidateRequest,
    HandwritingValidateResponse,
    VizAgentRequest,
    VizAgentResponse,
)
from .services import (
    ConversationService,
    EuclidService,
    MathMapService,
    MindMapService,
    ProgressService,
    ResourceService,
    UserService,
    VisualizationService,
)

settings = get_settings()

BASE_DIR = Path(__file__).resolve().parents[1]
FRONTEND_DIR = BASE_DIR.parent / "frontend"
FRONTEND_NO_CACHE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    "Pragma": "no-cache",
    "Expires": "0",
}
STATIC_VIZ_DIR = BASE_DIR / "static" / "visualizations"
STATIC_MEDIA_DIR = BASE_DIR / "static" / "media"


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Initializing database...")
    init_db()
    logger.info("Database initialized")
    # Trigger model loading in background so it's warm for the first query
    import threading
    from .ai.engine import LocalLLMEngine
    def _warm_model():
        engine = LocalLLMEngine()
        if engine.is_model_available() and not engine.is_model_ready():
            logger.info(f"Warming up LLM model: {engine.model}")
            engine.warm_up()
            logger.info("LLM model warm-up triggered")
    threading.Thread(target=_warm_model, daemon=True).start()

    if settings.jwt_secret == "change-this-secret-in-production" and not settings.debug:
        logger.warning(
            "SECURITY: jwt_secret is the built-in default. "
            "Set JWT_SECRET before exposing this server beyond localhost."
        )

    _cleanup_generated_media()
    _prune_empty_guests()
    if not os.environ.get("PYTEST_CURRENT_TEST"):  # tests must not reach the network
        from .routers.practice import feed

        feed.prewarm()
        from .ai.stt import get_recognizer

        get_recognizer().load_in_background()  # first start downloads the model
        import threading

        from .ai import narration

        threading.Thread(target=narration.available, daemon=True, name="tts-load").start()
    yield
    logger.info("Shutting down...")


def _prune_empty_guests() -> None:
    from .db.base import SessionLocal
    from .services.guests import prune_empty

    db = SessionLocal()
    try:
        prune_empty(db)
    except Exception as exc:  # noqa: BLE001 - housekeeping must never block startup
        logger.warning(f"Guest pruning skipped: {exc}")
    finally:
        db.close()


def _cleanup_generated_media(ttl_days: int = 14) -> None:
    """Purge generated media/animations older than ttl_days (unbounded otherwise).

    Git-tracked files (committed demo assets) are spared; outside a git
    checkout (e.g. Docker) everything in these runtime dirs is fair game."""
    import subprocess
    import time as _time

    tracked: set = set()
    try:
        out = subprocess.run(
            ["git", "ls-files", "static/media", "static/animations"],
            cwd=BASE_DIR, capture_output=True, text=True, timeout=5,
        )
        if out.returncode == 0:
            tracked = {(BASE_DIR / p).resolve() for p in out.stdout.splitlines() if p}
    except Exception:
        pass

    cutoff = _time.time() - ttl_days * 86400
    removed = 0
    for directory in (BASE_DIR / "static" / "media", BASE_DIR / "static" / "animations"):
        if not directory.exists():
            continue
        for f in directory.iterdir():
            try:
                if f.is_file() and f.stat().st_mtime < cutoff and f.resolve() not in tracked:
                    f.unlink()
                    removed += 1
            except OSError:
                continue
    if removed:
        logger.info(f"Media cleanup: removed {removed} generated file(s) older than {ttl_days}d")


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    lifespan=lifespan,
)

catalog = TopicCatalog()
viz_service = VisualizationService()
tutor_service = GenerativeTutorService()
viz_agent = VizAgent()
settings_store = SettingsStore()
handwriting_service = HandwritingService()
symbolic_checker = SymbolicChecker()
web_rag = WebMathRAG()
context_service = ContextWindowService(persist_dir=str(BASE_DIR / "data" / "context_db"))

app.add_middleware(MetricsMiddleware)
app.add_middleware(RateLimitMiddleware)
# Names the feature each request serves, so the cloud model is used only for the chosen ones.
from .ai.cloud_usage import FeatureMiddleware, record_stored  # noqa: E402

app.add_middleware(FeatureMiddleware)
# Compress responses (the React bundle is ~1.4 MB raw, ~0.4 MB gzipped).
# Starlette skips text/event-stream, so streamed tutor answers stay live.
app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def cache_hashed_assets(request: Request, call_next):
    """Vite fingerprints every asset file name, so a file at a given URL never
    changes: let browsers keep it for a year instead of re-checking each load.
    index.html stays no-cache, so a new build is picked up immediately."""
    response = await call_next(request)
    if request.url.path.startswith("/app/assets/") and response.status_code == 200:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


@app.middleware("http")
async def guest_cookie(request: Request, call_next):
    """Give each browser a guest id when it loads the page, so its data is its
    own without logging in (see services/guests.py). Only page loads set it:
    the page's API calls then all carry the same id, and tools that call the
    API directly never mint guests."""
    response = await call_next(request)
    from .services.guests import GUEST_COOKIE

    path = request.url.path
    if request.method == "GET" and (path == "/" or path.startswith("/app")) and GUEST_COOKIE not in request.cookies:
        import uuid

        response.set_cookie(GUEST_COOKIE, uuid.uuid4().hex, max_age=2 * 365 * 86400, httponly=True, samesite="lax")
    return response
app.include_router(ai_media_router)
app.include_router(polya_router)
app.include_router(practice_router)
app.include_router(classes_router)
app.include_router(syllabus_router)
app.include_router(translate_router)
app.include_router(learning_router)
app.include_router(assist_router)
app.include_router(library_router)
app.include_router(tuning_router)
app.include_router(graph_router)
app.include_router(chat_router)
app.include_router(voice_router)
app.include_router(learn_router)
app.include_router(tutor_stream_router)
app.include_router(tutor_eval_router)
app.include_router(quest_router)
app.include_router(cards_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

if STATIC_VIZ_DIR.exists():
    app.mount("/visualizations", StaticFiles(directory=STATIC_VIZ_DIR), name="visualizations")
if STATIC_MEDIA_DIR.exists():
    app.mount("/media", StaticFiles(directory=STATIC_MEDIA_DIR), name="media")
if (FRONTEND_DIR / "vendor").exists():
    app.mount("/vendor", StaticFiles(directory=FRONTEND_DIR / "vendor"), name="vendor")

# The React app, built to frontend-react/dist. Mounted at /app as well as being
# served from / so older links and the /app#tab deep links keep working.
FRONTEND_REACT_DIST = BASE_DIR.parent / "frontend-react" / "dist"
if FRONTEND_REACT_DIST.is_dir():
    app.mount("/app", StaticFiles(directory=FRONTEND_REACT_DIST, html=True), name="react-app")
    # The bundle is built with base "/app/", so its asset URLs are absolute and
    # resolve through this mount whether the page was served from / or /app.


# =============================================================================
# Frontend HTML routes
# =============================================================================
@app.get("/", include_in_schema=False)
async def serve_react_index():
    """The React app is the application now."""
    index_path = FRONTEND_REACT_DIST / "index.html"
    if index_path.exists():
        return FileResponse(index_path, headers=FRONTEND_NO_CACHE_HEADERS)
    raise HTTPException(status_code=404, detail="Frontend not built — run `npm run build` in frontend-react")


@app.get("/embed", include_in_schema=False)
async def serve_embed():
    """Shell for the labs that stayed in vanilla JS.

    Music Lab and the two FFT labs are embedded rather than ported: Web Audio
    timing, VexFlow engraving and live recording are where a rewrite would most
    easily lose fidelity. The React Labs tab iframes this with ?tab=<id>.
    """
    embed_path = FRONTEND_DIR / "embed.html"
    if embed_path.exists():
        return FileResponse(embed_path, headers=FRONTEND_NO_CACHE_HEADERS)
    raise HTTPException(status_code=404, detail="Embed shell not found")


@app.get("/embed.css", include_in_schema=False)
async def serve_embed_css():
    return FileResponse(FRONTEND_DIR / "embed.css", headers=FRONTEND_NO_CACHE_HEADERS)


# Only the scripts the embedded labs need. Everything else the classic frontend
# served now lives in the React app.
for _name in ("music_core.js", "mozart_notes.js", "musiclab.js", "fftlab.js", "fftlab-image.js"):

    def _make_js_route(filename: str):
        async def _serve_js():
            return FileResponse(FRONTEND_DIR / filename, headers=FRONTEND_NO_CACHE_HEADERS)

        return _serve_js

    app.get(f"/{_name}", include_in_schema=False)(_make_js_route(_name))


@app.get("/euclids-window-logo.svg", include_in_schema=False)
async def serve_logo():
    return FileResponse(FRONTEND_DIR / "euclids-window-logo.svg", media_type="image/svg+xml")


@app.get("/favicon.svg", include_in_schema=False)
async def serve_favicon():
    return FileResponse(FRONTEND_DIR / "favicon.svg", media_type="image/svg+xml")


@app.get("/favicon.ico", include_in_schema=False)
async def serve_favicon_ico():
    # Browsers that probe /favicon.ico get the SVG; modern ones accept it.
    return FileResponse(FRONTEND_DIR / "favicon.svg", media_type="image/svg+xml")


# =============================================================================
# Health endpoints
# =============================================================================
@app.get("/health", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    return HealthResponse(status="healthy", version=settings.app_version)


_tutor_status: dict = {"at": 0.0, "value": None}


@app.get("/api/ai/status")
async def tutor_status() -> dict:
    """Is the tutor's language model reachable right now? A cloud provider
    counts as online; local Ollama is pinged (2 s), cached for 15 s so every
    open tab can poll it cheaply. The UI uses this for one shared offline
    notice instead of each feature failing on its own."""
    import time

    import httpx

    from .ai.engine import LocalLLMEngine

    now = time.monotonic()
    if _tutor_status["value"] is not None and now - _tutor_status["at"] < 15:
        return _tutor_status["value"]
    engine = LocalLLMEngine()
    if engine._cloud_route() is not None:
        value = {"online": True, "provider": "cloud"}
    elif not engine.base_url:
        value = {"online": False, "provider": "ollama", "detail": "No model server is configured."}
    else:
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                r = await client.get(engine.base_url.rstrip("/") + "/api/tags")
            value = {"online": r.status_code == 200, "provider": "ollama"}
            if r.status_code != 200:
                value["detail"] = f"The model server answered {r.status_code}."
        except Exception:  # noqa: BLE001 - unreachable is the answer
            value = {"online": False, "provider": "ollama", "detail": "The model server isn't reachable."}
    _tutor_status.update(at=now, value=value)
    return value


@app.get("/ready", response_model=HealthResponse)
async def readiness_check(db: Session = Depends(get_db)) -> HealthResponse:
    try:
        db.execute(text("SELECT 1"))
        return HealthResponse(status="ready", version=settings.app_version)
    except Exception as e:
        logger.error(f"Readiness check failed: {e}")
        raise HTTPException(status_code=503, detail="Database not ready")


@app.get("/metrics")
async def get_metrics():
    """Prometheus metrics endpoint."""
    from fastapi.responses import PlainTextResponse
    return PlainTextResponse(metrics.get_prometheus_format(), media_type="text/plain")


# =============================================================================
# Auth endpoints
# =============================================================================
@app.get("/api/euclid-chain")
def euclid_chain_list() -> list:
    """The propositions whose axiomatic chain can be traced."""
    from .ai.euclid_chain import summary

    return summary()


@app.get("/api/euclid-chain/{ref}")
def euclid_chain_detail(ref: str) -> dict:
    """One proposition: what it cites, what cites it, everything beneath it
    down to the postulates and common notions, and practice that uses it."""
    from .ai.euclid_chain import detail

    d = detail(ref)
    if not d:
        raise HTTPException(status_code=404, detail=f"No chain recorded for {ref}")
    return d


@app.get("/api/setup")
def setup_status(db: Session = Depends(get_db)) -> dict:
    """Whether this server still needs its administrator, so a fresh install
    can say "create the administrator account" instead of quietly hiding its
    settings from everyone."""
    has_admin = db.query(User.id).filter(User.is_admin.is_(True)).first() is not None
    return {"needs_admin": not has_admin, "admin_email_set": bool((settings.admin_email or "").strip())}


def _maybe_make_admin(db: Session, user: User, registering: bool) -> None:
    """ADMIN_EMAIL names the administrator; without it, the first account
    registered while no administrator exists becomes one."""
    if user.is_admin:
        return
    admin_email = (settings.admin_email or "").strip().lower()
    if admin_email:
        promote = user.email.lower() == admin_email
    else:
        promote = registering and db.query(User.id).filter(User.is_admin.is_(True)).first() is None
    if promote:
        user.is_admin = True
        db.commit()
        logger.info(f"Administrator: {user.email}")


def _adopt_guest_work(request: Request, db: Session, user_id: str) -> None:
    """Whatever this browser did as a guest becomes the account's."""
    from .services import guests

    guests.merge_into(db, request.cookies.get(guests.GUEST_COOKIE), user_id)


@app.post("/api/auth/register", response_model=TokenResponse)
async def register(payload: UserRegisterRequest, request: Request, db: Session = Depends(get_db)) -> TokenResponse:
    service = UserService(db)
    try:
        user = service.create_user(
            email=payload.email,
            password=payload.password,
            name=payload.name,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    token = service.create_token(user)
    _maybe_make_admin(db, user, registering=True)
    _adopt_guest_work(request, db, user.id)
    logger.info(f"User registered: {user.email}")
    return TokenResponse(
        access_token=token,
        user=UserResponse(
            id=user.id,
            is_admin=bool(user.is_admin),
            email=user.email,
            name=user.name,
            learning_level=user.learning_level,
            created_at=user.created_at.isoformat(),
        ),
    )


@app.post("/api/auth/login", response_model=TokenResponse)
async def login(payload: UserLoginRequest, request: Request, db: Session = Depends(get_db)) -> TokenResponse:
    service = UserService(db)
    user = service.authenticate(payload.email, payload.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    _maybe_make_admin(db, user, registering=False)
    _adopt_guest_work(request, db, user.id)

    token = service.create_token(user)
    logger.info(f"User logged in: {user.email}")
    return TokenResponse(
        access_token=token,
        user=UserResponse(
            id=user.id,
            is_admin=bool(user.is_admin),
            email=user.email,
            name=user.name,
            learning_level=user.learning_level,
            created_at=user.created_at.isoformat(),
        ),
    )


@app.get("/api/auth/me", response_model=UserResponse)
async def get_me(user: User = Depends(require_user)) -> UserResponse:
    return UserResponse(
        id=user.id,
        is_admin=bool(user.is_admin),
        email=user.email,
        name=user.name,
        learning_level=user.learning_level,
        created_at=user.created_at.isoformat(),
    )


@app.patch("/api/auth/me", response_model=UserResponse)
async def update_me(
    payload: UserUpdateRequest,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    service = UserService(db)
    user = service.update_profile(
        user,
        name=payload.name,
        learning_level=payload.learning_level,
    )
    return UserResponse(
        id=user.id,
        is_admin=bool(user.is_admin),
        email=user.email,
        name=user.name,
        learning_level=user.learning_level,
        created_at=user.created_at.isoformat(),
    )


# =============================================================================
# Progress endpoints
# =============================================================================
@app.get("/api/progress", response_model=ProgressListResponse)
async def list_progress(
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> ProgressListResponse:
    service = ProgressService(db)
    progress_list = service.list_progress(user.id)
    return ProgressListResponse(
        progress=[
            ProgressResponse(
                concept_slug=p.concept_slug,
                status=p.status,
                score=p.score,
                last_accessed=p.last_accessed.isoformat(),
            )
            for p in progress_list
        ]
    )


@app.put("/api/progress/{concept_slug}", response_model=ProgressResponse)
async def update_progress(
    concept_slug: str,
    payload: ProgressUpdateRequest,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> ProgressResponse:
    service = ProgressService(db)
    progress = service.update_progress(
        user_id=user.id,
        concept_slug=concept_slug,
        status=payload.status,
        score=payload.score,
    )
    return ProgressResponse(
        concept_slug=progress.concept_slug,
        status=progress.status,
        score=progress.score,
        last_accessed=progress.last_accessed.isoformat(),
    )


# =============================================================================
# Conversation endpoints
# =============================================================================
@app.post("/api/conversations", response_model=ConversationResponse)
async def create_conversation(
    title: Optional[str] = None,
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> ConversationResponse:
    service = ConversationService(db)
    conv = service.create_conversation(title=title, user_id=user.id if user else None)
    logger.info(f"Created conversation: {conv.id}")
    return ConversationResponse(
        id=conv.id,
        title=conv.title,
        created_at=conv.created_at.isoformat(),
        updated_at=conv.updated_at.isoformat(),
        messages=[],
    )


@app.get("/api/conversations", response_model=ConversationListResponse)
async def list_conversations(
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> ConversationListResponse:
    service = ConversationService(db)
    convs = service.list_conversations(user_id=user.id if user else None)
    return ConversationListResponse(
        conversations=[
            ConversationResponse(
                id=c.id,
                title=c.title,
                created_at=c.created_at.isoformat(),
                updated_at=c.updated_at.isoformat(),
                messages=[],
            )
            for c in convs
        ]
    )


@app.get("/api/conversations/{conversation_id}", response_model=ConversationResponse)
async def get_conversation(
    conversation_id: str,
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> ConversationResponse:
    service = ConversationService(db)
    conv = service.get_conversation(conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if conv.user_id != (user.id if user else None):
        # 404, not 403 — don't reveal that a conversation owned by someone
        # else exists.
        raise HTTPException(status_code=404, detail="Conversation not found")
    return ConversationResponse(
        id=conv.id,
        title=conv.title,
        created_at=conv.created_at.isoformat(),
        updated_at=conv.updated_at.isoformat(),
        messages=[
            MessageResponse(
                id=m.id,
                role=m.role,
                content=m.content,
                visualization_id=m.visualization_id,
                created_at=m.created_at.isoformat(),
            )
            for m in conv.messages
        ],
    )


# =============================================================================
# Chat endpoint
# =============================================================================
@app.post("/api/chat/message", response_model=ChatMessageResponse)
async def chat_message(
    payload: ChatMessageRequest,
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> ChatMessageResponse:
    service = ConversationService(db)

    # Get or create conversation
    conversation_id = payload.conversation_id
    if conversation_id:
        conv = service.get_conversation(conversation_id)
        if not conv:
            raise HTTPException(status_code=404, detail="Conversation not found")
    else:
        conv = service.create_conversation(
            title=payload.message[:50],
            user_id=user.id if user else None,
        )
        conversation_id = conv.id

    # Save user message
    service.add_message(conversation_id, role="user", content=payload.message)

    # Generate response
    topic = catalog.match_topic(payload.message)
    if not topic:
        tutor_result = await asyncio.to_thread(tutor_service.answer, payload.message)
        if tutor_result:
            solution, visualization = tutor_result
            viz_id = visualization.viz_id if visualization else None
            service.add_message(
                conversation_id,
                role="assistant",
                content=solution,
                visualization_id=viz_id,
            )
            return ChatMessageResponse(
                conversation_id=conversation_id,
                response_text=solution,
                related_concepts=[],
                visualization=visualization,
            )
        fallback_text = f"I don't have a specific lesson on \"{payload.message[:50]}\" yet, but I'm constantly learning! Try topics like:\n\n• Pythagorean theorem\n• Quadratic equations\n• Prime numbers\n• Fractions & rational numbers\n• Slope & linear equations\n• Exponents & logarithms\n\nOr explore the **Math Map** for 60+ topics!"
        service.add_message(conversation_id, role="assistant", content=fallback_text)
        return ChatMessageResponse(
            conversation_id=conversation_id,
            response_text=fallback_text,
            related_concepts=[],
            visualization=None,
        )

    visualization = viz_service.build_payload(catalog.build_visualization(topic))
    viz_id = visualization.viz_id if visualization else None

    service.add_message(
        conversation_id,
        role="assistant",
        content=topic["response_text"],
        visualization_id=viz_id,
    )
    logger.info(f"Topic match for conversation {conversation_id}: {topic['id']}")

    return ChatMessageResponse(
        conversation_id=conversation_id,
        response_text=topic["response_text"],
        related_concepts=topic.get("related_concepts", []),
        visualization=visualization,
    )


@app.post("/api/ai/tutor", response_model=TutorResponse)
async def ai_tutor(payload: TutorRequest) -> TutorResponse:
    def _is_followup_request(question: str, history_messages: Optional[list]) -> bool:
        q = (question or "").lower()
        followup_markers = (
            "step by step",
            "one step at a time",
            "in simpler",
            "analogy",
            "worked example",
            "2-question quiz",
            "test me",
            "derive",
            "counterexample",
            "proof-oriented",
            "i am still confused",
        )
        has_prior_turns = bool(history_messages and len(history_messages) >= 3)
        return has_prior_turns or any(marker in q for marker in followup_markers)

    def _compose_response(solution_text: str, visualization_payload):
        enriched_solution = tutor_service.enrich_with_web_context(payload.question, solution_text)
        plain, axiomatic, checks, hints = build_structured_explanations(
            payload.question, enriched_solution
        )
        plain = adapt_plain_for_learner_level(plain, payload.learner_level, payload.question)
        takeaways, next_questions = build_learning_aids(
            extract_learning_focus(payload.question), plain, checks, payload.learner_level
        )
        self_correction = build_self_correction(payload.question, checks)
        return TutorResponse(
            solution=compose_solution_for_mode(payload.response_mode, plain, axiomatic),
            plain_explanation=plain,
            axiomatic_explanation=axiomatic,
            key_takeaways=takeaways,
            next_questions=next_questions,
            checks=checks,
            improvement_hints=hints,
            self_correction=self_correction,
            response_mode=payload.response_mode,
            learner_level=payload.learner_level,
            needs_visualization=visualization_payload is not None,
            visualization=visualization_payload,
        )

    def _adapt_curated_text(question: str, text: str, topic: dict) -> str:
        """Adapt curated text to reflect query-specific parameters."""
        from app.ai.visual_planner import _extract_n_from_query
        tid = topic.get("id", "")
        if tid == "roots_of_unity":
            n = _extract_n_from_query(question.lower())
            if n >= 2:
                import math
                def _ordinal(k: int) -> str:
                    if 11 <= k % 100 <= 13:
                        return f"{k}th"
                    return f"{k}" + {1: "st", 2: "nd", 3: "rd"}.get(k % 10, "th")

                roots_lines = []
                for k in range(n):
                    angle = 2 * math.pi * k / n
                    re_p = round(math.cos(angle), 4)
                    im_p = round(math.sin(angle), 4)
                    if abs(im_p) < 1e-9:
                        roots_lines.append(f"\\(z_{k} = {re_p}\\)")
                    elif abs(re_p) < 1e-9:
                        roots_lines.append(f"\\(z_{k} = {im_p}i\\)")
                    elif im_p > 0:
                        roots_lines.append(f"\\(z_{k} = {re_p} + {im_p}i\\)")
                    else:
                        roots_lines.append(f"\\(z_{k} = {re_p} - {abs(im_p)}i\\)")
                roots_list = ", ".join(roots_lines)
                nth = _ordinal(n)
                header = (
                    f"💡 **The {n} Roots of Unity**\n\n"
                    f"The {nth} roots of unity are the {n} complex numbers "
                    f"that satisfy $$z^{{{n}}} = 1$$.\n\n"
                    f"---\n\n🧭 **Geometry**\n\n"
                    f"They lie evenly spaced on the **unit circle**, "
                    f"separated by \\(2\\pi/{n}\\) radians (= {round(360/n, 1)}°).\n\n"
                    f"The {n} roots are:\n{roots_list}\n\n"
                    f"---\n\n🧮 **Formula**\n\n"
                    f"$$z_k = e^{{2\\pi i k / {n}}},\\quad k=0,1,\\dots,{n-1}$$\n\n"
                    f"---\n\n"
                )
                _section_markers = [
                    "🎯 **Why it matters**",
                    "⚡ **",
                    "📌 **",
                    "✨ **",
                    "🛠️ **",
                    "📐 **",
                ]
                tail = ""
                for marker in _section_markers:
                    idx = text.find(marker)
                    if idx >= 0:
                        tail = text[idx:]
                        break
                return header + tail
        return text

    def _build_graceful_fallback(question: str) -> str:
        """Build a helpful response when neither curated content nor LLM is available."""
        _STOP = {
            "what", "explain", "with", "visualization", "about", "does",
            "that", "this", "from", "have", "been", "will", "would",
            "could", "should", "they", "them", "their", "there", "here",
            "some", "more", "than", "into", "also", "very", "just",
            "show", "tell", "give", "make", "like", "please", "help",
            "know", "find", "mean", "work", "many", "much",
        }
        q_lower = question.lower()
        words = re.sub(r"[^a-z0-9\s]", " ", q_lower).split()
        meaningful = [w for w in words if len(w) > 3 and w not in _STOP]

        suggestions = mathmap_service.search_topics_ranked(meaningful)[:6]

        lines = [
            f"**I don't have a curated lesson that matches \"{question.strip()}\"**, "
            "and the local language model is currently unavailable.\n",
        ]
        if suggestions:
            lines.append("Here are the **closest related topics** I can offer:\n")
            for s in suggestions:
                name = s.get("name", s.get("id", ""))
                prompts = s.get("prompts", [])
                sample = prompts[0] if prompts else ""
                lines.append(f"• **{name}**" + (f" — _{sample}_" if sample else ""))
            lines.append(
                "\nYou can explore these in the **Math Map** or **Prompts** tab, "
                "or try rephrasing your question."
            )
        else:
            lines.append(
                "Try browsing the **Math Map** or **Prompts** tabs to find a related topic, "
                "or ensure the local AI model (Ollama) is running for open-ended questions."
            )
        return "\n".join(lines)

    # --- Context window: build smart history from vector store -----------
    raw_history = [msg.model_dump() for msg in payload.history] if payload.history else None
    session_id = payload.session_id
    matched_topic_id = ""

    if session_id:
        context_service.create_session(session_id)
        await asyncio.to_thread(
            context_service.add_message, session_id, "user", payload.question
        )
        history = await asyncio.to_thread(
            context_service.build_context,
            session_id, payload.question, raw_history,
        )
    else:
        history = raw_history
    # --------------------------------------------------------------------

    followup_request = _is_followup_request(payload.question, raw_history)
    topic = catalog.match_topic(payload.question)
    _level_key = {
        "kids": "kids_content", "teen": "teen_content",
        "college": "college_content", "adult": "adult_content",
    }.get((payload.learner_level or "").strip().lower())
    has_curated_level = bool(topic and _level_key and topic.get(_level_key))

    curated_hint: str | None = None
    if topic:
        curated_hint = topic.get("response_text", "")[:500]

    # When the user's uploaded library clearly covers the question, prefer
    # the LLM + RAG path over the curated keyword matcher (which can misfire
    # on loosely related questions).
    from .ai.library import get_library

    library_override = await asyncio.to_thread(
        get_library().has_strong_match, payload.question
    )
    if library_override and topic:
        logger.info("Tutor: library match overrides curated topic '%s'", topic.get("id", ""))

    # ------------------------------------------------------------------
    # TIER 1: Curated content — instant, high-quality for FIRST question
    # Followups skip curated so the LLM can give a genuine conversational
    # response (step-by-step, simpler, etc.) instead of repeating the same text.
    # ------------------------------------------------------------------
    # "Where is X used?" is answered from X's checked uses, not X's explanation.
    from .ai.applications import is_uses_question, uses_answer

    uses_text = uses_answer(topic.get("id", ""), payload.learner_level or "teen") if topic and is_uses_question(payload.question) else ""
    if topic and not followup_request and not library_override:
        matched_topic_id = topic.get("id", "")
        dynamic_viz = tutor_service.fallback_visualization(payload.question)
        curated_viz = viz_service.build_payload(catalog.build_visualization(topic))
        visualization = dynamic_viz or curated_viz
        topic_text = uses_text or _adapt_curated_text(
            payload.question, catalog.get_response_for_level(topic, payload.learner_level), topic
        )
        if not visualization:
            visualization = await asyncio.to_thread(
                viz_agent.generate_viz, payload.question, topic_text, use_llm=False
            )
        response = _compose_response(topic_text, visualization)
        record_stored("uses" if uses_text else "lesson")
        if session_id:
            _tid = matched_topic_id
            asyncio.get_running_loop().run_in_executor(
                None,
                lambda: context_service.add_message(
                    session_id, "assistant", response.solution, topic=_tid
                ),
            )
        return response

    # ------------------------------------------------------------------
    # TIER 2: LLM reasoning — for followups and topics without curated content
    # For followups, provide the curated text as context so the LLM can
    # rephrase, simplify, or expand on it rather than repeating it verbatim.
    # ------------------------------------------------------------------
    if followup_request and topic and curated_hint:
        level_text = catalog.get_response_for_level(topic, payload.learner_level)
        curated_hint = level_text[:800] if level_text else curated_hint

    llm_text = await asyncio.to_thread(
        tutor_service.answer_reasoning,
        payload.question,
        history,
        curated_hint,
        payload.learner_level,
    )
    if llm_text:
        dynamic_viz = tutor_service.fallback_visualization(payload.question)
        curated_viz = (
            viz_service.build_payload(catalog.build_visualization(topic))
            if topic else None
        )
        # VizAgent: generate a lightweight viz from the LLM's answer text
        agent_viz = None
        if not dynamic_viz and not curated_viz:
            agent_viz = await asyncio.to_thread(
                viz_agent.generate_viz, payload.question, llm_text, use_llm=False
            )
        visualization = dynamic_viz or curated_viz or agent_viz
        response = _compose_response(llm_text, visualization)
        if session_id:
            _tid = topic.get("id", "") if topic else ""
            asyncio.get_running_loop().run_in_executor(
                None,
                lambda: context_service.add_message(
                    session_id, "assistant", response.solution, topic=_tid
                ),
            )
        return response

    # ------------------------------------------------------------------
    # TIER 3: Legacy JSON-plan LLM path (multi-agent / coordinator)
    # ------------------------------------------------------------------
    followup_prompt = payload.question
    if followup_request:
        focus = extract_learning_focus(payload.question)
        followup_prompt = (
            f"{payload.question}\n\n"
            f"Context focus: {focus}.\n"
            "Do not repeat the same explanation verbatim. Continue the learning flow: "
            "1) one concise recap sentence, 2) one deeper step, 3) one worked example or quick check."
        )
    result = await asyncio.to_thread(tutor_service.answer, followup_prompt, history)
    if not result:
        if topic:
            visualization = viz_service.build_payload(catalog.build_visualization(topic))
            topic_text = catalog.get_response_for_level(topic, payload.learner_level)
            if followup_request:
                topic_text = (
                    "**Note:** The local AI model is warming up, so I can't "
                    "rephrase the explanation yet. Here's the core lesson again "
                    "— try your follow-up question in a moment when the model is ready.\n\n---\n\n"
                    + topic_text
                )
            response = _compose_response(topic_text, visualization)
            if session_id:
                _ftid = topic.get("id", "")
                asyncio.get_running_loop().run_in_executor(
                    None,
                    lambda: context_service.add_message(
                        session_id, "assistant", response.solution, topic=_ftid
                    ),
                )
            return response
        fallback_text = _build_graceful_fallback(payload.question)
        return _compose_response(fallback_text, None)
    solution, visualization = result
    if visualization is None:
        visualization = tutor_service.fallback_visualization(payload.question)
    if visualization is None:
        visualization = await asyncio.to_thread(
            viz_agent.generate_viz, payload.question, solution, use_llm=False
        )
    response = _compose_response(solution, visualization)
    if session_id:
        asyncio.get_running_loop().run_in_executor(
            None,
            lambda: context_service.add_message(session_id, "assistant", response.solution),
        )
    return response


@app.post("/api/ai/handwriting/recognize", response_model=HandwritingRecognizeResponse)
async def ai_handwriting_recognize(payload: HandwritingRecognizeRequest) -> HandwritingRecognizeResponse:
    try:
        text, confidence = handwriting_service.recognize(payload.image_data)
        message = "Converted rough-pad handwriting to typed text."
        if not text.strip():
            message = "Could not confidently read handwriting. Try writing larger or darker."
        return HandwritingRecognizeResponse(text=text, confidence=confidence, message=message)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.warning(f"Handwriting recognition failed: {exc}")
        raise HTTPException(status_code=400, detail="Failed to decode or process handwriting image.") from exc


@app.post("/api/ai/handwriting/validate", response_model=HandwritingValidateResponse)
async def ai_handwriting_validate(payload: HandwritingValidateRequest) -> HandwritingValidateResponse:
    checks = symbolic_checker.run(payload.question, payload.answer_text)
    pass_count = sum(1 for check in checks if check.status == "pass")
    total = len(checks) or 1
    pass_rate = round(pass_count / total, 3)
    status = "pass" if pass_rate >= 0.75 else "warn"
    message = "Validation complete."
    rag_feedback = []
    if status == "warn":
        snippets = web_rag.retrieve(payload.question, limit=2)
        if snippets:
            rag_feedback = [
                f"{item.title}: {item.snippet.split('.')[0].strip()} ({item.url})"
                for item in snippets
            ]
            message = "Validation completed with warnings. Added web references to help self-check."
    return HandwritingValidateResponse(
        status=status,
        pass_rate=pass_rate,
        checks=checks,
        rag_feedback=rag_feedback,
        message=message,
    )


# =============================================================================
# Context window endpoints
# =============================================================================
@app.post("/api/context/session", response_model=ContextSessionResponse)
async def context_create_session(
    session_id: Optional[str] = None,
) -> ContextSessionResponse:
    sid = context_service.create_session(session_id)
    sess = context_service.get_session(sid)
    return ContextSessionResponse(
        session_id=sid,
        message_count=sess.get("message_count", 0) if sess else 0,
        created_at=sess.get("created_at") if sess else None,
        last_active=sess.get("last_active") if sess else None,
    )


@app.get("/api/context/session/{session_id}", response_model=ContextSessionResponse)
async def context_get_session(session_id: str) -> ContextSessionResponse:
    sess = context_service.get_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found")
    return ContextSessionResponse(
        session_id=sess["id"],
        message_count=sess.get("message_count", 0),
        created_at=sess.get("created_at"),
        last_active=sess.get("last_active"),
    )


@app.delete("/api/context/session/{session_id}")
async def context_clear_session(session_id: str):
    context_service.clear_session(session_id)
    return {"status": "cleared", "session_id": session_id}


@app.get("/api/context/stats", response_model=ContextStatsResponse)
async def context_stats() -> ContextStatsResponse:
    stats = context_service.get_stats()
    return ContextStatsResponse(**stats)


def _pick_animation_scene(question: str) -> Optional[str]:
    q = (question or "").lower()
    mapping = [
        ("eigen", "EigenTransform"),
        ("taylor", "TaylorApproximation"),
        ("polar", "PolarCoordinatesIntro"),
        ("fft", "FFTIntuition"),
        ("dft", "FFTIntuition"),
        ("euler", "EulerIdentityCircle"),
    ]
    for token, scene in mapping:
        if token in q:
            return scene
    return None


@app.post("/api/ai/visualize", response_model=VisualizationOnDemandResponse)
async def ai_visualize(payload: VisualizationOnDemandRequest) -> VisualizationOnDemandResponse:
    if payload.style == "diagram":
        if payload.async_render:
            job = tutor_service.start_diagram_job(payload.question)
            if job.get("status") == "completed" and job.get("visualization"):
                return VisualizationOnDemandResponse(
                    message="Generated diagram from deterministic visualization planner.",
                    visualization=job.get("visualization"),
                    visualization_job_id=job.get("id"),
                    status="completed",
                    progress=100,
                )
            return VisualizationOnDemandResponse(
                message="Diagram generation started in background.",
                visualization=None,
                visualization_job_id=job.get("id"),
                status=job.get("status"),
                progress=job.get("progress"),
                error=job.get("error"),
            )
        viz = tutor_service.fallback_visualization(payload.question)
        if viz:
            return VisualizationOnDemandResponse(
                message="Generated diagram from deterministic visualization planner.",
                visualization=viz,
            )
        result = await asyncio.to_thread(
            tutor_service.answer, f"{payload.question}. Provide a visualization.", None
        )
        if result and result[1]:
            return VisualizationOnDemandResponse(
                message="Generated diagram from tutor visualization pipeline.",
                visualization=result[1],
            )
        return VisualizationOnDemandResponse(
            message="No diagram plan available for this topic yet.",
            visualization=None,
            status="not_found",
            progress=0,
        )

    # payload.style == "animation"
    # Story mode: a multi-act narrated video, always a background job.
    if payload.mode == "story" and payload.async_render:
        job = manim_service.start_task(
            payload.question,
            lambda job_id, progress: story_animator.generate(
                payload.question, payload.context, payload.learner_level, job_id, progress,
                narrate=payload.narrate, prior_knowledge=payload.prior_knowledge,
            ),
        )
        return VisualizationOnDemandResponse(
            message="Story animation started in background.",
            animation_id=job["id"],
            status=job["status"],
            progress=job["progress"],
        )

    # Quick mode: try pre-built scene first, then dynamic pipeline
    scene_name = _pick_animation_scene(payload.question)

    # --- Path A: pre-built named scene ---
    if scene_name:
        if payload.async_render:
            job = manim_service.start_render_animation(
                scene_name=scene_name,
                quality=payload.quality,
                output_format=payload.output_format,
            )
            if job.get("status") == "completed" and job.get("url"):
                viz = VisualizationPayload(
                    viz_id=job["id"],
                    viz_type=VisualizationType.manim,
                    title=f"Animation: {scene_name}",
                    data={"url": job["url"], "format": job.get("format") or payload.output_format},
                )
                return VisualizationOnDemandResponse(
                    message="Animation already available.",
                    visualization=viz,
                    animation_id=job.get("id"),
                    status="completed",
                    progress=100,
                )
            return VisualizationOnDemandResponse(
                message="Animation render started in background.",
                visualization=None,
                animation_id=job.get("id"),
                status=job.get("status"),
                progress=job.get("progress"),
                error=job.get("error"),
            )
        result = manim_service.render_animation(
            scene_name=scene_name, quality=payload.quality, output_format=payload.output_format
        )
        if result.get("status") == "completed" and result.get("url"):
            viz = VisualizationPayload(
                viz_id=result["id"],
                viz_type=VisualizationType.manim,
                title=f"Animation: {scene_name}",
                data={"url": result["url"], "format": result.get("format") or payload.output_format},
            )
            return VisualizationOnDemandResponse(
                message="Animation rendered successfully.",
                visualization=viz,
            )

    # --- Path B: dynamic animation pipeline (template + LLM) ---
    logger.info("ai_visualize: using dynamic animation pipeline for %r", payload.question)
    pipeline_viz = await asyncio.to_thread(
        animation_pipeline.generate,
        payload.question,
        payload.context,
        learner_level=payload.learner_level,
        quality=payload.quality,
        output_format=payload.output_format,
    )
    if pipeline_viz:
        return VisualizationOnDemandResponse(
            message=f"Animation generated via dynamic pipeline ({pipeline_viz.data.get('pipeline_source', 'unknown')}).",
            visualization=pipeline_viz,
            animation_id=pipeline_viz.viz_id,
            status="completed",
            progress=100,
        )

    return VisualizationOnDemandResponse(
        message="Could not generate an animation for this topic. Try a diagram instead.",
        visualization=None,
        status="not_found",
        progress=0,
    )


@app.post("/api/ai/animate")
async def ai_animate(payload: VisualizationOnDemandRequest):
    """Generate a dynamic Manim animation via the template + LLM pipeline.

    This always uses the AnimationPipeline (skipping pre-built scene lookup).
    """
    pipeline_viz = await asyncio.to_thread(
        animation_pipeline.generate,
        payload.question,
        payload.context,
        learner_level=payload.learner_level,
        quality=payload.quality,
        output_format=payload.output_format,
    )
    if pipeline_viz:
        return {
            "status": "completed",
            "message": f"Animation generated ({pipeline_viz.data.get('pipeline_source', 'unknown')})",
            "visualization": pipeline_viz.model_dump(),
            "animation_id": pipeline_viz.viz_id,
        }
    return {
        "status": "error",
        "message": "Animation pipeline could not generate code for this topic.",
        "visualization": None,
    }


@app.get("/api/ai/animate/templates")
async def list_animation_templates():
    """List available template-based animation topics."""
    from .ai.manim_templates import TOPIC_TEMPLATE_MAP
    return {
        "templates": [
            {"key": k, "template": v[0]}
            for k, v in TOPIC_TEMPLATE_MAP.items()
        ]
    }


from pydantic import BaseModel as _PydanticBase


class MatrixAnimateRequest(_PydanticBase):
    matrix: list[list[float]]
    title: str = "Linear Transformation"


@app.post("/api/matrix/animate")
async def matrix_animate(payload: MatrixAnimateRequest):
    """Render a Manim linear-transformation animation for an arbitrary matrix."""
    from .ai.manim_templates import fill_template
    from .ai.executor import VisualizationExecutor

    m = payload.matrix
    n = len(m)
    if n not in (2, 3) or any(len(row) != n for row in m):
        raise HTTPException(status_code=422, detail="Matrix must be 2×2 or 3×3.")

    rows_tex = [" & ".join(f"{v:g}" for v in row) for row in m]
    matrix_tex = r"\begin{bmatrix} " + r" \\ ".join(rows_tex) + r" \end{bmatrix}"

    int_matrix = [[int(v) if v == int(v) else v for v in row] for row in m]

    code = fill_template("LINEAR_TRANSFORM", {
        "title": payload.title,
        "matrix": int_matrix,
        "matrix_tex": matrix_tex,
    })

    executor = VisualizationExecutor()
    viz, error = await asyncio.to_thread(
        executor.execute_manim_detailed, code, payload.title
    )

    if viz:
        return {
            "status": "completed",
            "visualization": viz.model_dump(),
        }
    detail = error.strip().splitlines()[-1][:300] if error and error.strip() else ""
    return {
        "status": "error",
        "message": "Manim render failed" + (f": {detail}" if detail else "."),
        "visualization": None,
    }


@app.post("/api/ai/viz-agent", response_model=VizAgentResponse)
async def ai_viz_agent(payload: VizAgentRequest) -> VizAgentResponse:
    """Generate a lightweight visualization from a question + answer text.

    Uses heuristic extraction first, then optionally the LLM.
    Returns a VisualizationPayload (Plotly, Mermaid, or geometric).
    """
    result = await asyncio.to_thread(
        viz_agent.generate_viz,
        payload.question,
        payload.answer_text,
        use_llm=payload.use_llm,
    )
    source = "none"
    if result:
        source = "heuristic"
    return VizAgentResponse(visualization=result, source=source)


def _settings_response() -> AppSettingsResponse:
    from .ai.providers import CLOUD_PROVIDERS

    # Serve *configured* values: a settings form must round-trip what the user
    # chose, not fast mode's derived model / multi-agent overrides, or writing
    # the form back would persist them permanently. The derived values are
    # reported separately, read-only, so the UI can still show what will run.
    configured = settings_store.get_configured_settings()
    effective = settings_store.get_effective_settings()
    configured["cloud_keys_set"] = {
        provider: bool(configured.get(meta["key_setting"]))
        for provider, meta in CLOUD_PROVIDERS.items()
    }
    # Never send raw API keys to the frontend.
    for meta in CLOUD_PROVIDERS.values():
        configured.pop(meta["key_setting"], None)
    configured["effective_llm_model"] = effective["local_llm_model"]
    configured["effective_multi_agent_enabled"] = effective["local_multi_agent_enabled"]
    return AppSettingsResponse(**configured)


@app.get("/api/settings", response_model=AppSettingsResponse)
async def get_app_settings() -> AppSettingsResponse:
    return _settings_response()


@app.put("/api/settings", response_model=AppSettingsResponse, dependencies=[Depends(require_admin)])
async def update_app_settings(payload: AppSettingsUpdate) -> AppSettingsResponse:
    settings_store.update(payload.model_dump(exclude_unset=True))
    return _settings_response()


@app.get("/api/settings/cloud-usage", dependencies=[Depends(require_admin)])
async def cloud_usage() -> dict:
    """The features that may use the cloud model, which are on, and their calls and tokens (today, last 7 days)."""
    from .ai.cloud_usage import BALANCED, FEATURES, enabled_features, summary

    on = set(enabled_features(settings_store.get_configured_settings()))
    usage = summary()
    return {
        "balanced": BALANCED,
        "features": [{"id": f, "label": label, "about": about, "cloud": f in on, "default": default, "usage": usage[f]}
                     for f, label, about, _, default in FEATURES],
    }


@app.get("/api/usage", dependencies=[Depends(require_admin)])
async def usage_report(days: int = 30) -> dict:
    """Model calls, tokens and estimated cost: today, 7 days, this month (projected), and by day, feature and model."""
    from .ai.cloud_usage import report

    return report(settings_store.get_configured_settings(), days=max(1, min(days, 365)))


from pydantic import Field  # noqa: E402


class PriceIn(_PydanticBase):
    model: str = Field(..., min_length=1, max_length=120)
    input: float = Field(..., ge=0, le=10000)   # US$ per million input tokens
    output: float = Field(..., ge=0, le=10000)  # US$ per million output tokens
    provider: str = Field("", max_length=40)
    source: str = Field("", max_length=200)


@app.put("/api/usage/prices", dependencies=[Depends(require_admin)])
async def set_price(body: PriceIn) -> dict:
    """Set a model's price (prices change; the defaults carry their source and date)."""
    from datetime import date as _date

    current = dict(settings_store.read().get("model_prices") or {})
    current[body.model] = {"input": body.input, "output": body.output, "provider": body.provider,
                           "source": body.source or "set in the app",
                           "as_of": _date.today().isoformat()}
    settings_store.update({"model_prices": current})
    return {"model": body.model, **current[body.model]}


@app.post("/api/settings/test-llm", response_model=ModelCheckResponse, dependencies=[Depends(require_admin)])
async def test_llm_provider() -> ModelCheckResponse:
    """Verify the currently selected model provider actually responds."""
    from .ai.engine import LocalLLMEngine
    from .ai.providers import CLOUD_PROVIDERS, resolve_cloud_model, test_cloud_provider

    effective = settings_store.get_effective_settings()
    provider = (effective.get("llm_provider") or "ollama").strip().lower()
    if provider == "ollama" or provider not in CLOUD_PROVIDERS:
        engine = LocalLLMEngine()
        ok = engine.is_model_available()
        return ModelCheckResponse(
            available=ok,
            message="Local Ollama model is available." if ok else "Local Ollama model not found.",
        )
    model = resolve_cloud_model(provider, effective.get("cloud_llm_model"))
    api_key = effective.get(CLOUD_PROVIDERS[provider]["key_setting"]) or ""
    ok, message = await asyncio.to_thread(test_cloud_provider, provider, model, api_key)
    return ModelCheckResponse(available=ok, message=message)


@app.get("/api/settings/validate", response_model=SettingsValidationResponse)
async def validate_app_settings() -> SettingsValidationResponse:
    effective = settings_store.get_effective_settings()
    ollama_check = _check_ollama_model(effective.get("local_llm_model"))
    diffusion_check = _check_hf_model(effective.get("local_diffusion_model"))
    music_check = _check_hf_model(effective.get("local_music_model"))
    return SettingsValidationResponse(
        ollama_model=ollama_check,
        diffusion_model=diffusion_check,
        music_model=music_check,
    )


@app.post("/api/settings/test", response_model=SettingsTestResponse, dependencies=[Depends(require_admin)])
async def test_app_settings(payload: SettingsTestRequest) -> SettingsTestResponse:
    target = payload.target
    effective = settings_store.get_effective_settings()

    if target == "ollama":
        check = _check_ollama_model(effective.get("local_llm_model"))
        return SettingsTestResponse(success=check.available, message=check.message)

    if target == "diffusion":
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(
                diffusion_service.generate, "Simple geometric diagram, clean and minimal"
            )
            try:
                ok = future.result(timeout=8)
            except concurrent.futures.TimeoutError:
                return SettingsTestResponse(
                    success=False,
                    message="Diffusion test timed out (model may still be loading)",
                )
        return SettingsTestResponse(
            success=bool(ok),
            message="Diffusion test succeeded" if ok else "Diffusion test failed",
        )

    if target == "music":
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(
                music_service.generate, "A short classical arpeggio", 3
            )
            try:
                ok = future.result(timeout=8)
            except concurrent.futures.TimeoutError:
                return SettingsTestResponse(
                    success=False,
                    message="Music test timed out (model may still be loading)",
                )
        return SettingsTestResponse(
            success=bool(ok),
            message="Music test succeeded" if ok else "Music test failed",
        )

    raise HTTPException(status_code=400, detail="Unknown test target")


RECOMMENDED_MODELS = [
    {
        "name": "qwen2.5:1.5b",
        "label": "Qwen 2.5 1.5B",
        "size_gb": 1.0,
        "tier": "cpu-light",
        "description": "Fast on CPU. Good general math. ~1 GB.",
        "speed_hint": "~2-5 tok/s on CPU",
    },
    {
        "name": "qwen2.5:3b",
        "label": "Qwen 2.5 3B",
        "size_gb": 2.0,
        "tier": "cpu",
        "description": "Better quality. Needs 4+ GB RAM for Ollama.",
        "speed_hint": "~1-3 tok/s on CPU, ~15 tok/s on GPU",
    },
    {
        "name": "phi4-mini",
        "label": "Phi-4 Mini 3.8B",
        "size_gb": 2.5,
        "tier": "cpu",
        "description": "Strong reasoning, MIT license. 128K context.",
        "speed_hint": "~1-2 tok/s on CPU, ~20 tok/s on GPU",
    },
    {
        "name": "phi4-mini-reasoning",
        "label": "Phi-4 Mini Reasoning 3.8B",
        "size_gb": 2.5,
        "tier": "gpu",
        "description": "Best math (94.6% Math-500). Chain-of-thought. Needs GPU.",
        "speed_hint": "Too slow on CPU, ~15 tok/s on GPU",
    },
    {
        "name": "qwen2.5-math:7b",
        "label": "Qwen 2.5 Math 7B",
        "size_gb": 4.7,
        "tier": "gpu",
        "description": "Math-specialized 7B. Excellent quality.",
        "speed_hint": "~25 tok/s on GPU",
    },
    {
        "name": "llama3.1:8b",
        "label": "Llama 3.1 8B",
        "size_gb": 4.9,
        "tier": "gpu",
        "description": "Strong general-purpose. Good for broad topics.",
        "speed_hint": "~20 tok/s on GPU",
    },
    {
        "name": "qwen2.5:14b",
        "label": "Qwen 2.5 14B",
        "size_gb": 9.0,
        "tier": "gpu-large",
        "description": "High quality across all math topics. Needs 12+ GB VRAM.",
        "speed_hint": "~15 tok/s on large GPU",
    },
    {
        "name": "deepseek-r1:14b",
        "label": "DeepSeek R1 14B",
        "size_gb": 9.0,
        "tier": "gpu-large",
        "description": "Top reasoning. Chain-of-thought. Needs 12+ GB VRAM.",
        "speed_hint": "~12 tok/s on large GPU",
    },
]


@app.get("/api/settings/models", response_model=OllamaModelsResponse)
async def list_ollama_models() -> OllamaModelsResponse:
    """List models available in Ollama and recommended models for download."""
    base_url = settings.local_llm_base_url
    available: list[OllamaModelInfo] = []
    loaded_names: set[str] = set()

    if base_url:
        try:
            ps_url = f"{base_url.rstrip('/')}/api/ps"
            with urllib.request.urlopen(ps_url, timeout=3) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                loaded_names = {m.get("name", "") for m in data.get("models", [])}
        except Exception:
            pass

        try:
            tags_url = f"{base_url.rstrip('/')}/api/tags"
            with urllib.request.urlopen(tags_url, timeout=3) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                for m in data.get("models", []):
                    name = m.get("name", "")
                    size = m.get("size", 0) / 1e9
                    available.append(OllamaModelInfo(
                        name=name,
                        size_gb=round(size, 1),
                        loaded=any(name in ln for ln in loaded_names),
                    ))
        except Exception:
            pass

    return OllamaModelsResponse(
        available=available,
        recommended=RECOMMENDED_MODELS,
    )


@app.post("/api/settings/models/pull", response_model=OllamaPullResponse, dependencies=[Depends(require_admin)])
async def pull_ollama_model(payload: OllamaPullRequest) -> OllamaPullResponse:
    """Pull (download) a model into Ollama."""
    base_url = settings.local_llm_base_url
    if not base_url:
        return OllamaPullResponse(success=False, message="Ollama base URL not configured")

    url = f"{base_url.rstrip('/')}/api/pull"
    body = json.dumps({"name": payload.model, "stream": False}).encode("utf-8")
    req = urllib.request.Request(
        url, data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=600) as resp:
            result = json.loads(resp.read().decode("utf-8"))
            status = result.get("status", "")
            return OllamaPullResponse(
                success="success" in status.lower() or status == "",
                message=f"Model '{payload.model}' pulled successfully",
            )
    except Exception as exc:
        return OllamaPullResponse(success=False, message=str(exc)[:200])


@app.get("/api/agents", response_model=AgentListResponse)
async def list_agents() -> AgentListResponse:
    effective = settings_store.get_effective_settings()
    agents = [
        AgentInfo(
            id="tutor",
            name="Local Tutor",
            status="enabled" if effective.get("local_ai_enabled") else "disabled",
            details=f"Model: {effective.get('local_llm_model')}",
        ),
        AgentInfo(
            id="planner_agent",
            name="Planner Agent",
            status="enabled" if effective.get("local_multi_agent_enabled") else "disabled",
            details="Creates initial plan",
        ),
        AgentInfo(
            id="intuition_agent",
            name="Intuition Agent",
            status="enabled" if effective.get("local_multi_agent_enabled") else "disabled",
            details="Adds intuition section",
        ),
        AgentInfo(
            id="examples_agent",
            name="Examples Agent",
            status="enabled" if effective.get("local_multi_agent_enabled") else "disabled",
            details="Adds examples section",
        ),
        AgentInfo(
            id="proof_agent",
            name="Proof Agent",
            status="enabled" if effective.get("local_multi_agent_enabled") else "disabled",
            details="Adds proof sketch",
        ),
        AgentInfo(
            id="visualization_agent",
            name="Visualization Agent",
            status="enabled" if effective.get("local_multi_agent_enabled") else "disabled",
            details="Adds visualization idea",
        ),
        AgentInfo(
            id="history_agent",
            name="History Agent",
            status="enabled" if effective.get("local_multi_agent_enabled") else "disabled",
            details="Adds historical context",
        ),
        AgentInfo(
            id="web_research_agent",
            name="Web Research RAG Agent",
            status=(
                "enabled"
                if effective.get("local_multi_agent_enabled") and effective.get("local_web_rag_enabled", True)
                else "disabled"
            ),
            details="Retrieves focused web snippets for long-tail math topics",
        ),
        AgentInfo(
            id="visualization",
            name="Visualization Executor",
            status="enabled",
            details="Plotly + Manim",
        ),
        AgentInfo(
            id="diffusion",
            name="Diffusion Image",
            status="enabled" if effective.get("local_media_enabled") else "disabled",
            details=f"Model: {effective.get('local_diffusion_model')}",
        ),
        AgentInfo(
            id="music",
            name="Music Generator",
            status="enabled" if effective.get("local_media_enabled") else "disabled",
            details=f"Model: {effective.get('local_music_model')}",
        ),
    ]
    return AgentListResponse(agents=[_attach_metrics(agent) for agent in agents])


def _compute_eval_report(
    live: bool, per_prompt_timeout_ms: int, run_label: Optional[str] = None, run_tags: Optional[list[str]] = None
) -> EvalReportResponse:
    prompts = [
        "Explain eigenvalues with visualization",
        "Explain the Pythagorean theorem",
        "Show a number line",
        "Explain base conversion",
        "Graph a parabola",
        "Explain vectors",
        "Explain integral",
        "Explain probability",
        "Explain polar coordinates",
        "Explain Taylor series",
        "Explain roots of unity",
        "Explain FFT and DFT",
    ]
    results: list[EvalPromptResult] = []
    total_duration = 0
    visual_count = 0
    total_pass_rate = 0.0
    timeout_count = 0
    error_count = 0
    latency_histogram = {"lt_500ms": 0, "500_to_1000ms": 0, "1000_to_2000ms": 0, "gte_2000ms": 0}

    for prompt in prompts:
        start = time.perf_counter()
        timed_out = False
        source = "catalog"
        error = None
        solution_text = ""
        has_viz = False

        if live:
            source = "live"
            timeout_s = per_prompt_timeout_ms / 1000.0
            executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
            try:
                future = executor.submit(tutor_service.answer, prompt, None)
                answer = future.result(timeout=timeout_s)
                if answer:
                    solution_text, visualization = answer
                    has_viz = visualization is not None
                    if not has_viz:
                        has_viz = tutor_service.fallback_visualization(prompt) is not None
                else:
                    # Soft fallback to catalog when live tutor unavailable.
                    source = "fallback"
            except concurrent.futures.TimeoutError:
                # A timeout is a failure of the live model: it is not scored on
                # the catalog text, and not counted again as an error.
                timed_out = True
                timeout_count += 1
                error = "timeout"
                source = "timeout"
            except Exception as exc:
                error_count += 1
                error = str(exc)[:200]
                source = "fallback"
            finally:
                # Never block on a slow LLM call: a timed-out prompt's thread
                # is abandoned (it dies when the call returns) instead of
                # being joined, so the per-prompt timeout is a real bound.
                executor.shutdown(wait=False, cancel_futures=True)

        if source == "timeout":
            pass
        elif source != "live":
            topic = catalog.match_topic(prompt)
            if topic:
                solution_text = topic["response_text"]
                has_viz = (
                    viz_service.build_payload(catalog.build_visualization(topic)) is not None
                    or tutor_service.visual_planner.is_visual_topic(prompt)
                )
            else:
                # Deterministic, fast eval path (no LLM calls).
                solution_text = "No catalog lesson matched; deep evaluation requires live tutor mode."
                has_viz = tutor_service.visual_planner.is_visual_topic(prompt)

        checks = build_structured_explanations(prompt, solution_text)[2] if not timed_out else []
        warning_count = sum(1 for c in checks if c.status == "warn")
        pass_count = sum(1 for c in checks if c.status == "pass")
        pass_rate = pass_count / max(1, len(checks))
        duration_ms = int((time.perf_counter() - start) * 1000)

        if duration_ms < 500:
            latency_histogram["lt_500ms"] += 1
        elif duration_ms < 1000:
            latency_histogram["500_to_1000ms"] += 1
        elif duration_ms < 2000:
            latency_histogram["1000_to_2000ms"] += 1
        else:
            latency_histogram["gte_2000ms"] += 1

        total_duration += duration_ms
        total_pass_rate += pass_rate
        if has_viz:
            visual_count += 1

        results.append(
            EvalPromptResult(
                prompt=prompt,
                duration_ms=duration_ms,
                has_visualization=has_viz,
                checks_pass_rate=round(pass_rate, 4),
                warning_count=warning_count,
                source=source,
                timed_out=timed_out,
                error=error,
            )
        )

    total_prompts = len(results)
    return EvalReportResponse(
        total_prompts=total_prompts,
        avg_duration_ms=int(total_duration / max(1, total_prompts)),
        visualization_coverage=round(visual_count / max(1, total_prompts), 4),
        avg_checks_pass_rate=round(total_pass_rate / max(1, total_prompts), 4),
        mode="live" if live else "catalog",
        run_label=run_label,
        run_tags=run_tags or [],
        timeout_count=timeout_count,
        error_count=error_count,
        latency_histogram=latency_histogram,
        results=results,
    )


def _save_eval_run(db: Session, report: EvalReportResponse) -> EvalRun:
    run = EvalRun(
        mode=report.mode,
        total_prompts=report.total_prompts,
        avg_duration_ms=report.avg_duration_ms,
        visualization_coverage=report.visualization_coverage,
        avg_checks_pass_rate=report.avg_checks_pass_rate,
        timeout_count=report.timeout_count,
        error_count=report.error_count,
        report_json=json.dumps(report.model_dump()),
    )
    db.add(run)
    db.commit()
    db.refresh(run)
    return run


# A plain def, so FastAPI runs it on a worker thread: a live run can take
# minutes and must not block every other request meanwhile.
@app.get("/api/eval/report", response_model=EvalReportResponse)
def eval_report(
    live: bool = Query(False, description="Run live tutor pipeline for each prompt"),
    per_prompt_timeout_ms: int = Query(
        2500, ge=200, le=30000, description="Per-prompt timeout for live eval mode"
    ),
    run_label: Optional[str] = Query(None, description="Optional label for this evaluation run"),
    run_tags: Optional[str] = Query(None, description="Comma-separated tags for this evaluation run"),
    persist: bool = Query(True, description="Persist report for trend history"),
    db: Session = Depends(get_db),
) -> EvalReportResponse:
    tags = [t.strip() for t in (run_tags or "").split(",") if t.strip()]
    report = _compute_eval_report(
        live=live,
        per_prompt_timeout_ms=per_prompt_timeout_ms,
        run_label=run_label,
        run_tags=tags,
    )
    if persist:
        _save_eval_run(db, report)
    return report


@app.get("/api/eval/history", response_model=EvalHistoryResponse)
async def eval_history(
    limit: int = Query(20, ge=1, le=200),
    mode: Optional[str] = Query(None),
    tag: Optional[str] = Query(None),
    label_contains: Optional[str] = Query(None),
    db: Session = Depends(get_db),
) -> EvalHistoryResponse:
    if mode and mode not in ("catalog", "live"):
        mode = None
    tag = tag or None
    label_contains = label_contains or None
    rows = db.query(EvalRun).order_by(EvalRun.created_at.desc()).limit(limit).all()
    runs = []
    for row in rows:
        payload = {}
        if row.report_json:
            try:
                payload = json.loads(row.report_json)
            except Exception:
                payload = {}
        summary = EvalRunSummary(
            id=row.id,
            mode=row.mode,
            run_label=payload.get("run_label"),
            run_tags=payload.get("run_tags") or [],
            total_prompts=row.total_prompts,
            avg_duration_ms=row.avg_duration_ms,
            visualization_coverage=row.visualization_coverage,
            avg_checks_pass_rate=row.avg_checks_pass_rate,
            timeout_count=row.timeout_count,
            error_count=row.error_count,
            created_at=row.created_at,
        )
        if mode and summary.mode != mode:
            continue
        if tag and tag not in summary.run_tags:
            continue
        if label_contains and label_contains.lower() not in (summary.run_label or "").lower():
            continue
        runs.append(summary)
    return EvalHistoryResponse(runs=runs)


@app.get("/api/eval/compare")
async def eval_compare(
    run_a_id: str = Query(...),
    run_b_id: str = Query(...),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    row_a = db.query(EvalRun).filter(EvalRun.id == run_a_id).first()
    row_b = db.query(EvalRun).filter(EvalRun.id == run_b_id).first()
    if not row_a or not row_b:
        raise HTTPException(status_code=404, detail="One or both eval runs not found")

    payload_a = EvalReportResponse(**json.loads(row_a.report_json))
    payload_b = EvalReportResponse(**json.loads(row_b.report_json))

    return {
        "run_a": {
            "id": row_a.id,
            "label": payload_a.run_label,
            "mode": payload_a.mode,
            "avg_duration_ms": payload_a.avg_duration_ms,
            "avg_checks_pass_rate": payload_a.avg_checks_pass_rate,
            "visualization_coverage": payload_a.visualization_coverage,
            "timeout_count": payload_a.timeout_count,
            "error_count": payload_a.error_count,
        },
        "run_b": {
            "id": row_b.id,
            "label": payload_b.run_label,
            "mode": payload_b.mode,
            "avg_duration_ms": payload_b.avg_duration_ms,
            "avg_checks_pass_rate": payload_b.avg_checks_pass_rate,
            "visualization_coverage": payload_b.visualization_coverage,
            "timeout_count": payload_b.timeout_count,
            "error_count": payload_b.error_count,
        },
        "delta": {
            "avg_duration_ms": payload_b.avg_duration_ms - payload_a.avg_duration_ms,
            "avg_checks_pass_rate": round(
                payload_b.avg_checks_pass_rate - payload_a.avg_checks_pass_rate, 4
            ),
            "visualization_coverage": round(
                payload_b.visualization_coverage - payload_a.visualization_coverage, 4
            ),
            "timeout_count": payload_b.timeout_count - payload_a.timeout_count,
            "error_count": payload_b.error_count - payload_a.error_count,
        },
    }


@app.get("/api/eval/report/export")
async def eval_report_export(
    format: str = Query("json", pattern="^(json|csv)$"),
    latest: bool = Query(True, description="Export latest persisted run when available"),
    live: bool = Query(False),
    per_prompt_timeout_ms: int = Query(2500, ge=200, le=30000),
    run_label: Optional[str] = Query(None),
    run_tags: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    report: EvalReportResponse
    tags = [t.strip() for t in (run_tags or "").split(",") if t.strip()]
    if latest:
        row = db.query(EvalRun).order_by(EvalRun.created_at.desc()).first()
        if row:
            report = EvalReportResponse(**json.loads(row.report_json))
        else:
            report = _compute_eval_report(
                live=live,
                per_prompt_timeout_ms=per_prompt_timeout_ms,
                run_label=run_label,
                run_tags=tags,
            )
    else:
        report = _compute_eval_report(
            live=live,
            per_prompt_timeout_ms=per_prompt_timeout_ms,
            run_label=run_label,
            run_tags=tags,
        )

    if format == "json":
        body = json.dumps(report.model_dump(), indent=2)
        return Response(
            content=body,
            media_type="application/json",
            headers={"Content-Disposition": "attachment; filename=eval-report.json"},
        )

    csv_lines = [
        "prompt,duration_ms,has_visualization,checks_pass_rate,warning_count,source,timed_out,error"
    ]
    for r in report.results:
        prompt = (r.prompt or "").replace('"', '""')
        err = (r.error or "").replace('"', '""')
        csv_lines.append(
            f"\"{prompt}\",{r.duration_ms},{str(r.has_visualization).lower()},{r.checks_pass_rate},"
            f"{r.warning_count},{r.source},{str(r.timed_out).lower()},\"{err}\""
        )
    csv_body = "\n".join(csv_lines)
    return Response(
        content=csv_body,
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=eval-report.csv"},
    )


def _check_ollama_model(model: Optional[str]) -> ModelCheckResponse:
    if not model:
        return ModelCheckResponse(available=False, message="No Ollama model configured")
    settings = get_settings()
    base_url = settings.local_llm_base_url
    if not base_url:
        return ModelCheckResponse(
            available=False,
            message="Ollama base URL not configured",
        )
    url = f"{base_url.rstrip('/')}/api/tags"
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            body = json.loads(response.read().decode("utf-8"))
            models = [m.get("name") for m in body.get("models", [])]
            if model in models:
                return ModelCheckResponse(available=True, message="Model found in Ollama")
            return ModelCheckResponse(available=False, message="Model not found in Ollama")
    except urllib.error.URLError as exc:
        return ModelCheckResponse(available=False, message=f"Ollama check failed: {exc}")


def _check_hf_model(model_id: Optional[str]) -> ModelCheckResponse:
    if not model_id:
        return ModelCheckResponse(available=False, message="No HF model configured")
    try:
        from huggingface_hub import HfApi
        api = HfApi()
        api.model_info(model_id)
        return ModelCheckResponse(available=True, message="Model exists on Hugging Face")
    except Exception as exc:
        return ModelCheckResponse(available=False, message=f"HF check failed: {exc}")


def _attach_metrics(info: AgentInfo) -> AgentInfo:
    from .ai.agent_registry import get_metrics
    metrics = get_metrics(info.id)
    info.run_count = metrics.run_count
    info.last_run_ms = metrics.last_run_ms
    info.last_error = metrics.last_error
    info.last_run_at = metrics.last_run_at
    return info


# =============================================================================
# Visualization endpoint
# =============================================================================
@app.get("/api/visualizations/jobs", response_model=VisualizationJobListResponse)
async def list_visualization_jobs(limit: int = 20) -> VisualizationJobListResponse:
    jobs = [VisualizationJobResponse(**row) for row in tutor_service.list_diagram_jobs(limit=limit)]
    return VisualizationJobListResponse(jobs=jobs)


@app.get("/api/visualizations/jobs/{job_id}", response_model=VisualizationJobResponse)
async def get_visualization_job(job_id: str) -> VisualizationJobResponse:
    return VisualizationJobResponse(**tutor_service.get_diagram_job(job_id))


@app.delete("/api/visualizations/jobs/{job_id}")
async def delete_visualization_job(job_id: str) -> Dict[str, bool]:
    return {"deleted": tutor_service.delete_diagram_job(job_id)}


@app.get("/api/visualizations/{viz_id}")
async def get_visualization(viz_id: str) -> Dict[str, Any]:
    result = viz_service.get_by_id(viz_id)
    if not result:
        raise HTTPException(status_code=404, detail="Visualization not found")
    return result


# =============================================================================
# Mind Map endpoints
# =============================================================================
@app.get("/api/mindmap/{concept_slug}", response_model=MindMapResponse)
async def get_mind_map(
    concept_slug: str,
    depth: int = 3,
    include_leads_to: bool = True,
    db: Session = Depends(get_db),
) -> MindMapResponse:
    service = MindMapService(db)
    result = service.build_mind_map(concept_slug, depth=depth, include_leads_to=include_leads_to)
    if not result:
        raise HTTPException(status_code=404, detail="Concept not found")
    return MindMapResponse(
        target=result["target"],
        nodes=[MindMapNode(**n) for n in result["nodes"]],
        links=[MindMapLink(**l) for l in result["links"]],
    )


@app.get("/api/concepts", response_model=ConceptListResponse)
async def list_concepts(
    category: Optional[str] = None,
    limit: int = 500,
    db: Session = Depends(get_db),
) -> ConceptListResponse:
    service = MindMapService(db)
    concepts = service.list_concepts(category=category, limit=limit)
    return ConceptListResponse(
        concepts=[
            ConceptResponse(
                id=c.id,
                slug=c.slug,
                name=c.name,
                description=c.description,
                level=c.level,
                category=c.category,
                euclid_ref=c.euclid_ref,
            )
            for c in concepts
        ]
    )


# =============================================================================
# Euclid endpoints
# =============================================================================
@app.get("/api/euclid/{reference}", response_model=EuclidEntryResponse)
async def get_euclid_entry(reference: str, db: Session = Depends(get_db)) -> EuclidEntryResponse:
    service = EuclidService(db)
    entry = service.get_by_reference(reference)
    if not entry:
        raise HTTPException(status_code=404, detail="Euclid entry not found")
    return EuclidEntryResponse(
        id=entry.id,
        reference=entry.reference,
        book=entry.book,
        entry_type=entry.entry_type,
        number=entry.number,
        original_text=entry.original_text,
        modern_text=entry.modern_text,
    )


@app.get("/api/euclid", response_model=EuclidSearchResponse)
async def search_euclid(
    query: Optional[str] = None,
    book: Optional[int] = None,
    entry_type: Optional[str] = None,
    limit: int = 20,
    db: Session = Depends(get_db),
) -> EuclidSearchResponse:
    service = EuclidService(db)
    entries = service.search(query=query, book=book, entry_type=entry_type, limit=limit)
    return EuclidSearchResponse(
        entries=[
            EuclidEntryResponse(
                id=e.id,
                reference=e.reference,
                book=e.book,
                entry_type=e.entry_type,
                number=e.number,
                original_text=e.original_text,
                modern_text=e.modern_text,
            )
            for e in entries
        ]
    )


# =============================================================================
# Resource endpoints
# =============================================================================
@app.get("/api/prompt-collections", response_model=PromptCollectionsResponse)
async def prompt_collections(category_id: Optional[str] = None) -> PromptCollectionsResponse:
    data = mathmap_service.get_full_map()
    categories = []
    total_topics = 0
    total_prompts = 0
    for cat in data.get("categories", []):
        if category_id and cat.get("id") != category_id:
            continue
        topics = []
        prompt_count = 0
        for topic in cat.get("topics", []):
            prompts = [str(p) for p in topic.get("prompts", []) if str(p).strip()]
            prompt_count += len(prompts)
            topics.append(
                PromptCollectionTopic(
                    topic_id=topic.get("id", ""),
                    topic_name=topic.get("name", "Topic"),
                    icon=topic.get("icon", "•"),
                    prompts=prompts,
                )
            )
        categories.append(
            PromptCollectionCategory(
                category_id=cat.get("id", ""),
                category_name=cat.get("name", "Category"),
                color=cat.get("color", "#2563eb"),
                topic_count=len(topics),
                prompt_count=prompt_count,
                topics=topics,
            )
        )
        total_topics += len(topics)
        total_prompts += prompt_count
    return PromptCollectionsResponse(
        total_topics=total_topics,
        total_prompts=total_prompts,
        categories=categories,
    )


def _load_awesome_math_resources() -> list[dict]:
    path = BASE_DIR / "data" / "seed_resources.json"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning(f"Failed to load awesome-math resources: {exc}")
        return []
    resources = payload.get("resources", [])
    return [r for r in resources if str(r.get("source", "")).lower() == "awesome-math"]


@app.get("/api/resources", response_model=ResourceSearchResponse)
async def search_resources(
    query: Optional[str] = None,
    resource_type: Optional[str] = None,
    difficulty: Optional[str] = None,
    limit: int = 20,
    db: Session = Depends(get_db),
) -> ResourceSearchResponse:
    service = ResourceService(db)
    resources = service.search(
        query=query, resource_type=resource_type, difficulty=difficulty, limit=limit
    )
    return ResourceSearchResponse(
        resources=[
            ResourceResponse(
                id=r.id,
                title=r.title,
                author=r.author,
                resource_type=r.resource_type,
                difficulty=r.difficulty,
                url=r.url,
                isbn=r.isbn,
                description=r.description,
            )
            for r in resources
        ]
    )


@app.post("/api/resources/import/awesome-math", response_model=AwesomeMathImportResponse, dependencies=[Depends(require_admin)])
async def import_awesome_math_resources(
    payload: AwesomeMathImportRequest,
    db: Session = Depends(get_db),
) -> AwesomeMathImportResponse:
    categories = {c.strip().lower() for c in (payload.categories or []) if c.strip()}
    catalog = _load_awesome_math_resources()
    selected = []
    for entry in catalog:
        entry_categories = {str(c).strip().lower() for c in entry.get("awesome_categories", [])}
        if categories and not (entry_categories & categories):
            continue
        selected.append(entry)

    imported = 0
    existing = 0
    imported_titles: list[str] = []
    for entry in selected:
        resource = db.query(Resource).filter(Resource.title == entry["title"]).first()
        if resource:
            existing += 1
        else:
            if payload.dry_run:
                imported += 1
                imported_titles.append(entry["title"])
                continue
            resource = Resource(
                title=entry["title"],
                author=entry.get("author"),
                resource_type=entry.get("resource_type", "reference"),
                difficulty=entry.get("difficulty"),
                url=entry.get("url"),
                isbn=entry.get("isbn"),
                description=entry.get("description"),
            )
            db.add(resource)
            db.flush()
            imported += 1
            imported_titles.append(entry["title"])
        for slug in entry.get("concepts", []):
            concept = db.query(Concept).filter(Concept.slug == slug).first()
            if concept and concept not in resource.concepts:
                resource.concepts.append(concept)

    if not payload.dry_run:
        db.commit()
    return AwesomeMathImportResponse(
        matched_count=len(selected),
        imported_count=imported,
        existing_count=existing,
        imported_titles=imported_titles[:50],
    )


@app.get("/api/resources/{resource_id}", response_model=ResourceResponse)
async def get_resource(resource_id: str, db: Session = Depends(get_db)) -> ResourceResponse:
    service = ResourceService(db)
    resource = service.get_by_id(resource_id)
    if not resource:
        raise HTTPException(status_code=404, detail="Resource not found")
    return ResourceResponse(
        id=resource.id,
        title=resource.title,
        author=resource.author,
        resource_type=resource.resource_type,
        difficulty=resource.difficulty,
        url=resource.url,
        isbn=resource.isbn,
        description=resource.description,
    )


@app.get("/api/concepts/{concept_slug}/resources", response_model=ResourceSearchResponse)
async def get_concept_resources(
    concept_slug: str, db: Session = Depends(get_db)
) -> ResourceSearchResponse:
    service = ResourceService(db)
    resources = service.get_for_concept(concept_slug)
    return ResourceSearchResponse(
        resources=[
            ResourceResponse(
                id=r.id,
                title=r.title,
                author=r.author,
                resource_type=r.resource_type,
                difficulty=r.difficulty,
                url=r.url,
                isbn=r.isbn,
                description=r.description,
            )
            for r in resources
        ]
    )


# =============================================================================
# Math Map endpoints
# =============================================================================
mathmap_service = MathMapService()


@app.get("/api/mathmap")
async def get_math_map() -> Dict[str, Any]:
    """Get the complete interactive math map."""
    return mathmap_service.get_full_map()


@app.get("/api/mathmap/categories")
async def get_math_map_categories() -> Dict[str, Any]:
    """Get list of math map categories."""
    return {"categories": mathmap_service.get_categories()}


@app.get("/api/mathmap/category/{category_id}")
async def get_math_map_category(category_id: str) -> Dict[str, Any]:
    """Get a specific category with its topics."""
    category = mathmap_service.get_category(category_id)
    if not category:
        raise HTTPException(status_code=404, detail="Category not found")
    return category


@app.get("/api/mathmap/topic/{topic_id}")
async def get_math_map_topic(topic_id: str) -> Dict[str, Any]:
    """Get a specific topic with its prompts."""
    topic = mathmap_service.get_topic(topic_id)
    if not topic:
        raise HTTPException(status_code=404, detail="Topic not found")
    return topic


@app.get("/api/mathmap/search")
async def search_math_map(query: str) -> Dict[str, Any]:
    """Search topics by name or content."""
    results = mathmap_service.search_topics(query)
    return {"results": results}


# =============================================================================
# Animation endpoints (Manim)
# =============================================================================
from .services import ManimService
from .models import AnimationRenderRequest, AnimationResponse, AnimationListResponse, AnimationJobListResponse

manim_service = ManimService()
animation_pipeline = AnimationPipeline()
story_animator = StoryAnimator(animation_pipeline)

# Mount animations static directory
ANIMATIONS_DIR = BASE_DIR / "static" / "animations"
ANIMATIONS_DIR.mkdir(parents=True, exist_ok=True)
if ANIMATIONS_DIR.exists():
    app.mount("/animations", StaticFiles(directory=ANIMATIONS_DIR), name="animations")


@app.get("/api/animations/scenes", response_model=AnimationListResponse)
async def list_animation_scenes() -> AnimationListResponse:
    """List all available animation scenes."""
    scenes = manim_service.list_available_scenes()
    return AnimationListResponse(scenes=scenes)


@app.get("/api/animations/jobs", response_model=AnimationJobListResponse)
async def list_animation_jobs(limit: int = 20) -> AnimationJobListResponse:
    jobs = [AnimationResponse(**row) for row in manim_service.list_jobs(limit=limit)]
    return AnimationJobListResponse(jobs=jobs)


@app.post("/api/animations/render", response_model=AnimationResponse)
async def render_animation(request: AnimationRenderRequest) -> AnimationResponse:
    """Render a Manim animation."""
    if request.background:
        job = manim_service.start_render_animation(
            scene_name=request.scene_name,
            quality=request.quality,
            output_format=request.output_format,
        )
        return AnimationResponse(**job)
    result = manim_service.render_animation(
        scene_name=request.scene_name,
        quality=request.quality,
        output_format=request.output_format,
    )
    if "progress" not in result:
        result["progress"] = 100 if result.get("status") == "completed" else 0
    return AnimationResponse(**result)


@app.get("/api/animations/{animation_id}", response_model=AnimationResponse)
async def get_animation(animation_id: str) -> AnimationResponse:
    """Get animation status and URL."""
    return AnimationResponse(**manim_service.get_animation_status(animation_id))


@app.get("/api/animations/{animation_id}/story")
async def get_animation_story(animation_id: str) -> Dict[str, Any]:
    """The storyboard and part timings of a finished story video (for chapters
    and for mapping a timestamp to an act)."""
    manifest = StoryAnimator.load_manifest(animation_id)
    if not manifest:
        raise HTTPException(status_code=404, detail="No storyboard for this animation")
    return manifest


from pydantic import BaseModel as _ReviseBase, Field as _Field


class ReviseActRequest(_ReviseBase):
    feedback: str = _Field("", max_length=1000)
    time: Optional[float] = _Field(None, ge=0)      # seconds into the video where the viewer pressed M
    act_index: Optional[int] = _Field(None, ge=0)   # or the act itself
    narrate: bool = True


@app.post("/api/animations/{animation_id}/revise", response_model=AnimationResponse)
async def revise_animation_act(animation_id: str, payload: ReviseActRequest) -> AnimationResponse:
    """\"I lost the thread here\": rewrite the act at that moment from the viewer's
    note, re-render just that act, and re-join. Returns a new job to poll."""
    manifest = StoryAnimator.load_manifest(animation_id)
    if not manifest:
        raise HTTPException(status_code=404, detail="No storyboard for this animation")
    idx = payload.act_index
    if idx is None and payload.time is not None:
        idx = StoryAnimator.act_at(manifest, payload.time)
    if idx is None or not (0 <= idx < len(manifest["story"]["acts"])):
        raise HTTPException(status_code=400, detail="Could not tell which act to revise")
    act = manifest["story"]["acts"][idx]
    job = manim_service.start_task(
        f"{manifest['topic']} (act {idx + 1} revised)",
        lambda job_id, progress: story_animator.revise_act(
            animation_id, idx, payload.feedback, job_id, progress, narrate=payload.narrate),
    )
    return AnimationResponse(**{**job, "stage": f"Revising act {idx + 1}: {act['title']}"})


@app.delete("/api/animations/{animation_id}")
async def delete_animation(animation_id: str) -> Dict[str, bool]:
    """Delete a cached animation."""
    deleted = manim_service.delete_animation(animation_id)
    return {"deleted": deleted}


@app.get("/api/animations/status/manim")
async def manim_status() -> Dict[str, Any]:
    """Check if Manim is available on this system."""
    return {
        "available": manim_service.manim_available,
        "scenes_count": len(manim_service.list_available_scenes()),
    }
