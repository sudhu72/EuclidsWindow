"""How well the learner knows each concept, from everything they have done.

Probes, lesson quizzes, practice grids and card recalls each leave a
LearningEvent on a concept. Mastery is a recency-weighted mean of the scored
events (half-life two weeks, so old wins fade), and the Today screen turns the
result, the review queue and the practice record into a short list of next
steps.
"""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional

from sqlalchemy.orm import Session

from ..db import LearningEvent

HALF_LIFE_DAYS = 14.0
KIND_WEIGHT = {"practice": 1.0, "review": 1.0, "quiz": 0.7, "probe": 0.7}
WEAK, SOLID = 0.5, 0.8
STALE_DAYS = 21

# Concept name → the practice stream that exercises it (MATH subjects).
SUBJECT_KEYWORDS = [
    ("counting_and_probability", ("probab", "combinat", "permutation", "counting", "factorial", "binomial", "expected")),
    ("number_theory", ("prime", "divisib", "modular", "modulo", "gcd", "lcm", "number theory", "remainder", "congruen")),
    ("geometry", ("triangle", "circle", "angle", "geometr", "pythag", "polygon", "similar", "area", "volume", "perimeter")),
    ("precalculus", ("trig", "sine", "cosine", "vector", "complex", "matri", "polar")),
    ("intermediate_algebra", ("polynomial", "inequal", "logarithm", "exponential", "sequence", "series", "vieta", "function")),
    ("algebra", ("equation", "linear", "algebra", "quadratic", "factor", "expression", "slope", "variable")),
    ("prealgebra", ("fraction", "percent", "ratio", "decimal", "arithmetic", "negative", "integer", "order of operations")),
]


def stream_for(topic: str) -> str:
    """The practice stream that exercises a lesson topic: its own words first,
    then the concept-graph node it resolves to, else the mixed stream."""
    return subject_for(topic) or subject_for(resolve(topic)["concept_name"] or "") or "mixed"


def subject_for(name: str) -> Optional[str]:
    n = (name or "").lower()
    for subject, words in SUBJECT_KEYWORDS:
        if any(w in n for w in words):
            return subject
    return None


def resolve(text: str, concept_id: Optional[str] = None) -> Dict[str, Optional[str]]:
    """{key, concept_id, concept_name} for free text or a known concept id."""
    from ..ai.concept_graph import get_concept_graph

    graph = get_concept_graph()
    nid = concept_id if concept_id and graph.node(concept_id) else graph.resolve(text or "")
    if nid:
        return {"key": nid, "concept_id": nid, "concept_name": (graph.node(nid) or {}).get("name", nid)}
    name = re.sub(r"\s+", " ", (text or "").strip().rstrip("?.!"))[:200]
    return {"key": "t:" + name.lower()[:150], "concept_id": None, "concept_name": name}


def record(db: Session, user_id: Optional[str], text: str, kind: str, score: Optional[float],
           concept_id: Optional[str] = None, source_ref: str = "", commit: bool = True) -> Optional[LearningEvent]:
    """Log one piece of evidence. Blank concepts are ignored, never an error:
    recording must not break the action that produced it."""
    if not (text or concept_id):
        return None
    c = resolve(text, concept_id)
    if not c["concept_name"]:
        return None
    # Evidence from a lesson asked from a syllabus topic also counts for that topic.
    if not source_ref.startswith("syllabus:"):
        try:
            from ..ai.syllabus import topic_for_text

            topic = topic_for_text(text)
        except Exception:  # noqa: BLE001 - tagging must never block recording
            topic = None
        if topic:
            source_ref = f"syllabus:{topic}|{source_ref}"
    ev = LearningEvent(
        user_id=user_id, concept_key=c["key"], concept_id=c["concept_id"], concept_name=c["concept_name"],
        kind=kind, score=None if score is None else max(0.0, min(1.0, float(score))), source_ref=source_ref[:300],
    )
    db.add(ev)
    if commit:
        db.commit()
    return ev


def constructions(events: Iterable[LearningEvent]) -> Dict[str, int]:
    """Compass Room problems built, with the fewest moves, from events tagged
    "room:{problem}:{moves}" (one event per concept the construction teaches)."""
    best: Dict[str, int] = {}
    for ev in events:
        m = re.match(r"room:([\w-]+):(\d+)", ev.source_ref or "")
        if m:
            best[m.group(1)] = min(int(m.group(2)), best.get(m.group(1), 10**6))
    return best


def events_for(db: Session, user_id: Optional[str]) -> List[LearningEvent]:
    q = db.query(LearningEvent)
    q = q.filter(LearningEvent.user_id == user_id) if user_id else q.filter(LearningEvent.user_id.is_(None))
    return q.order_by(LearningEvent.created_at).all()


def mastery(events: Iterable[LearningEvent], now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """Per concept: mastery 0..1 (None if never checked), status, evidence count, last seen.

    status: "weak" < 0.5 <= "shaky" < 0.8 <= "solid"; "studied" when only
    lessons touched it; "stale" when solid but not seen for three weeks.
    """
    now = now or datetime.utcnow()
    by: Dict[str, Dict[str, Any]] = {}
    for ev in events:
        c = by.setdefault(ev.concept_key, {"key": ev.concept_key, "concept_id": ev.concept_id,
                                           "name": ev.concept_name, "w": 0.0, "ws": 0.0, "checks": 0,
                                           "studied": 0, "last_seen": ev.created_at, "last_kind": ev.kind})
        c["last_seen"], c["last_kind"] = ev.created_at, ev.kind
        if ev.score is None:
            c["studied"] += 1
            continue
        age = max(0.0, (now - ev.created_at).total_seconds() / 86400)
        w = KIND_WEIGHT.get(ev.kind, 0.7) * 0.5 ** (age / HALF_LIFE_DAYS)
        c["w"] += w
        c["ws"] += w * ev.score
        c["checks"] += 1
    out = []
    for c in by.values():
        m = round(c["ws"] / c["w"], 2) if c["w"] > 0 else None
        days = (now - c["last_seen"]).days
        if m is None:
            status = "studied"
        elif m < WEAK:
            status = "weak"
        elif m < SOLID:
            status = "shaky"
        else:
            status = "stale" if days >= STALE_DAYS else "solid"
        out.append({"key": c["key"], "concept_id": c["concept_id"], "name": c["name"], "mastery": m,
                    "status": status, "checks": c["checks"], "studied": c["studied"],
                    "last_seen": c["last_seen"], "days_since": days, "subject": subject_for(c["name"])})
    order = {"weak": 0, "shaky": 1, "stale": 2, "studied": 3, "solid": 4}
    out.sort(key=lambda c: (order[c["status"]], c["mastery"] if c["mastery"] is not None else 1, -c["last_seen"].timestamp()))
    return out


def with_notebook(concepts: List[Dict[str, Any]], cards: Iterable[Any], now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """Add concepts the learner has claim cards on but no evidence for yet, as
    status "noted", so the map reflects what they've studied, not only what
    they've been tested on."""
    now = now or datetime.utcnow()
    known = {c["key"] for c in concepts} | {c["name"].lower() for c in concepts}
    noted: Dict[str, Dict[str, Any]] = {}
    for card in cards:
        name = card.concept_name or card.topic or ""
        key = card.concept_id or ("t:" + name.lower()[:150])
        if not name or key in known or name.lower() in known or key in noted:
            continue
        noted[key] = {"key": key, "concept_id": card.concept_id, "name": name[:200], "mastery": None,
                      "status": "noted", "checks": 0, "studied": 0, "last_seen": card.created_at,
                      "days_since": (now - card.created_at).days, "subject": subject_for(name)}
    return concepts + sorted(noted.values(), key=lambda c: c["name"].lower())


def weakest_subject(concepts: List[Dict[str, Any]]) -> Optional[str]:
    """The practice stream for the weakest concept that maps to one."""
    for c in concepts:
        if c["status"] in ("weak", "shaky") and c["subject"]:
            return c["subject"]
    return None


def is_new_learner(concepts: List[Dict[str, Any]], due_cards: int, practice: Dict[str, Any],
                   has_history: bool = False) -> bool:
    """Nothing done yet: no concept touched, no card, no practice grid, no
    earlier conversation."""
    return not concepts and not due_cards and not practice.get("total") and not has_history


def today(concepts: List[Dict[str, Any]], due_cards: int, practice: Dict[str, Any],
          has_history: bool = False) -> List[Dict[str, Any]]:
    """Ordered next steps. Each: {kind, title, detail, tab, topic?, source?}."""
    if is_new_learner(concepts, due_cards, practice, has_history):
        # A practice quota means nothing before the app knows the learner:
        # start from something they're curious about.
        return [{"kind": "start", "tab": "learn", "title": "Start with something you're curious about",
                 "detail": "Pick an idea below. A short check of what you already know, then a lesson that starts there."}]
    steps: List[Dict[str, Any]] = []
    if due_cards:
        steps.append({"kind": "review", "tab": "notebook",
                      "title": f"Review {due_cards} card{'s' if due_cards != 1 else ''}",
                      "detail": "Recall each idea before you look; spaced review is what makes it stick."})
    weak = [c for c in concepts if c["status"] == "weak"][:2]
    for c in weak:
        steps.append({"kind": "relearn", "tab": "learn", "topic": c["name"],
                      "title": f"Revisit {c['name']}",
                      "detail": f"You've scored {round((c['mastery'] or 0) * 100)}% on it so far. A short lesson, then check again."})
    left = practice.get("daily_goal", 3) - practice.get("today", 0)
    if left > 0:
        subject = weakest_subject(concepts)
        focus = practice.get("focus")
        detail = f"Your {focus.title()} box is weakest this week." if focus else "Want, Have, Plan, Execute on every problem."
        if subject:
            detail += " Problems are picked from your weak spots."
        steps.append({"kind": "practice", "tab": "practice", "source": "focus" if subject else "mixed",
                      "title": f"Practice {left} more problem{'s' if left != 1 else ''} today", "detail": detail})
    for c in [c for c in concepts if c["status"] == "shaky"][:1]:
        steps.append({"kind": "relearn", "tab": "learn", "topic": c["name"], "title": f"Firm up {c['name']}",
                      "detail": f"{round((c['mastery'] or 0) * 100)}% so far: nearly there."})
    for c in [c for c in concepts if c["status"] == "studied"][:1]:
        if c["subject"]:  # problems exist for it: test yourself there
            steps.append({"kind": "check", "tab": "practice", "source": c["subject"], "topic": c["name"],
                          "title": f"Check yourself on {c['name']}",
                          "detail": "You studied it but haven't tested it yet. Try a couple of problems on it."})
        else:
            steps.append({"kind": "check", "tab": "learn", "topic": c["name"], "title": f"Check yourself on {c['name']}",
                          "detail": "You studied it but haven't tested it yet. Open the lesson again and try its quiz."})
    for c in [c for c in concepts if c["status"] == "stale"][:1]:
        steps.append({"kind": "refresh", "tab": "learn", "topic": c["name"], "title": f"Refresh {c['name']}",
                      "detail": f"Solid once, but {c['days_since']} days ago."})
    if not steps:
        steps.append({"kind": "start", "tab": "learn", "title": "Start a lesson",
                      "detail": "Pick any idea you're curious about; everything you do here builds your map."})
    return steps
