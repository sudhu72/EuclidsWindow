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
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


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
