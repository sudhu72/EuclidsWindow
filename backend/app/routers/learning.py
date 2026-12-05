"""The learner's concept map of mastery and the Today screen's next steps."""
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import PracticeAttempt, User, get_db
from ..deps import get_current_user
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


def _uid(user: Optional[User]) -> Optional[str]:
    return user.id if user else None


@router.post("/api/learning/event", status_code=204)
async def learning_event(payload: EventIn, user: Optional[User] = Depends(get_current_user),
                         db: Session = Depends(get_db)) -> None:
    """Record evidence from the browser (lesson-quiz answers)."""
    mastery.record(db, _uid(user), payload.concept, payload.kind, payload.score,
                   concept_id=payload.concept_id, source_ref=payload.source_ref)


@router.get("/api/learning/mastery", response_model=List[ConceptMastery])
async def learning_mastery(user: Optional[User] = Depends(get_current_user),
                           db: Session = Depends(get_db)) -> List[ConceptMastery]:
    return [ConceptMastery(**c) for c in mastery.mastery(mastery.events_for(db, _uid(user)))]


@router.get("/api/learning/today", response_model=Today)
async def learning_today(user: Optional[User] = Depends(get_current_user),
                         db: Session = Depends(get_db)) -> Today:
    uid = _uid(user)
    concepts = mastery.mastery(mastery.events_for(db, uid))
    due = CardService(db).due(uid, limit=1)["due_count"]
    q = db.query(PracticeAttempt)
    q = q.filter(PracticeAttempt.user_id == uid) if uid else q.filter(PracticeAttempt.user_id.is_(None))
    practice = progress_stats(q.all(), datetime.utcnow())
    return Today(
        steps=[Step(**s) for s in mastery.today(concepts, due, practice)],
        concepts=[ConceptMastery(**c) for c in concepts[:40]],
        due_cards=due, practice_today=practice["today"], practice_goal=practice["daily_goal"],
        streak_days=practice["streak_days"],
    )
