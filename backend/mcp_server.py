"""Euclid's Window as an MCP server.

Lets an agent (Claude Code, Claude desktop, Codex, ...) drive the running app
the way Heptabase's plugin drives a knowledge base: search the reference
library, resolve a concept and its neighbours, ask the tutor, run the
audience probes, build a lesson, keep Notebook cards, render a story video,
revise one act of it, and drill the Want / Have / Plan / Execute grid on a
stream of real problems.

It is a thin client over the app's HTTP API, so the app must be running
(``docker compose up -d``, http://localhost:8010 by default). Point it
elsewhere with EUCLID_URL. Transport is stdio; run it with

    python backend/mcp_server.py

or register it from the repo root with the ``.mcp.json`` next to this file's
parent (Claude Code picks that up automatically).
"""
from __future__ import annotations

import json
import os
import time
from typing import Any, Optional

import httpx
from mcp.server.mcpserver import MCPServer

BASE = os.environ.get("EUCLID_URL", "http://localhost:8010").rstrip("/")
TOKEN = os.environ.get("EUCLID_TOKEN", "")  # optional: a logged-in user's bearer token
GUEST = os.environ.get("EUCLID_GUEST", "")  # optional: a browser's guest id (Settings → Your guest profile)
LEVELS = ("kids", "teen", "college", "adult")

server = MCPServer(
    name="euclids-window",
    title="Euclid's Window",
    instructions=(
        "Euclid's Window is a local maths tutor. Use search_library and concept to ground an "
        "answer in the learner's own material, ask_tutor for an explanation, probe + "
        "assess_probes to find what the learner already knows before build_lesson, "
        "create_card to keep one claim per card in the Notebook, and render_story / "
        "story_status / revise_story_act for narrated animated explainers, and practice_next / "
        "practice_review / practice_progress to drill the Want / Have / Plan / Execute grid on "
        "real problems; today gives the learner's next steps and what they know. Learner levels: "
        "kids, teen, college, adult."
    ),
)


def _headers() -> dict:
    h = {"Content-Type": "application/json"}
    if TOKEN:
        h["Authorization"] = f"Bearer {TOKEN}"
    elif GUEST:
        h["X-Euclid-Guest"] = GUEST
    return h


def _call(method: str, path: str, body: Optional[dict] = None, timeout: float = 120.0, **params: Any) -> Any:
    with httpx.Client(timeout=timeout) as client:
        resp = client.request(method, BASE + path, json=body, params={k: v for k, v in params.items() if v is not None},
                              headers=_headers())
    if resp.status_code >= 400:
        try:
            detail = resp.json().get("detail")
        except Exception:  # noqa: BLE001
            detail = resp.text[:300]
        raise RuntimeError(f"{method} {path} -> {resp.status_code}: {detail}")
    return resp.json()


def _level(level: str) -> str:
    return level if level in LEVELS else "teen"


# ----------------------------------------------------------------- grounding
@server.tool()
def search_library(query: str, k: int = 4) -> list[dict]:
    """Nearest passages from the learner's reference library (uploaded PDFs,
    crawled books and notes). Returns [{text, source, score}] or [] when the
    library is empty."""
    data = _call("GET", "/api/library/search", q=query, k=max(1, min(k, 10)))
    hits = data.get("results") if isinstance(data, dict) else data
    return hits if isinstance(hits, list) else []


@server.tool()
def concept(query: str, hops: int = 1) -> dict:
    """Resolve free text to a concept in the app's concept graph and return
    its neighbourhood: {focus, nodes:[{id,name,focus,viz}], edges}. A node's
    `viz` is the path of an interactive visualization when one exists."""
    return _call("GET", "/api/graph/neighborhood", concept=query, hops=max(1, min(hops, 3)))


@server.tool()
def ask_tutor(question: str, level: str = "teen", session_id: Optional[str] = None,
              response_mode: str = "plain") -> dict:
    """Ask the grounded tutor one question. Returns the explanation plus
    key_takeaways and next_questions. Pass the same session_id to keep a
    conversation. response_mode: plain | axiomatic | both."""
    body = {"question": question, "learner_level": _level(level), "response_mode": response_mode}
    if session_id:
        body["session_id"] = session_id
    out = _call("POST", "/api/ai/tutor", body, timeout=240)
    return {k: out.get(k) for k in ("solution", "plain_explanation", "axiomatic_explanation",
                                    "key_takeaways", "next_questions", "learner_level")}


# ------------------------------------------------------------------- probes
@server.tool()
def probe(topic: str, level: str = "teen") -> dict:
    """Three quick multiple-choice checks of what the learner already knows
    about a topic, built from its own material (a prerequisite, the mental
    picture, a tempting misconception). Show them to the learner, collect
    {probe_id: option_index}, then call assess_probes."""
    return _call("POST", "/api/ai/probe", {"topic": topic, "level": _level(level)}, timeout=180)


@server.tool()
def assess_probes(topic: str, level: str, probes: list[dict], answers: dict[str, int]) -> dict:
    """Score probe answers deterministically: {level, score, total, known, gaps,
    misconceptions, prior_knowledge, summary}. Pass prior_knowledge to
    build_lesson so the lesson builds on what the learner knows."""
    return _call("POST", "/api/ai/probe/assess",
                 {"topic": topic, "level": _level(level), "probes": probes, "answers": answers})


# ------------------------------------------------------------------- lessons
@server.tool()
def build_lesson(topic: str, level: str = "teen", prior_knowledge: str = "") -> dict:
    """Build a whole Feynman-style lesson (outline + every scene, with a quiz)
    on a topic. Slow: a minute or more. Returns {title, sections, scenes,
    conversation_id}."""
    return _call("POST", "/api/ai/lesson/build",
                 {"topic": topic, "level": _level(level), "prior_knowledge": prior_knowledge[:1000]}, timeout=600)


@server.tool()
def polya_start(problem: str, level: str = "teen", difficulty: str = "basic") -> dict:
    """Open a Polya problem-solving session: restates the problem, names its
    type, and gives the first guiding questions. difficulty: basic | olympiad."""
    return _call("POST", "/api/ai/polya/start",
                 {"problem": problem, "level": _level(level), "difficulty": difficulty}, timeout=240)


# ------------------------------------------------------------------ practice
@server.tool()
def practice_next(source: str = "mixed", level: str = "teen", difficulty: str = "any",
                  exclude: Optional[list[str]] = None, with_prereqs: bool = False) -> dict:
    """Next problem for Want / Have / Plan / Execute practice, from GSM8K word
    problems or the MATH dataset. source: mixed | word | prealgebra | algebra |
    counting_and_probability | geometry | number_theory | intermediate_algebra |
    precalculus | classic (offline). difficulty: any | easy | medium | hard.
    Pass ids already seen as exclude. The answer and solution stay on the
    server until practice_review with area="all". with_prereqs adds `prereqs`,
    the knowledge to have before starting (a hint, shown before solving)."""
    problem = _call("GET", "/api/practice/next", source=source, level=_level(level),
                    difficulty=difficulty, exclude=",".join(exclude or []) or None, timeout=60)
    if with_prereqs:
        problem["prereqs"] = practice_prereqs(problem["id"], level)
    return problem


@server.tool()
def practice_prereqs(problem_id: str, level: str = "teen") -> list[dict]:
    """What to know before starting a practice problem: [{concept, refresher,
    concept_id, concept_name}]. concept_id is a concept-graph node when one
    matched; pass its name to build_lesson or ask_tutor to learn it."""
    return _call("GET", "/api/practice/prereqs", problem_id=problem_id, level=_level(level), timeout=120)


@server.tool()
def practice_review(problem_id: str, want: str = "", have: str = "", plan: str = "", work: str = "",
                    answer: str = "", check: str = "", area: str = "all", level: str = "teen",
                    mode: str = "tutor", seconds: Optional[int] = None) -> dict:
    """Tutor review of the learner's grid. want = the exact target, have = every
    given with units, plan = the bridge from Have to Want, work/answer/check =
    Execute with its Verify line. area = want | have | plan | execute reviews
    one box mid-solve (0-3 score, feedback, hint; never reveals the answer).
    area = "all" grades the whole grid, records it in the learner's progress,
    and returns answer_correct, reference_answer, solution and a model_grid."""
    body = {"problem_id": problem_id, "area": area if area in ("want", "have", "plan", "execute") else "all",
            "boxes": {"want": want, "have": have, "plan": plan, "work": work, "answer": answer, "check": check},
            "level": _level(level), "mode": mode if mode in ("tutor", "drill") else "tutor"}
    if seconds is not None:
        body["seconds"] = max(0, int(seconds))
    return _call("POST", "/api/practice/review", body, timeout=300)


@server.tool()
def practice_progress() -> dict:
    """The learner's practice record: today vs daily_goal, streak_days, total,
    correct_rate, per-box mean score (0-3) for the last 7 days vs the 7 before,
    `focus` (the weakest box to work on) and a 14-day history."""
    return _call("GET", "/api/practice/progress")


# ------------------------------------------------------------------- mastery
@server.tool()
def today() -> dict:
    """The learner's next steps and concept map: steps [{kind, title, detail,
    tab, topic, source}] in priority order (cards due, weak concepts to
    revisit, practice left today, ...), and concepts [{name, mastery 0-1,
    status weak|shaky|solid|stale|studied}] built from probes, lesson quizzes,
    practice grids and card reviews."""
    return _call("GET", "/api/learning/today")


# ------------------------------------------------------------------ notebook
@server.tool()
def create_card(claim: str, evidence: str = "", topic: str = "", kind: str = "claim",
                source: str = "manual", concept_id: Optional[str] = None) -> dict:
    """Save one Notebook card. A claim card is ONE idea written as a full
    sentence the learner could say from memory, with its evidence beneath;
    kind="question" parks an open question instead. The card is linked to a
    concept-graph node (resolved from topic/claim unless concept_id is given)."""
    return _call("POST", "/api/cards", {"claim": claim, "evidence": evidence, "topic": topic,
                                         "kind": kind if kind in ("claim", "question") else "claim",
                                         "source": source if source in ("chat", "lesson", "polya", "manual", "story") else "manual",
                                         "concept_id": concept_id})


@server.tool()
def distill_card(answer: str, question: str = "", topic: str = "") -> dict:
    """Condense an explanation into one claim + evidence (without saving), with
    the concept it resolves to. Review it, then create_card."""
    return _call("POST", "/api/cards/distill", {"answer": answer, "question": question, "topic": topic}, timeout=120)


@server.tool()
def list_cards(q: Optional[str] = None, concept_id: Optional[str] = None, kind: Optional[str] = None) -> list[dict]:
    """Search the Notebook. Filters are optional: free text, a concept id, kind (claim|question)."""
    return _call("GET", "/api/cards", q=q, concept_id=concept_id, kind=kind)


@server.tool()
def notebook_board() -> dict:
    """The Notebook laid out by concept: {sections:[{concept_id,name,cards}], questions, total}.
    'questions' are the open ones the learner still has."""
    return _call("GET", "/api/cards/board")


@server.tool()
def update_card(card_id: str, claim: Optional[str] = None, evidence: Optional[str] = None,
                status: Optional[str] = None) -> dict:
    """Edit a card, or mark a question answered (status="answered")."""
    body = {k: v for k, v in {"claim": claim, "evidence": evidence, "status": status}.items() if v is not None}
    return _call("PATCH", f"/api/cards/{card_id}", body)


# -------------------------------------------------------------------- videos
@server.tool()
def render_story(topic: str, context: str = "", level: str = "teen", narrate: bool = True,
                 wait_seconds: int = 0, prior_knowledge: str = "") -> dict:
    """Start a narrated, multi-act animated explainer (one question, one
    teaching method, 4-6 acts, ~60-90 s). Takes several minutes. Returns the job;
    poll with story_status, or set wait_seconds to block up to that long.
    Pass the tutor's explanation as context so the video uses the same example,
    and assess_probes' prior_knowledge so it starts from what the learner knows."""
    job = _call("POST", "/api/ai/visualize", {
        "question": topic, "style": "animation", "quality": "low", "output_format": "gif",
        "async_render": True, "learner_level": _level(level), "mode": "story",
        "context": context[:8000], "narrate": narrate, "prior_knowledge": prior_knowledge[:1000]})
    job_id = job.get("animation_id")
    if not job_id:
        return job
    if wait_seconds > 0:
        return _wait(job_id, wait_seconds)
    return {"animation_id": job_id, "status": job.get("status"), "progress": job.get("progress")}


def _wait(job_id: str, wait_seconds: int) -> dict:
    deadline = time.time() + min(wait_seconds, 900)
    while True:
        st = _call("GET", f"/api/animations/{job_id}")
        if st.get("status") in ("completed", "error", "not_found") or time.time() > deadline:
            if st.get("url"):
                st["url"] = BASE + st["url"]
            return st
        time.sleep(5)


@server.tool()
def story_status(animation_id: str, wait_seconds: int = 0) -> dict:
    """Progress of a story render or revision: {status, progress, stage, url}.
    url is absolute once completed. wait_seconds blocks until done or timeout."""
    if wait_seconds > 0:
        return _wait(animation_id, wait_seconds)
    st = _call("GET", f"/api/animations/{animation_id}")
    if st.get("url"):
        st["url"] = BASE + st["url"]
    return st


@server.tool()
def story_outline(animation_id: str) -> dict:
    """The storyboard behind a finished story video: question, method, acts
    (title, visual, narration) and each part's start time and length."""
    m = _call("GET", f"/api/animations/{animation_id}/story")
    return {"question": m["story"].get("question"), "method": m["story"].get("method"),
            "title": m["story"].get("title"), "acts": m["story"]["acts"], "parts": m["parts"],
            "total_seconds": m["total"], "revisions": m.get("revisions", [])}


@server.tool()
def revise_story_act(animation_id: str, feedback: str, act_index: Optional[int] = None,
                     time_seconds: Optional[float] = None) -> dict:
    """"I lost the thread here": rewrite one act from the viewer's note, re-render
    only that act and re-join the video. Give act_index (0-based) or the
    timestamp. Returns a NEW job to poll with story_status; the old video stays."""
    body = {"feedback": feedback[:1000], "act_index": act_index, "time": time_seconds}
    return _call("POST", f"/api/animations/{animation_id}/revise", body)


@server.resource("euclid://notebook")
def notebook_resource() -> str:
    """The learner's Notebook as text: one line per card, grouped by concept."""
    board = _call("GET", "/api/cards/board")
    lines = []
    if board["questions"]:
        lines.append("## Questions I still have")
        lines += [f"- {c['claim']}" for c in board["questions"]]
    for s in board["sections"]:
        lines.append(f"## {s['name']}")
        for c in s["cards"]:
            lines.append(f"- {c['claim']}" + (f"\n  {c['evidence']}" if c.get("evidence") else ""))
    return "\n".join(lines) or "(empty notebook)"


if __name__ == "__main__":
    server.run()
