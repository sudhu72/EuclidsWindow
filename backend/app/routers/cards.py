"""The learner's notebook: atomic claim cards and open questions, linked to
concept-graph nodes and laid out by concept on a board."""
from datetime import datetime
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai.cards import distill, resolve_concept
from ..ai.engine import LocalLLMEngine
from ..db import User, get_db
from ..deps import get_current_user
from ..services.cards import CardService

router = APIRouter(tags=["cards"])
_engine = LocalLLMEngine()

KIND = "^(claim|question)$"
SOURCE = "^(chat|lesson|polya|manual|story)$"


class CardOut(BaseModel):
    id: str
    kind: str
    claim: str
    evidence: Optional[str] = None
    topic: Optional[str] = None
    concept_id: Optional[str] = None
    concept_name: Optional[str] = None
    source: str
    source_ref: Optional[str] = None
    status: str
    due_at: Optional[datetime] = None
    interval_days: float = 0.0
    ease: float = 2.5
    reviews: int = 0
    last_grade: Optional[int] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ReviewQueue(BaseModel):
    due: List[CardOut]
    due_count: int
    total: int
    next_due_at: Optional[datetime] = None


class GradeRequest(BaseModel):
    grade: int = Field(..., ge=0, le=3)  # 0 again, 1 hard, 2 good, 3 easy


class DistillRequest(BaseModel):
    question: str = Field("", max_length=2000)
    answer: str = Field(..., min_length=1, max_length=20000)
    topic: str = Field("", max_length=300)


class DistillResponse(BaseModel):
    claim: str
    evidence: str
    concept: str
    concept_id: Optional[str] = None
    concept_name: Optional[str] = None


class CardCreate(BaseModel):
    kind: str = Field("claim", pattern=KIND)
    claim: str = Field(..., min_length=1, max_length=600)
    evidence: str = Field("", max_length=4000)
    topic: str = Field("", max_length=300)
    concept_id: Optional[str] = Field(None, max_length=128)
    source: str = Field("manual", pattern=SOURCE)
    source_ref: str = Field("", max_length=300)


class CardPatch(BaseModel):
    kind: Optional[str] = Field(None, pattern=KIND)
    claim: Optional[str] = Field(None, min_length=1, max_length=600)
    evidence: Optional[str] = Field(None, max_length=4000)
    topic: Optional[str] = Field(None, max_length=300)
    concept_id: Optional[str] = Field(None, max_length=128)
    status: Optional[str] = Field(None, pattern="^(open|answered)$")


class BoardSection(BaseModel):
    concept_id: Optional[str]
    name: str
    cards: List[CardOut]


class BoardResponse(BaseModel):
    sections: List[BoardSection]
    questions: List[CardOut]
    total: int


def _concept_fields(concept_id: Optional[str], *texts: Optional[str]) -> Dict[str, Optional[str]]:
    from ..ai.concept_graph import get_concept_graph

    if concept_id:
        node = get_concept_graph().node(concept_id)
        if node:
            return {"concept_id": concept_id, "concept_name": node.get("name", concept_id)}
    cid, name = resolve_concept("", *texts)
    return {"concept_id": cid, "concept_name": name}


@router.post("/api/cards/distill", response_model=DistillResponse)
async def cards_distill(payload: DistillRequest) -> DistillResponse:
    """Preview: condense an exchange into one claim + evidence, with the concept it resolves to."""
    import asyncio

    out = await asyncio.to_thread(distill, _engine, payload.question, payload.answer, payload.topic)
    cid, name = resolve_concept(payload.answer, out.get("concept"), payload.topic, payload.question)
    return DistillResponse(**out, concept_id=cid, concept_name=name)


@router.post("/api/cards", response_model=CardOut)
async def cards_create(
    payload: CardCreate,
    user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CardOut:
    fields = payload.model_dump()
    fields.update(_concept_fields(payload.concept_id, payload.topic, payload.claim))
    card = CardService(db).create(user.id if user else None, **fields)
    return CardOut.model_validate(card)


@router.get("/api/cards", response_model=List[CardOut])
async def cards_list(
    concept_id: Optional[str] = None,
    kind: Optional[str] = None,
    q: Optional[str] = None,
    user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> List[CardOut]:
    cards = CardService(db).list(user.id if user else None, concept_id=concept_id, kind=kind, q=q)
    return [CardOut.model_validate(c) for c in cards]


@router.get("/api/cards/board", response_model=BoardResponse)
async def cards_board(
    user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BoardResponse:
    board = CardService(db).board(user.id if user else None)
    return BoardResponse(
        sections=[BoardSection(concept_id=s["concept_id"], name=s["name"],
                               cards=[CardOut.model_validate(c) for c in s["cards"]]) for s in board["sections"]],
        questions=[CardOut.model_validate(c) for c in board["questions"]],
        total=board["total"],
    )


@router.get("/api/cards/review", response_model=ReviewQueue)
async def cards_review(
    limit: int = 20,
    user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ReviewQueue:
    """Claim cards due for recall now (spaced review), oldest first."""
    q = CardService(db).due(user.id if user else None, limit=max(1, min(limit, 100)))
    return ReviewQueue(due=[CardOut.model_validate(c) for c in q["due"]], due_count=q["due_count"],
                       total=q["total"], next_due_at=q["next_due_at"])


@router.post("/api/cards/{card_id}/grade", response_model=CardOut)
async def cards_grade(
    card_id: str,
    payload: GradeRequest,
    user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CardOut:
    """Self-grade a recall (0 again, 1 hard, 2 good, 3 easy); reschedules the card."""
    card = CardService(db).grade(user.id if user else None, card_id, payload.grade)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or not a claim card")
    from ..services import mastery

    mastery.record(db, user.id if user else None, card.concept_name or card.topic or card.claim, "review",
                   payload.grade / 3, concept_id=card.concept_id, source_ref=f"card:{card.id}")
    return CardOut.model_validate(card)


@router.patch("/api/cards/{card_id}", response_model=CardOut)
async def cards_update(
    card_id: str,
    payload: CardPatch,
    user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CardOut:
    fields = {k: v for k, v in payload.model_dump().items() if v is not None}
    if "concept_id" in fields:
        fields.update(_concept_fields(fields["concept_id"]))
    card = CardService(db).update(user.id if user else None, card_id, **fields)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found")
    return CardOut.model_validate(card)


@router.delete("/api/cards/{card_id}")
async def cards_delete(
    card_id: str,
    user: Optional[User] = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, bool]:
    if not CardService(db).delete(user.id if user else None, card_id):
        raise HTTPException(status_code=404, detail="Card not found")
    return {"ok": True}
