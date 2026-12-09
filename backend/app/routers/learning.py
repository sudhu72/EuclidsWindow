"""The learner's concept map of mastery and the Today screen's next steps."""
from datetime import datetime
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import Card, Conversation, PracticeAttempt, User, get_db
from ..deps import get_learner
from ..services import mastery
from ..services.cards import CardService
from .practice import progress_stats

router = APIRouter(tags=["learning"])


class EventIn(BaseModel):
    concept: str = Field("", max_length=500)
    concept_id: Optional[str] = Field(None, max_length=128)
    kind: str = Field(..., pattern="^(probe|quiz|practice|review|lesson)$")
    score: Optional[float] = Field(None, ge=0, le=1)
    source_ref: str = Field("", max_length=300)


class ConceptMastery(BaseModel):
    key: str
    concept_id: Optional[str] = None
    name: str
    mastery: Optional[float] = None
    status: str
    checks: int
    studied: int
    last_seen: datetime
    days_since: int
    subject: Optional[str] = None


class Step(BaseModel):
    kind: str
    title: str
    detail: str
    tab: str
    topic: Optional[str] = None
    source: Optional[str] = None


class Today(BaseModel):
    steps: List[Step]
    concepts: List[ConceptMastery]
    due_cards: int
    practice_today: int
    practice_goal: int
    streak_days: int
    new_learner: bool = False


def _uid(user: Optional[User]) -> Optional[str]:
    return user.id if user else None


class GuestOut(BaseModel):
    guest_id: Optional[str] = None
    logged_in: bool = False


@router.get("/api/guest", response_model=GuestOut)
async def guest_profile(user: Optional[User] = Depends(get_learner)) -> GuestOut:
    """This browser's guest id (the cookie is httpOnly, so the page can't read
    it). Give it to tools such as the MCP server as EUCLID_GUEST."""
    if user is None:
        return GuestOut()
    return GuestOut(guest_id=user.id if user.is_guest else None, logged_in=not user.is_guest)


class CheckIn(BaseModel):
    answer: str = Field(..., max_length=400)
    reference: str = Field(..., max_length=400)


@router.post("/api/learning/check")
async def learning_check(payload: CheckIn) -> dict:
    """Does a typed answer match the correct option? true / false when it can
    be told mechanically (numbers by value, else exact wording), null when the
    learner should judge for themselves."""
    import re

    from ..ai.practice import check_answer

    reference = re.sub(r"^\s*\(?[A-Ea-e][).:]\s+", "", payload.reference)  # "B) 12" -> "12"
    verdict = check_answer(payload.answer, reference)
    # A wrong *number* is a real miss; a different wording of words is not.
    return {"correct": verdict if verdict is not False or re.search(r"\d", reference) else None}


@router.post("/api/learning/event", status_code=204)
async def learning_event(payload: EventIn, user: Optional[User] = Depends(get_learner),
                         db: Session = Depends(get_db)) -> None:
    """Record evidence from the browser (lesson-quiz answers)."""
    mastery.record(db, _uid(user), payload.concept, payload.kind, payload.score,
                   concept_id=payload.concept_id, source_ref=payload.source_ref)


@router.get("/api/learning/constructions")
async def learning_constructions(user: Optional[User] = Depends(get_learner), db: Session = Depends(get_db)) -> Dict[str, int]:
    """Compass Room problems this learner has built: problem id -> fewest moves."""
    return mastery.constructions(mastery.events_for(db, _uid(user)))


@router.get("/api/learning/mastery", response_model=List[ConceptMastery])
async def learning_mastery(user: Optional[User] = Depends(get_learner),
                           db: Session = Depends(get_db)) -> List[ConceptMastery]:
    return [ConceptMastery(**c) for c in mastery.mastery(mastery.events_for(db, _uid(user)))]


@router.get("/api/learning/today", response_model=Today)
async def learning_today(user: Optional[User] = Depends(get_learner),
                         db: Session = Depends(get_db)) -> Today:
    uid = _uid(user)
    concepts = mastery.mastery(mastery.events_for(db, uid))
    due = CardService(db).due(uid, limit=1)["due_count"]
    q = db.query(PracticeAttempt)
    q = q.filter(PracticeAttempt.user_id == uid) if uid else q.filter(PracticeAttempt.user_id.is_(None))
    practice = progress_stats(q.all(), datetime.utcnow())
    convs = db.query(Conversation.id)
    convs = convs.filter(Conversation.user_id == uid) if uid else convs.filter(Conversation.user_id.is_(None))
    has_history = convs.first() is not None
    claims = CardService(db)._scoped(uid).filter(Card.kind == "claim").all()
    shown = mastery.with_notebook(concepts, claims)
    return Today(
        steps=[Step(**s) for s in mastery.today(concepts, due, practice, has_history)],
        concepts=[ConceptMastery(**c) for c in shown[:40]],
        due_cards=due, practice_today=practice["today"], practice_goal=practice["daily_goal"],
        streak_days=practice["streak_days"],
        new_learner=mastery.is_new_learner(concepts, due, practice, has_history),
    )
