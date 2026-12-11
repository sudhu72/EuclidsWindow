"""Local generative tutor service."""
import concurrent.futures
import re
import threading
from typing import Optional, Tuple
from uuid import uuid4

from ..config import get_settings
from ..logging_config import logger
from ..models import VisualizationPayload, VisualizationType
from ..cache import cache
from .executor import VisualizationExecutor
from .models import TutorPlan, VisualizationPlan
from .planner import TutorPlanner
from .coordinator import MultiAgentCoordinator
from .visual_planner import VisualizationPlanner
from .web_rag import WebMathRAG
from .prompts import REASONING_SYSTEM_PROMPT, REASONING_USER_TEMPLATE
from ..settings_store import SettingsStore


class GenerativeTutorService:
    def __init__(self) -> None:
        settings = get_settings()
        self.enabled = settings.local_ai_enabled
        self.planner = TutorPlanner()
        self.coordinator = MultiAgentCoordinator()
        self.settings_store = SettingsStore()
        self.executor = VisualizationExecutor()
        self.visual_planner = VisualizationPlanner()
        self.web_rag = WebMathRAG()
        self.cache_ttl_seconds = 600
        self._diagram_jobs: dict[str, dict] = {}
        self._diagram_jobs_lock = threading.Lock()
        self._diagram_executor = concurrent.futures.ThreadPoolExecutor(max_workers=2)
        self._llm_first_timeout = 180

    # ------------------------------------------------------------------
    # Primary path: LLM generates a natural tutor response
    # ------------------------------------------------------------------
    def answer_reasoning(
        self,
        question: str,
        history: Optional[list] = None,
        curated_hint: Optional[str] = None,
        learner_level: Optional[str] = None,
    ) -> Optional[str]:
        """Generate a tutor response using the local LLM (text only).

        Returns the raw markdown string, or None on failure / timeout.
        ``curated_hint`` can supply a short summary from curated content so the
        model can ground its answer.
        """
        if not self.enabled:
            return None

        cache_key = question if not learner_level else f"{question}||{learner_level}"
        cached = self._get_cached_answer(cache_key)
        if cached:
            text, _ = cached
            return text

        from .engine import LocalLLMEngine
        engine = LocalLLMEngine()
        if not engine.is_model_ready():
            if engine.is_model_available():
                logger.info("LLM model available but not loaded — warming up in background")
                import threading
                threading.Thread(target=engine.warm_up, daemon=True).start()
            else:
                logger.info("LLM model not available — skipping LLM path")
            return None

        from .skills import COMPACT_SKILL, COMPACT_TEACHING

        context = self.build_reasoning_context(question, history, curated_hint)
        prompt = (
            REASONING_SYSTEM_PROMPT + "\n\n" + COMPACT_TEACHING + "\n\n" + COMPACT_SKILL + "\n\n"
            + REASONING_USER_TEMPLATE.format(
                context=context,
                question=question,
                level_instruction=self.level_instruction(learner_level),
            )
        )

        raw = engine.generate_with_timeout(prompt, self._llm_first_timeout)
        if not raw:
            return None

        cleaned = self._clean_reasoning_output(raw)
        if len(cleaned.strip()) < 30:
            return None

        self._store_cached_answer(cache_key, cleaned, None)
        return cleaned

    @staticmethod
    def level_instruction(learner_level: Optional[str]) -> str:
        from .prompts import KIDS_ANSWER_RULES, LEVEL_INSTRUCTIONS

        level = (learner_level or "").strip().lower()
        return KIDS_ANSWER_RULES if level == "kids" else LEVEL_INSTRUCTIONS.get(level, "")

    def build_reasoning_context(
        self,
        question: str,
        history: Optional[list] = None,
        curated_hint: Optional[str] = None,
        focus: str = "",
        sources_out: Optional[list] = None,
    ) -> str:
        """Assemble the grounding block that precedes the question.

        Ordered outermost-first: concept graph (relationships, for
        disambiguation), then the user's uploaded reference library (RAG text),
        then any curated summary, then the recent conversation. Shared by the
        one-shot and streaming tutor paths so the two can't drift apart.
        """
        from .concept_graph import get_concept_graph
        from .library import get_library

        context = ""
        if curated_hint:
            context = (
                f"Reference material (use as a starting point, adapt to the "
                f"specific question):\n{curated_hint[:600]}\n\n"
            )
        if history:
            lines = []
            for msg in history[-8:]:
                role = msg.get("role", "user")
                content = msg.get("content", "")
                if content:
                    lines.append(f"{role.capitalize()}: {content[:300]}")
            if lines:
                context += "Conversation so far:\n" + "\n".join(lines) + "\n\n"

        # A follow-up ("how did anyone arrive at this equation?") is about the
        # earlier topic: look material up by that, not by the follow-up's own
        # words, or "equation" grounds it in Algebra and the graph block then
        # orders the model to stay there.
        lookup = f"{focus} {question}" if focus else question
        library_context, sources = get_library().ground(lookup, k=3, max_chars=1500)
        if sources_out is not None:
            sources_out.extend(sources)
        if library_context:
            context = library_context + "\n\n" + context
        graph = get_concept_graph()
        graph_context = (graph.context_for(focus) or graph.context_for(lookup)) if focus else graph.context_for(question)
        if graph_context:
            context = graph_context + "\n\n" + context
        from .applications import context_for as uses_context

        uses = uses_context(question, focus)
        if uses:
            context = uses + "\n\n" + context
        return context

    def build_reasoning_messages(
        self,
        question: str,
        history: Optional[list] = None,
        curated_hint: Optional[str] = None,
        learner_level: Optional[str] = None,
        focus: str = "",
        sources_out: Optional[list] = None,
    ) -> list:
        """The same grounded prompt as ``answer_reasoning``, in chat form.

        ``generate_with_timeout`` takes one flat prompt; streaming goes through
        the chat API, so the identical material is split into system (persona +
        teaching style + standing orders + grounding) and user (level + question).
        """
        from .skills import COMPACT_SKILL, COMPACT_TEACHING

        context = self.build_reasoning_context(question, history, curated_hint, focus, sources_out)
        system = REASONING_SYSTEM_PROMPT + "\n\n" + COMPACT_TEACHING + "\n\n" + COMPACT_SKILL
        if context:
            system += "\n\n" + context
        user = REASONING_USER_TEMPLATE.format(
            context="",
            question=(
                f"(A follow-up. We were discussing: {focus}. Words like \"this\" or \"it\" refer to that.)\n{question}"
                if focus else question
            ),
            level_instruction=self.level_instruction(learner_level),
        )
        return [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ]

    @staticmethod
    def _clean_reasoning_output(text: str) -> str:
        """Strip <think>…</think> blocks that reasoning models emit."""
        cleaned = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL).strip()
        return cleaned if cleaned else text

    # ------------------------------------------------------------------
    # Legacy JSON-plan path (kept for multi-agent and visualization code)
    # ------------------------------------------------------------------
    def answer(
        self, question: str, history: Optional[list] = None
    ) -> Optional[Tuple[str, Optional[VisualizationPayload]]]:
        if not self.enabled:
            return None

        cached = self._get_cached_answer(question)
        if cached:
            return cached

        effective = self.settings_store.get_effective_settings()
        self.enabled = effective.get("local_ai_enabled", self.enabled)
        use_multi_agent = effective.get("local_multi_agent_enabled", False)
        fast_mode = effective.get("fast_mode_enabled", False)
        if not self.enabled:
            return None

        plan = (
            self.coordinator.answer(question, history=history)
            if use_multi_agent and not fast_mode
            else self.planner.plan(question, history=history)
        )
        if not plan:
            return None
        if fast_mode:
            self._apply_fast_mode(plan)

        visualization = self._execute_visualization(plan, question)
        self._store_cached_answer(question, plan.solution, visualization)
        return plan.solution, visualization

    @staticmethod
    def _apply_fast_mode(plan: TutorPlan) -> None:
        if not plan.solution:
            return
        max_chars = 800
        trimmed = plan.solution.strip()
        if len(trimmed) <= max_chars:
            return
        # Keep first few paragraphs for faster readability.
        parts = trimmed.split("\n\n")
        kept = []
        total = 0
        for part in parts:
            if total + len(part) + 2 > max_chars:
                break
            kept.append(part)
            total += len(part) + 2
        plan.solution = "\n\n".join(kept).strip() or trimmed[:max_chars] + "..."

    def fallback_visualization(self, question: str) -> Optional[VisualizationPayload]:
        if not (
            self._question_requests_visualization(question)
            or self.visual_planner.is_visual_topic(question)
        ):
            return None
        fallback = self.visual_planner.plan(question)
        if not fallback:
            return None
        logger.warning("Using built-in visualization fallback (endpoint)")
        return self._execute_visualization_plan(fallback)

    def enrich_with_web_context(self, question: str, answer: str) -> str:
        return self.web_rag.enrich_answer(question, answer)

    def start_diagram_job(self, question: str) -> dict:
        job_id = f"viz-{uuid4().hex[:12]}"
        with self._diagram_jobs_lock:
            self._diagram_jobs[job_id] = {
                "id": job_id,
                "status": "queued",
                "progress": 5,
                "question": question,
                "visualization": None,
                "error": None,
            }
        self._diagram_executor.submit(self._run_diagram_job, job_id, question)
        return self.get_diagram_job(job_id)

    def _run_diagram_job(self, job_id: str, question: str) -> None:
        self._update_diagram_job(job_id, status="running", progress=25)
        viz = self.fallback_visualization(question)
        if viz is None:
            result = self.answer(f"{question}. Provide a visualization.", history=None)
            if result:
                viz = result[1]
        if viz is not None:
            self._update_diagram_job(
                job_id,
                status="completed",
                progress=100,
                visualization=viz,
                error=None,
            )
            return
        self._update_diagram_job(
            job_id,
            status="error",
            progress=100,
            error="No diagram plan available for this topic yet.",
        )

    def _update_diagram_job(self, job_id: str, **updates) -> None:
        with self._diagram_jobs_lock:
            row = self._diagram_jobs.get(job_id)
            if not row:
                return
            row.update(updates)

    def get_diagram_job(self, job_id: str) -> dict:
        with self._diagram_jobs_lock:
            row = self._diagram_jobs.get(job_id)
            if row:
                return dict(row)
        return {
            "id": job_id,
            "status": "not_found",
            "progress": 0,
            "question": None,
            "visualization": None,
            "error": "Diagram job not found",
        }

    def list_diagram_jobs(self, limit: int = 20) -> list[dict]:
        with self._diagram_jobs_lock:
            rows = list(self._diagram_jobs.values())[-max(1, min(limit, 100)) :]
        return [dict(row) for row in reversed(rows)]

    def delete_diagram_job(self, job_id: str) -> bool:
        with self._diagram_jobs_lock:
            return self._diagram_jobs.pop(job_id, None) is not None

    def _execute_visualization(
        self, plan: TutorPlan, question: str
    ) -> Optional[VisualizationPayload]:
        if not plan.needs_visualization or not plan.visualization:
            if (
                self._question_requests_visualization(question)
                or self.visual_planner.is_visual_topic(question)
            ):
                fallback = self.visual_planner.plan(question)
                if fallback:
                    logger.warning("Using built-in visualization fallback")
                    return self._execute_visualization_plan(fallback)
            return None

        viz = plan.visualization
        if viz.type not in (VisualizationType.plotly, VisualizationType.manim):
            logger.warning("Unsupported visualization type")
            return None
        if not viz.code:
            logger.warning("Visualization requested but code is empty")
        visualization = self._execute_visualization_plan(viz)
        if visualization:
            return visualization

        if (
            self._question_requests_visualization(question)
            or self.visual_planner.is_visual_topic(question)
        ):
            fallback = self.visual_planner.plan(question)
            if fallback:
                logger.warning("Visualization failed; using fallback")
                return self._execute_visualization_plan(fallback)

        return None

    def _execute_visualization_plan(
        self, viz: VisualizationPlan
    ) -> Optional[VisualizationPayload]:
        if viz.type == VisualizationType.plotly:
            return self.executor.execute_plotly(viz.code or "", viz.goal)
        if viz.type == VisualizationType.manim:
            return self.executor.execute_manim(viz.code or "", viz.goal)
        return None

    def _get_cached_answer(
        self, question: str
    ) -> Optional[Tuple[str, Optional[VisualizationPayload]]]:
        normalized = self._normalize_question(question)
        exact_key = f"tutor:{normalized}"
        cached = cache.get(exact_key)
        if cached:
            return cached

        recent = cache.get("tutor:recent") or []
        tokens = self._tokenize(normalized)
        best = None
        best_score = 0.0
        for entry in recent:
            entry_tokens = entry.get("tokens") or []
            score = self._jaccard(tokens, set(entry_tokens))
            if score > best_score:
                best_score = score
                best = entry
        if best and best_score >= 0.9:
            return best.get("result")
        return None

    def _store_cached_answer(
        self, question: str, solution: str, visualization: Optional[VisualizationPayload]
    ) -> None:
        normalized = self._normalize_question(question)
        exact_key = f"tutor:{normalized}"
        cache.set(exact_key, (solution, visualization), ttl=self.cache_ttl_seconds)
        recent = cache.get("tutor:recent") or []
        tokens = list(self._tokenize(normalized))
        recent.append({"tokens": tokens, "result": (solution, visualization)})
        recent = recent[-50:]
        cache.set("tutor:recent", recent, ttl=self.cache_ttl_seconds)

    @staticmethod
    def _normalize_question(question: str) -> str:
        text = question.lower().strip()
        text = re.sub(r"[^a-z0-9\s]", " ", text)
        text = re.sub(r"\s+", " ", text)
        return text

    @staticmethod
    def _tokenize(text: str) -> set:
        return set(text.split())

    @staticmethod
    def _jaccard(a: set, b: set) -> float:
        if not a or not b:
            return 0.0
        return len(a & b) / len(a | b)

    @staticmethod
    def _question_requests_visualization(question: str) -> bool:
        q = question.lower()
        tokens = ("visualization", "visualise", "visualize", "plot", "graph", "animate", "animation")
        return any(token in q for token in tokens)

