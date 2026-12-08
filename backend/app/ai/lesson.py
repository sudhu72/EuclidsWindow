"""Lesson pipeline: outline -> scenes (OpenMAIC-inspired two-stage generation).

Stage 1 generates a structured lesson outline for a topic; stage 2 expands
each outline section into a typed scene on demand:

- ``explain`` / ``example`` scenes carry markdown narration plus an
  AI-classmate question (the question a confused learner would ask) with
  its answer.
- ``quiz`` scenes carry a multiple-choice check with an explanation.

The frontend walks scenes with prev/next playback and can export the
assembled lesson as a standalone HTML file.
"""
import re
import textwrap
from typing import Any, Dict, List, Optional

from ..logging_config import logger
from .engine import LocalLLMEngine
from .graph import parallel_map
from .prompts import LEVEL_INSTRUCTIONS

SCENE_TYPES = ("explain", "example", "quiz")

# Cues that a topic is asking "how/why does this work" rather than "what is
# this" — those earn an explicit reasoning walkthrough instead of examples.
PROCEDURAL_RE = re.compile(
    r"\b(how (?:do|does|can|would)|why does|prove|derive|derivation|steps?|"
    r"algorithm|procedure|solve|construct|calculate|compute)\b",
    re.IGNORECASE,
)

STYLE_INSTRUCTIONS = {
    "one_shot": (
        "Include exactly one fully worked example with concrete numbers, "
        "drawn from the grounding above if it gives you one to work from."
    ),
    "multi_shot": (
        "Include two short worked examples that approach the idea from "
        "different angles (e.g. a numeric case and the related concept named "
        "in the grounding above) rather than two near-identical examples."
    ),
    "chain_of_thought": (
        "Walk through this as an explicit chain of reasoning, narrating "
        "Polya's four phases by name: Understand (what's given, what's "
        "asked), Plan (which method, and why this one), Carry out (the "
        "actual steps), Look back (sanity-check with a simple or extreme "
        "case)."
    ),
}

DEMYSTIFY_INSTRUCTION = (
    "Jargon and etymology: for the 1-2 most important technical terms in this "
    "section, restate the term in one plain phrase a beginner could repeat "
    "back before using it again. For at most one of those, if the word's "
    "origin genuinely illuminates the idea, add a short etymology in "
    "parentheses (language + root meaning, e.g. \"derivative — from Latin "
    "derivare, 'to draw off': the rate something flows away from a point\"); "
    "only state an origin you are confident is correct, and skip it entirely "
    "for plain English words or when you are unsure, rather than inventing "
    "one. Stay within the narration's normal length — do not pad it out."
)


def _ground(topic: str, extra_query: str, stype: str) -> Dict[str, Any]:
    """Survey local content and pick a one-shot / multi-shot / CoT style.

    Looks at the concept graph and RAG library BEFORE generation so the
    model writes from what the app already knows about this topic, rather
    than from the base model's own (unverified) knowledge. The shot style is
    chosen from how much of that grounding actually exists — a topic with
    several graph neighbors, a Gallery visualization, or multiple library
    hits earns several worked angles (multi-shot); a bare procedural
    question ("how do you...", "prove...") earns an explicit Polya-phase
    walkthrough (chain-of-thought) regardless of how much grounding exists;
    everything else gets one clean worked example (one-shot).
    """
    from .concept_graph import get_concept_graph
    from .library import get_library

    graph = get_concept_graph()
    node_id = graph.resolve(topic)
    neighbor_count = len(graph.neighbors(node_id)) if node_id else 0
    has_viz = bool(node_id and (graph.node(node_id) or {}).get("viz"))
    graph_context = graph.context_for(topic)

    library = get_library()
    query = f"{topic} {extra_query}".strip()
    library_context, sources = library.ground(query, k=2, max_chars=1200)
    library_hits = sum(
        1 for h in library.search(query, k=3) if (h.get("distance") if h.get("distance") is not None else 1.0) < 0.55
    )

    if PROCEDURAL_RE.search(f"{topic} {extra_query}"):
        style = "chain_of_thought"
    elif neighbor_count + library_hits + (1 if has_viz else 0) >= 2:
        style = "multi_shot"
    else:
        style = "one_shot"

    logger.info(
        f"LessonService._ground: '{topic[:60]}' -> {style} "
        f"(node={node_id}, neighbors={neighbor_count}, viz={has_viz}, library_hits={library_hits})"
    )
    return {
        "graph_context": graph_context,
        "library_context": library_context,
        "sources": sources,
        "style": style,
        "style_instruction": STYLE_INSTRUCTIONS[style],
    }

OUTLINE_SYSTEM_PROMPT = textwrap.dedent("""\
    You design short math lessons using the Feynman method: lead the learner to
    re-discover the idea from what they already know, concrete examples before
    formulas. Produce a lesson outline as JSON only:

    {
      "title": "...",
      "sections": [
        {"title": "...", "type": "explain" | "example" | "quiz", "summary": "one sentence"},
        ...
      ]
    }

    Rules:
    - 4 to 5 sections. Each covers ONE idea. Prefer fewer, clearer sections.
    - Section 1 ("explain"): the intuition and the concrete question this topic
      answers — motivate it before any formula.
    - Then build up: each section depends only on the ones before it.
    - Include at least one "example" (a worked example with real numbers).
    - End with exactly one "quiz" section (active recall).
    - Section titles should be a plain question or idea, not jargon.
    """)

EXPLAIN_SYSTEM_PROMPT = textwrap.dedent("""\
    You write one scene of a math lesson using the Feynman technique: explain it
    as if to a curious 12-year-old, in plain language, one idea at a time,
    starting from something concrete. Respond with JSON only:

    {
      "narration": "markdown explanation (120-220 words, use LaTeX \\\\(...\\\\) for math)",
      "classmate_question": "the question a curious but confused classmate would ask",
      "classmate_answer": "a friendly 2-3 sentence answer to that question"
    }

    How to explain well:
    - Start concrete: a small example, picture, or everyday analogy BEFORE any
      formula. Then generalize to the rule.
    - Short sentences. Define each symbol the first time it appears.
    - One idea per scene — do not cram. Being brief is good.

    Accuracy (critical):
    - State only mathematics you are sure is correct. Do NOT invent history,
      dates, biographies, or anecdotes. If the topic is named after a person,
      teach the MATH, not a backstory you're unsure of.

    Formatting:
    - Do NOT repeat the section title; start directly with the explanation.
    - Inline math: \\\\(...\\\\). Display math: $$...$$ on its own lines.
    - Never use \\\\begin{equation} or other LaTeX environments, and never
      wrap prose sentences in \\\\text{...} — plain text is just text.
    - Never use a bare "$" for a dollar amount (it collides with math
      delimiters) — spell it out, e.g. "5 dollars" instead of "$5".
    """)


def _strip_title_echo(narration: str, title: str) -> str:
    """Drop a leading line that just re-states the section title.

    Small models often open the narration with the title (sometimes with a
    trailing LaTeX "\\\\") even though the UI renders the title separately.
    """
    def _clean(s: str) -> str:
        s = re.sub(r"\\text(?:bf|it)\{([^}]*)\}", r"\1", s)
        for ch in "#*\\{}`":
            s = s.replace(ch, "")
        return " ".join(s.lower().split()).strip(" :.-")

    lines = narration.split("\n")
    i = 0
    while i < len(lines) and not lines[i].strip():
        i += 1
    if i < len(lines):
        a, b = _clean(lines[i]), _clean(title)
        # Only treat heading-sized lines as echoes — a one-line narration
        # that merely opens with the title must not be stripped away.
        heading_sized = len(a) <= max(len(b) * 2, len(b) + 30)
        if (
            a and b and heading_sized
            and (a == b or a.startswith(b) or b.startswith(a))
            and len(a) >= min(len(b) * 0.6, 12)
        ):
            return "\n".join(lines[i + 1:]).lstrip("\n")
        # Inline echo: "**Title:** rest of paragraph…" — drop just the prefix
        prefix = re.compile(
            r"^\s*(?:\\textbf\{|\*\*)\s*" + re.escape(title) + r"\s*(?:\}|\*\*)\s*[:.\-–—]*\s*",
            re.IGNORECASE,
        )
        if prefix.match(lines[i]):
            lines[i] = prefix.sub("", lines[i], count=1)
            return "\n".join(lines[i:])
    return narration

QUIZ_SYSTEM_PROMPT = textwrap.dedent("""\
    You write a quiz scene for a math lesson. Respond with JSON only:

    {
      "question": "one clear question testing the lesson's core idea",
      "choices": ["...", "...", "...", "..."],
      "correct_index": 0,
      "explanation": "why the correct answer is right, 1-2 sentences"
    }

    Rules: exactly 4 choices, plausible distractors, correct_index is the
    0-based index of the right answer.
    """)


class LessonService:
    def __init__(self) -> None:
        self._engine = LocalLLMEngine()

    def is_available(self) -> bool:
        return self._engine.is_available()

    # ------------------------------------------------------------------
    # Stage 1: outline
    # ------------------------------------------------------------------

    def outline(self, topic: str, level: str = "teen", prior_knowledge: str = "") -> Optional[Dict[str, Any]]:
        from .probes import prior_block

        level_instruction = LEVEL_INSTRUCTIONS.get(level, "")
        # Ground the plan in the concept graph before designing sections, so a
        # topic the app already maps (e.g. a Gallery-linked concept and its
        # neighbors) shapes the outline instead of being re-derived blind.
        graph_context = _ground(topic, "", "explain")["graph_context"]
        raw = self._engine.chat_json(
            [
                {"role": "system", "content": OUTLINE_SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": (
                        (graph_context + "\n\n" if graph_context else "")
                        + prior_block(prior_knowledge)
                        + f"{level_instruction}Design a lesson on: {topic[:300]}"
                    ),
                },
            ],
            timeout_seconds=60,
            num_predict=800,
            temperature=0.4,
        )
        if not raw:
            return None
        sections = self._clean_sections(raw.get("sections"))
        if not sections:
            logger.warning("LessonService: outline had no usable sections")
            return None
        return {
            "title": str(raw.get("title") or topic),
            "level": level,
            "topic": topic,
            "sections": sections,
        }

    @staticmethod
    def _clean_sections(sections: Any) -> List[Dict[str, str]]:
        if not isinstance(sections, list):
            return []
        cleaned = []
        for s in sections[:8]:
            if not isinstance(s, dict) or not s.get("title"):
                continue
            stype = s.get("type") if s.get("type") in SCENE_TYPES else "explain"
            cleaned.append(
                {
                    "title": str(s["title"]),
                    "type": stype,
                    "summary": str(s.get("summary") or ""),
                }
            )
        return cleaned

    # ------------------------------------------------------------------
    # Stage 2: scene expansion
    # ------------------------------------------------------------------

    def scene(
        self,
        topic: str,
        level: str,
        section_title: str,
        section_type: str,
        summary: str = "",
        prior_knowledge: str = "",
    ) -> Optional[Dict[str, Any]]:
        if section_type == "quiz":
            return self._quiz_scene(topic, level, section_title, summary)
        return self._explain_scene(topic, level, section_title, section_type, summary, prior_knowledge)

    def build(self, topic: str, level: str = "teen", prior_knowledge: str = "") -> Optional[Dict[str, Any]]:
        """Outline a lesson, then generate every scene in parallel.

        The scenes depend only on the outline (topic, level, section), never on
        each other, so this is a clean fan-out: ``outline -> [scene ‖ ...]``.
        Generating them concurrently instead of one-per-click means the learner
        never waits at each Next. A scene that fails comes back as ``None`` so
        the frontend can retry just that one via the per-scene endpoint.
        """
        outline = self.outline(topic, level, prior_knowledge)
        if not outline:
            return None
        sections = outline["sections"]

        def make_scene(section: Dict[str, str]) -> Optional[Dict[str, Any]]:
            return self.scene(
                outline["topic"], outline["level"],
                section["title"], section["type"], section.get("summary", ""),
                prior_knowledge,
            )

        scenes = parallel_map(make_scene, sections, max_workers=4)
        logger.info(
            f"LessonService.build: '{outline['title']}' — "
            f"{sum(s is not None for s in scenes)}/{len(sections)} scenes generated"
        )
        return {**outline, "scenes": scenes}

    def _explain_scene(
        self, topic: str, level: str, title: str, stype: str, summary: str, prior_knowledge: str = ""
    ) -> Optional[Dict[str, Any]]:
        from .probes import prior_block

        level_instruction = LEVEL_INSTRUCTIONS.get(level, "")
        from .skills import COMPACT_SKILL, COMPACT_TEACHING

        # GraphRAG: relationship grounding on the lesson topic keeps the scene on
        # the intended concept (e.g. "Euler's identity" -> complex numbers, not
        # planar graphs). Vector grounding then adds textbook detail on top.
        # How much of each exists also decides the shot style below.
        g = _ground(topic, title, stype)
        grounding = "\n\n".join(c for c in (g["graph_context"], g["library_context"]) if c)
        messages = [
            {
                "role": "system",
                "content": (
                    EXPLAIN_SYSTEM_PROMPT + "\n" + COMPACT_TEACHING + "\n" + COMPACT_SKILL
                    + "\n" + DEMYSTIFY_INSTRUCTION
                ),
            },
            {
                "role": "user",
                "content": (
                    (grounding + "\n\n" if grounding else "")
                    + prior_block(prior_knowledge)
                    + f"{level_instruction}Lesson topic: {topic[:200]}\n"
                    f"Section: {title}\n{summary}\n{g['style_instruction']}"
                ),
            },
        ]
        raw = None
        narration = None
        # Small models occasionally truncate the JSON mid-narration or emit a
        # heading-only narration; retry once at lower temperature.
        for attempt in range(3):
            raw = self._engine.chat_json(
                messages,
                timeout_seconds=90,
                num_predict=2400,
                num_ctx=8192,  # library excerpts + skill text need headroom
                temperature=0.4 if attempt == 0 else 0.6,
            )
            if not raw or not raw.get("narration"):
                continue
            candidate = _strip_title_echo(str(raw["narration"]), title)
            if len(candidate.strip()) >= 80:
                narration = candidate
                break
            logger.warning(
                f"LessonService: degenerate narration ({len(candidate.strip())} chars) "
                f"for '{title}', attempt {attempt + 1}"
            )
        if narration is None:
            return None
        return {
            "type": stype,
            "narration": narration,
            "classmate_question": str(raw.get("classmate_question") or ""),
            "classmate_answer": str(raw.get("classmate_answer") or ""),
            "sources": g.get("sources") or [],
        }

    def _quiz_scene(
        self, topic: str, level: str, title: str, summary: str
    ) -> Optional[Dict[str, Any]]:
        level_instruction = LEVEL_INSTRUCTIONS.get(level, "")
        messages = [
            {"role": "system", "content": QUIZ_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": (
                    f"{level_instruction}Lesson topic: {topic[:200]}\n"
                    f"Quiz section: {title}\n{summary}"
                ),
            },
        ]
        raw = None
        for attempt in range(2):
            raw = self._engine.chat_json(
                messages,
                timeout_seconds=60,
                num_predict=800,
                num_ctx=4096,
                temperature=0.3 if attempt == 0 else 0.15,
            )
            if raw:
                break
        if not raw:
            return None
        choices = raw.get("choices")
        idx = raw.get("correct_index")
        if (
            not isinstance(choices, list)
            or len(choices) < 2
            or not isinstance(idx, int)
            or not 0 <= idx < len(choices)
            or not raw.get("question")
        ):
            logger.warning("LessonService: quiz scene malformed")
            return None
        return {
            "type": "quiz",
            "question": str(raw["question"]),
            "choices": [str(c) for c in choices[:4]],
            "correct_index": min(idx, 3),
            "explanation": str(raw.get("explanation") or ""),
        }
