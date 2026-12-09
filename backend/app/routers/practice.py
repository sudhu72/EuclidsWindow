"""Practice tab: a stream of web problems solved with the Want / Have / Plan /
Execute grid, a tutor that reviews each box, and day-by-day progress."""
import asyncio
from datetime import datetime, timedelta
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai.practice import AREAS, DIFFICULTY_LEVELS, SOURCES, PracticeTutor, ProblemFeed, custom_problem, prerequisites
from ..db import PracticeAttempt, User, get_db
from ..deps import get_learner

router = APIRouter(tags=["practice"])

feed = ProblemFeed()
tutor = PracticeTutor()

DAILY_GOAL = 3
RETRY_AFTER = timedelta(days=1)
RETRY_CHANCE = 0.4  # share of draws that bring back a missed problem, when one is due


class ProblemOut(BaseModel):
    """A problem as the browser sees it: never the answer or the solution."""
    id: str
    source: str
    source_label: str
    source_url: str
    subject: str
    difficulty: str
    text: str
    # Set when this is a second try at a problem the learner missed earlier.
    note: str = ""
    # Propositions of Euclid's Elements the problem rests on (e.g. ["I.47"]).
    elements: List[str] = Field(default_factory=list)
    # A problem-specific prompt for the Plan box (e.g. "name the proposition").
    plan_hint: str = ""
    # Library sources a problem written from the learner's books was modelled on.
    based_on: List[dict] = Field(default_factory=list)
    # Proof exercises: givens, goal, figure, what may be cited (see ai/proofs.py).
    proof: Optional[dict] = None


class Boxes(BaseModel):
    want: str = Field("", max_length=2000)
    have: str = Field("", max_length=4000)
    plan: str = Field("", max_length=4000)
    work: str = Field("", max_length=8000)
    answer: str = Field("", max_length=400)
    check: str = Field("", max_length=2000)
    # What the learner's figure shows (geometry), as the app measured it.
    figure: str = Field("", max_length=3000)


class ReviewRequest(BaseModel):
    problem_id: str = Field(..., max_length=200)
    # Only for the learner's own problems (id "custom/..."), which no feed can re-fetch.
    problem_text: str = Field("", max_length=1500)
    area: str = Field("all", pattern="^(want|have|plan|execute|all)$")
    boxes: Boxes
    level: str = "teen"
    mode: str = Field("tutor", pattern="^(tutor|drill)$")
    seconds: Optional[int] = Field(None, ge=0, le=86400)


class AreaReview(BaseModel):
    score: int
    feedback: str
    hint: str = ""


class ModelGrid(BaseModel):
    want: str
    have: List[str]
    plan: str


class ReviewResponse(BaseModel):
    areas: Dict[str, AreaReview]
    summary: str = ""
    missing_givens: List[str] = []
    # Only on the final ("all") review, once the student has committed.
    answer_correct: Optional[bool] = None
    reference_answer: Optional[str] = None
    solution: Optional[str] = None
    model_grid: Optional[ModelGrid] = None


class Prereq(BaseModel):
    concept: str
    refresher: str
    concept_id: Optional[str] = None
    concept_name: Optional[str] = None


class AreaTrend(BaseModel):
    recent: Optional[float]   # mean score, last 7 days
    previous: Optional[float]  # mean score, the 7 days before


class Progress(BaseModel):
    total: int
    today: int
    daily_goal: int
    streak_days: int
    correct_rate: Optional[float]
    areas: Dict[str, AreaTrend]
    focus: Optional[str]
    history: List[Dict[str, object]]  # last 14 days: date, count, mean grid score


@router.get("/api/practice/sources")
async def practice_sources() -> Dict[str, object]:
    return {"sources": SOURCES, "difficulties": list(DIFFICULTY_LEVELS)}


@router.get("/api/practice/next", response_model=ProblemOut)
async def practice_next(source: str = "mixed", level: str = "teen", difficulty: str = "any",
                        exclude: str = "", pick: str = "", user: Optional[User] = Depends(get_learner),
                        db: Session = Depends(get_db)) -> ProblemOut:
    if source not in SOURCES:
        raise HTTPException(status_code=422, detail=f"Unknown source '{source}'.")
    excluded = [e for e in exclude.split(",") if e][:50]
    # Syllabus practice: one topic's problems ("syllabus-topic:{sid}/{tid}"), or the
    # topic the learner is on until it is solid, then the next.
    if source == "syllabus" or pick.startswith("syllabus-topic:"):
        got = await asyncio.to_thread(_syllabus_problem, pick, excluded, user, db)
        if got:
            return ProblemOut(**{k: got[k] for k in ProblemOut.model_fields if got.get(k) is not None})
        if source == "syllabus":
            source = "mixed"  # no published syllabus, or nothing could be written
    # A specific problem asked for (e.g. "Prove it yourself" from the Euclid section).
    if pick and not pick.startswith("syllabus-topic:"):
        chosen = await asyncio.to_thread(feed.get, pick)
        if chosen:
            return ProblemOut(**{k: chosen[k] for k in ProblemOut.model_fields if chosen.get(k) is not None})
    retry = _due_retry(db, user, source, excluded)
    if retry:
        return retry
    if source == "focus":
        # The weakest concept that maps to a MATH subject; no history yet → mixed.
        from ..services import mastery

        concepts = mastery.mastery(mastery.events_for(db, user.id if user else None))
        source = mastery.weakest_subject(concepts) or "mixed"
    problem = await asyncio.to_thread(feed.next, source, level, difficulty, excluded)
    return ProblemOut(**{k: problem[k] for k in ProblemOut.model_fields if problem.get(k) is not None})


def _syllabus_problem(pick: str, excluded: List[str], user: Optional[User], db: Session) -> Optional[dict]:
    from ..ai import syllabus as sy
    from ..ai.syllabus_practice import get_syllabus_problems, next_topic
    from ..services import mastery

    bank = get_syllabus_problems()
    if pick.startswith("syllabus-topic:"):
        sid, _, tid = pick.split(":", 1)[1].partition("/")
        return bank.next(sid, tid, set(excluded))
    published = [s for s in sy.load_all() if s.get("published")]
    if not published:
        return None
    # The syllabus the learner practised last, else the first published one.
    recent = list(reversed(excluded))
    sid = next((p.split("/")[1] for p in recent if p.startswith("syl/")), None)
    s = next((x for x in published if x["id"] == sid), published[0])
    status = sy.topic_status(s, mastery.events_for(db, user.id if user else None))
    tid = next_topic(s, status, recent)
    return bank.next(s["id"], tid, set(excluded)) if tid else None


def _due_retry(db: Session, user: Optional[User], source: str, exclude: List[str],
               now: Optional[datetime] = None, chance: Optional[float] = None) -> Optional[ProblemOut]:
    """Sometimes, a problem missed at least a day ago: wrong answer or a grid
    of 6/12 or less on the latest attempt. Retrying after a gap is what turns
    a miss into learning. Only from the chosen stream (mixed/focus take any)."""
    import random

    if random.random() >= (RETRY_CHANCE if chance is None else chance):
        return None
    now = now or datetime.utcnow()
    q = db.query(PracticeAttempt)
    q = q.filter(PracticeAttempt.user_id == user.id) if user else q.filter(PracticeAttempt.user_id.is_(None))
    latest: Dict[str, PracticeAttempt] = {}
    for a in q.order_by(PracticeAttempt.created_at).all():
        latest[a.problem_id] = a
    due = [
        a for a in latest.values()
        if a.problem_id not in exclude
        and a.created_at <= now - RETRY_AFTER
        and (a.answer_correct is False or a.want_score + a.have_score + a.plan_score + a.execute_score <= 6)
        and (source in ("mixed", "focus") or a.source == source)
    ]
    for a in sorted(due, key=lambda a: a.created_at):
        problem = feed.get(a.problem_id)
        if problem:
            days = (now - a.created_at).days
            when = "yesterday" if days <= 1 else f"{days} days ago"
            out = ProblemOut(**{k: problem[k] for k in ProblemOut.model_fields if k != "note" and problem.get(k) is not None})
            out.note = f"Second try: this one got away from you {when}. Fresh eyes often see the plan."
            return out
    return None


@router.get("/api/practice/stream-for")
async def practice_stream_for(topic: str) -> Dict[str, str]:
    """Which practice stream exercises a lesson topic (for "Practise this")."""
    from ..services import mastery

    source = await asyncio.to_thread(mastery.stream_for, topic[:500])
    return {"source": source, "label": SOURCES.get(source, source)}


_prereq_cache: Dict[str, List[Dict[str, object]]] = {}


@router.get("/api/practice/prereqs", response_model=List[Prereq])
async def practice_prereqs(problem_id: str, level: str = "teen", text: str = "") -> List[Prereq]:
    """What to know before starting — shown as a hint, so it never names the method's steps.
    `text` carries the learner's own problem (id "custom/...")."""
    key = f"{problem_id}|{level}"
    if key not in _prereq_cache:
        problem = custom_problem(problem_id, text[:1500]) or await asyncio.to_thread(feed.get, problem_id)
        if not problem:
            raise HTTPException(status_code=404, detail="Problem not found.")
        _prereq_cache[key] = await asyncio.to_thread(prerequisites, problem, tutor._engine, level)
        if len(_prereq_cache) > 500:
            _prereq_cache.pop(next(iter(_prereq_cache)))
    return [Prereq(**p) for p in _prereq_cache[key]]


@router.post("/api/practice/review", response_model=ReviewResponse)
async def practice_review(
    payload: ReviewRequest,
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> ReviewResponse:
    problem = custom_problem(payload.problem_id, payload.problem_text) or await asyncio.to_thread(feed.get, payload.problem_id)
    if not problem:
        raise HTTPException(status_code=404, detail="That problem could not be found again; load a new one.")
    final = payload.area == "all"
    areas = list(AREAS) if final else [payload.area]
    result = await asyncio.to_thread(
        tutor.review, problem, payload.boxes.model_dump(), areas, payload.level, final
    )
    if final:
        scores = {a: result["areas"][a]["score"] for a in AREAS}
        _record_mastery(db, user, problem, payload.level, scores, result.get("answer_correct"))
        db.add(PracticeAttempt(
            user_id=user.id if user else None,
            problem_id=problem["id"], source=problem["source"], subject=problem.get("subject"),
            mode=payload.mode, want_score=scores["want"], have_score=scores["have"],
            plan_score=scores["plan"], execute_score=scores["execute"],
            answer_correct=result.get("answer_correct"), seconds=payload.seconds,
        ))
        db.commit()
    return ReviewResponse(**result)


def _record_mastery(db: Session, user: Optional[User], problem: dict, level: str,
                    scores: Dict[str, int], answer_correct: Optional[bool]) -> None:
    """A graded grid is evidence on the problem's concepts: its prerequisites
    (when they were looked up) and its subject."""
    from ..services import mastery

    score = sum(scores.values()) / 12
    if answer_correct is not None:
        score = (score + (1.0 if answer_correct else 0.0)) / 2
    uid = user.id if user else None
    concepts = [(p.get("concept_name") or p["concept"], p.get("concept_id"))
                for p in _prereq_cache.get(f"{problem['id']}|{level}", [])]
    if problem.get("syllabus_ref"):  # written for a syllabus topic: that topic's concept
        concepts.append(("", problem.get("concept") or None) if problem.get("concept") else (problem.get("subject") or "", None))
    elif problem.get("subject"):  # a learner's own problem has none
        concepts.append((problem["subject"], None))
    ref = f"practice:{problem['id']}"
    if problem.get("syllabus_ref"):
        ref = f"syllabus:{problem['syllabus_ref']}|{ref}"
    seen = set()
    for name, cid in concepts:
        key = mastery.resolve(name, cid)["key"] if name or cid else None
        if key and key not in seen:  # a prerequisite and the subject can be one concept
            seen.add(key)
            mastery.record(db, uid, name, "practice", score, concept_id=cid, source_ref=ref, commit=False)


@router.get("/api/practice/progress", response_model=Progress)
async def practice_progress(
    user: Optional[User] = Depends(get_learner),
    db: Session = Depends(get_db),
) -> Progress:
    q = db.query(PracticeAttempt)
    q = q.filter(PracticeAttempt.user_id == user.id) if user else q.filter(PracticeAttempt.user_id.is_(None))
    attempts = q.order_by(PracticeAttempt.created_at).all()
    return Progress(**progress_stats(attempts, datetime.utcnow()))


def progress_stats(attempts: List[PracticeAttempt], now: datetime) -> Dict[str, object]:
    today = now.date()
    by_day: Dict[object, List[PracticeAttempt]] = {}
    for a in attempts:
        by_day.setdefault(a.created_at.date(), []).append(a)

    # A streak counts back from today, or from yesterday if today is still open.
    streak, day = 0, today if today in by_day else today - timedelta(days=1)
    while day in by_day:
        streak += 1
        day -= timedelta(days=1)

    def mean(xs):
        return round(sum(xs) / len(xs), 2) if xs else None

    recent = [a for a in attempts if a.created_at >= now - timedelta(days=7)]
    previous = [a for a in attempts if now - timedelta(days=14) <= a.created_at < now - timedelta(days=7)]
    areas = {
        area: {"recent": mean([getattr(a, f"{area}_score") for a in recent]),
               "previous": mean([getattr(a, f"{area}_score") for a in previous])}
        for area in AREAS
    }
    scored = {k: v["recent"] for k, v in areas.items() if v["recent"] is not None}
    focus = min(scored, key=scored.get) if scored and min(scored.values()) < 3 else None
    checked = [a.answer_correct for a in attempts if a.answer_correct is not None]

    history = []
    for i in range(13, -1, -1):
        d = today - timedelta(days=i)
        day_attempts = by_day.get(d, [])
        history.append({
            "date": d.isoformat(),
            "count": len(day_attempts),
            "score": mean([a.want_score + a.have_score + a.plan_score + a.execute_score for a in day_attempts]),
        })
    return {
        "total": len(attempts),
        "today": len(by_day.get(today, [])),
        "daily_goal": DAILY_GOAL,
        "streak_days": streak,
        "correct_rate": mean([1.0 if c else 0.0 for c in checked]),
        "areas": areas,
        "focus": focus,
        "history": history,
    }


class ProofStep(BaseModel):
    statement: str = Field("", max_length=600)
    reason: str = Field("", max_length=120)


class ProofCheckRequest(BaseModel):
    problem_id: str = Field(..., max_length=200)
    steps: List[ProofStep] = Field(default_factory=list, max_length=40)
    level: str = "teen"


@router.post("/api/practice/proof-check")
async def proof_check(req: ProofCheckRequest, user: Optional[User] = Depends(get_learner),
                      db: Session = Depends(get_db)) -> dict:
    """Check a proof step by step: structure (reasons, order, circularity)
    deterministically, then each step's logic by the tutor."""
    from ..ai.proofs import check, exercises
    from ..services import mastery

    ex_id = req.problem_id.split("/", 1)[1] if req.problem_id.startswith("proof/") else ""
    ex = exercises().get(ex_id)
    if not ex:
        raise HTTPException(status_code=404, detail="Not a proof exercise")
    result = await asyncio.to_thread(check, ex, [s.model_dump() for s in req.steps], req.level)
    if result["steps"]:
        mastery.record(db, user.id if user else None, ex["title"], "practice", result["score"] / 3,
                       source_ref=f"proof:{ex_id}")
    return result


class EarlyAnswer(BaseModel):
    skill: str = Field(..., min_length=1, max_length=80)
    correct: bool


@router.post("/api/early/answer")
def early_answer(body: EarlyAnswer, user: Optional[User] = Depends(get_learner), db: Session = Depends(get_db)) -> dict:
    """One early-years answer (first try only), recorded on the learner's map."""
    from ..services import mastery

    mastery.record(db, user.id if user else None, body.skill, "practice", 1.0 if body.correct else 0.0, source_ref="early")
    return {"ok": True}


@router.get("/api/paths")
def learning_paths() -> dict:
    """The learning paths (early years, undergraduate core, graduate track), with
    every concept and practice source checked against what exists."""
    import json as _json
    from pathlib import Path

    from ..ai.concept_graph import get_concept_graph

    data = _json.loads((Path(__file__).resolve().parents[2] / "data" / "learning_paths.json").read_text())
    graph = get_concept_graph()
    for track in data["tracks"]:
        for stage in track["stages"]:
            for item in stage["items"]:
                node = graph.node(item["concept"])
                item["concept_name"] = (node or {}).get("name")
                if item.get("practice") not in SOURCES:
                    item.pop("practice", None)
    # Published syllabi are paths too (syllabus mode).
    from ..ai import syllabus as sy

    for s in sy.load_all():
        if s.get("published"):
            track = sy.as_track(s)
            for st in track["stages"]:
                for item in st["items"]:
                    node = graph.node(item["concept"]) if item["concept"] else None
                    item["concept_name"] = (node or {}).get("name")
            data["tracks"].append(track)
    return data
