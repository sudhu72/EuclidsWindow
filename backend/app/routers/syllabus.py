"""Syllabus mode: extract, review, publish and follow a syllabus (see ai/syllabus.py)."""
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai import syllabus as sy
from ..db import User, get_db
from ..deps import get_current_user, get_learner, require_admin
from ..services import mastery

router = APIRouter(prefix="/api/syllabi", tags=["syllabus"])


class ExtractIn(BaseModel):
    source: str = Field(..., min_length=1, max_length=500)
    title: str = Field(..., min_length=1, max_length=120)


class SyllabusIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    units: List[dict]
    exclude_tags: List[str] = Field(default_factory=list)
    published: bool = False


def _visible(s: dict, user: Optional[User]) -> bool:
    return s.get("published") or bool(user and getattr(user, "is_admin", False))


@router.get("")
def list_syllabi(user: Optional[User] = Depends(get_current_user)) -> List[dict]:
    return [{"id": s["id"], "title": s["title"], "source": s["source"], "published": s.get("published", False),
             "units": len(s["units"]), "topics": sum(len(u["topics"]) for u in sy.in_scope(s))}
            for s in sy.load_all() if _visible(s, user)]


@router.post("/extract", dependencies=[Depends(require_admin)])
def extract(body: ExtractIn) -> dict:
    if not sy.document_text(body.source).strip():
        raise HTTPException(status_code=404, detail=f"“{body.source}” isn't in the library (add it there first).")
    return {"job": sy.start_job(body.source, body.title)}


@router.get("/jobs/{jid}")
def job(jid: str) -> dict:
    j = sy.job(jid)
    if not j:
        raise HTTPException(status_code=404, detail="No such job")
    return j


@router.get("/{sid}")
def get_syllabus(sid: str, user: Optional[User] = Depends(get_current_user)) -> dict:
    s = sy.get(sid)
    if not s or not _visible(s, user):
        raise HTTPException(status_code=404, detail="Syllabus not found")
    return s


@router.put("/{sid}", dependencies=[Depends(require_admin)])
def update(sid: str, body: SyllabusIn) -> dict:
    s = sy.get(sid)
    if not s:
        raise HTTPException(status_code=404, detail="Syllabus not found")
    s.update(title=body.title.strip(), units=body.units, exclude_tags=body.exclude_tags, published=body.published)
    return sy.save(s)


@router.delete("/{sid}", dependencies=[Depends(require_admin)])
def remove(sid: str) -> dict:
    if not sy.delete(sid):
        raise HTTPException(status_code=404, detail="Syllabus not found")
    return {"deleted": sid}


@router.get("/{sid}/coverage")
def my_coverage(sid: str, user: Optional[User] = Depends(get_learner), db: Session = Depends(get_db)) -> List[dict]:
    s = sy.get(sid)
    if not s or not s.get("published"):
        raise HTTPException(status_code=404, detail="Syllabus not found")
    return sy.coverage(s, mastery.events_for(db, user.id if user else None))


@router.post("/{sid}/prepare", dependencies=[Depends(require_admin)])
def prepare_practice(sid: str) -> dict:
    """Write and check practice problems for every in-scope topic, in the background."""
    from ..ai.syllabus_practice import start_prepare

    s = sy.get(sid)
    if not s:
        raise HTTPException(status_code=404, detail="Syllabus not found")
    return {"job": start_prepare(sid)}


@router.get("/prepare/{jid}")
def prepare_status(jid: str) -> dict:
    from ..ai.syllabus_practice import prepare_job

    j = prepare_job(jid)
    if not j:
        raise HTTPException(status_code=404, detail="No such job")
    return j


@router.get("/{sid}/practice")
def practice_counts(sid: str) -> Dict[str, int]:
    """How many checked problems each topic has ready."""
    from ..ai.syllabus_practice import get_syllabus_problems

    s = sy.get(sid)
    if not s:
        raise HTTPException(status_code=404, detail="Syllabus not found")
    bank = get_syllabus_problems()
    return {t["id"]: len(bank.for_topic(sid, t["id"])) for u in sy.in_scope(s) for t in u["topics"]}


@router.get("/{sid}/status")
def my_topic_status(sid: str, user: Optional[User] = Depends(get_learner), db: Session = Depends(get_db)) -> Dict[str, str]:
    """This learner's status on each in-scope topic, from that topic's own evidence."""
    s = sy.get(sid)
    if not s or not s.get("published"):
        raise HTTPException(status_code=404, detail="Syllabus not found")
    return sy.topic_status(s, mastery.events_for(db, user.id if user else None))
