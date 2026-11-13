"""CRUD for the learner's notebook cards, scoped like conversations:
a logged-in user sees their own cards, an anonymous visitor sees the
anonymous ones."""
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from ..db import Card

EDITABLE = ("kind", "claim", "evidence", "topic", "concept_id", "concept_name", "status", "source_ref")


class CardService:
    def __init__(self, db: Session):
        self.db = db

    def _scoped(self, user_id: Optional[str]):
        q = self.db.query(Card)
        return q.filter(Card.user_id == user_id) if user_id else q.filter(Card.user_id.is_(None))

    def create(self, user_id: Optional[str], **fields: Any) -> Card:
        card = Card(user_id=user_id, **{k: v for k, v in fields.items() if k in EDITABLE or k == "source"})
        self.db.add(card)
        self.db.commit()
        self.db.refresh(card)
        return card

    def get(self, user_id: Optional[str], card_id: str) -> Optional[Card]:
        return self._scoped(user_id).filter(Card.id == card_id).first()

    def list(self, user_id: Optional[str], concept_id: Optional[str] = None,
             kind: Optional[str] = None, q: Optional[str] = None, limit: int = 500) -> List[Card]:
        query = self._scoped(user_id)
        if concept_id:
            query = query.filter(Card.concept_id == concept_id)
        if kind:
            query = query.filter(Card.kind == kind)
        if q:
            like = f"%{q.strip()}%"
            query = query.filter(Card.claim.ilike(like) | Card.evidence.ilike(like) | Card.topic.ilike(like))
        return query.order_by(Card.created_at.desc()).limit(limit).all()

    def update(self, user_id: Optional[str], card_id: str, **fields: Any) -> Optional[Card]:
        card = self.get(user_id, card_id)
        if not card:
            return None
        for k, v in fields.items():
            if k in EDITABLE and v is not None:
                setattr(card, k, v)
        self.db.commit()
        self.db.refresh(card)
        return card

    def delete(self, user_id: Optional[str], card_id: str) -> bool:
        card = self.get(user_id, card_id)
        if not card:
            return False
        self.db.delete(card)
        self.db.commit()
        return True

    def board(self, user_id: Optional[str]) -> Dict[str, Any]:
        """Cards grouped for the Notebook: one section per concept, open
        questions in their own section, unlinked claims under 'Unsorted'."""
        cards = self.list(user_id)
        sections: Dict[str, Dict[str, Any]] = {}
        questions: List[Card] = []
        for c in cards:
            if c.kind == "question" and c.status != "answered":
                questions.append(c)
                continue
            key = c.concept_id or "__unsorted__"
            sec = sections.setdefault(key, {
                "concept_id": c.concept_id, "name": c.concept_name or c.topic or "Unsorted", "cards": []})
            sec["cards"].append(c)
        ordered = sorted(sections.values(), key=lambda s: (-len(s["cards"]), s["name"].lower()))
        return {"sections": ordered, "questions": questions, "total": len(cards)}
