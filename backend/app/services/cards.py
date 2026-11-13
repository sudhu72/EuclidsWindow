"""CRUD for the learner's notebook cards, scoped like conversations:
a logged-in user sees their own cards, an anonymous visitor sees the
anonymous ones."""
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from ..db import Card
from .spaced import schedule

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

    # ------------------------------------------------------------ spaced review
    def due(self, user_id: Optional[str], limit: int = 20) -> Dict[str, Any]:
        """Claim cards due for recall now, oldest first, plus when the next one is due."""
        now = datetime.utcnow()
        claims = self._scoped(user_id).filter(Card.kind == "claim")
        due = (claims.filter((Card.due_at.is_(None)) | (Card.due_at <= now))
               .order_by(Card.due_at.asc().nullsfirst()).limit(limit).all())
        due_count = claims.filter((Card.due_at.is_(None)) | (Card.due_at <= now)).count()
        upcoming = (claims.filter(Card.due_at > now).order_by(Card.due_at.asc()).first())
        return {"due": due, "due_count": due_count, "total": claims.count(),
                "next_due_at": upcoming.due_at if upcoming else None}

    def grade(self, user_id: Optional[str], card_id: str, grade: int) -> Optional[Card]:
        card = self.get(user_id, card_id)
        if not card or card.kind != "claim":
            return None
        interval, ease, due_at = schedule(grade, card.interval_days or 0.0, card.ease or 2.5, card.reviews or 0)
        card.interval_days, card.ease, card.due_at = interval, ease, due_at
        card.reviews = (card.reviews or 0) + 1
        card.last_grade = max(0, min(int(grade), 3))
        self.db.commit()
        self.db.refresh(card)
        return card
