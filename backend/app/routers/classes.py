"""Classes: a teacher sets work and sees progress; students join with a code.

A teacher is any logged-in account (it owns the classes it creates). A
student is whoever joins: a logged-in user or a browser's guest profile, under
the display name they give. Progress is read from what the app already
records (learning events per concept, graded practice grids), so nothing
extra is logged for a class. The teacher can also set a student's access
profile once (voice, switches, dwell, read-aloud) and the student's browser
applies it.
"""
import json
import secrets
from datetime import datetime
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import Assignment, ClassMember, Classroom, LearningEvent, PracticeAttempt, User, get_db
from ..deps import get_learner, require_user
from ..services import mastery

router = APIRouter(prefix="/api/classes", tags=["classes"])

# No 0/O or 1/I/L: codes are read aloud and copied off a whiteboard.
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


class ClassIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)


class JoinIn(BaseModel):
    code: str = Field(..., min_length=4, max_length=12)
    display_name: str = Field(..., min_length=1, max_length=80)


class AssignmentIn(BaseModel):
    kind: str = Field(..., pattern="^(lesson|practice)$")
    topic: str = Field(..., min_length=1, max_length=300)
    note: str = Field("", max_length=300)


class SyllabusPick(BaseModel):
    syllabus_id: Optional[str] = None


class AccessIn(BaseModel):
    voice: bool = False
    listen: bool = False
    scan: str = Field("off", pattern="^(off|auto|step)$")
    dwell: bool = False


def _code(db: Session) -> str:
    while True:
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
        if not db.query(Classroom.id).filter(Classroom.code == code).first():
            return code


def _assignment(a: Assignment) -> Dict:
    return {"id": a.id, "kind": a.kind, "topic": a.topic, "note": a.note or "", "created_at": a.created_at}


def _owned(db: Session, class_id: str, user: User) -> Classroom:
    c = db.get(Classroom, class_id)
    if not c or c.teacher_id != user.id:
        raise HTTPException(status_code=404, detail="Class not found")
    return c


def _status(events: List[LearningEvent], a: Assignment, key: str) -> Dict:
    """How far a student is with one assignment, from their events on its concept."""
    mine = [e for e in events if e.concept_key == key and e.created_at >= a.created_at]
    scored = [e.score for e in mine if e.score is not None]
    if a.kind == "practice":
        done = any(e.kind == "practice" for e in mine)
    else:
        done = any(e.kind in ("lesson", "quiz") for e in mine)
    return {
        "assignment_id": a.id,
        "done": done,
        "score": round(sum(scored) / len(scored), 2) if scored else None,
    }


@router.post("")
def create_class(body: ClassIn, user: User = Depends(require_user), db: Session = Depends(get_db)) -> Dict:
    c = Classroom(teacher_id=user.id, name=body.name.strip(), code=_code(db))
    db.add(c)
    db.commit()
    return {"id": c.id, "name": c.name, "code": c.code, "students": 0, "assignments": []}


@router.get("/teaching")
def teaching(user: User = Depends(require_user), db: Session = Depends(get_db)) -> List[Dict]:
    out = []
    for c in db.query(Classroom).filter(Classroom.teacher_id == user.id).order_by(Classroom.created_at):
        n = db.query(ClassMember).filter(ClassMember.class_id == c.id).count()
        work = db.query(Assignment).filter(Assignment.class_id == c.id).order_by(Assignment.created_at.desc())
        out.append({"id": c.id, "name": c.name, "code": c.code, "students": n, "syllabus_id": c.syllabus_id,
                    "assignments": [_assignment(a) for a in work]})
    return out


@router.post("/join")
def join(body: JoinIn, user: Optional[User] = Depends(get_learner), db: Session = Depends(get_db)) -> Dict:
    if user is None:
        raise HTTPException(status_code=400, detail="Turn on cookies (or log in) to join a class.")
    c = db.query(Classroom).filter(Classroom.code == body.code.strip().upper()).first()
    if not c:
        raise HTTPException(status_code=404, detail="No class has that code. Check it with your teacher.")
    m = db.query(ClassMember).filter(ClassMember.class_id == c.id, ClassMember.user_id == user.id).first()
    if m:
        m.display_name = body.display_name.strip()
    else:
        db.add(ClassMember(class_id=c.id, user_id=user.id, display_name=body.display_name.strip()))
    db.commit()
    return {"id": c.id, "name": c.name}


@router.get("/joined")
def joined(user: Optional[User] = Depends(get_learner), db: Session = Depends(get_db)) -> Dict:
    """The learner's classes and their work, with how far they are, plus the
    newest access profile a teacher set for them."""
    if user is None:
        return {"classes": [], "access": None}
    events = mastery.events_for(db, user.id)
    classes, access, access_at = [], None, None
    for m in db.query(ClassMember).filter(ClassMember.user_id == user.id):
        c = db.get(Classroom, m.class_id)
        if not c:
            continue
        work = []
        for a in db.query(Assignment).filter(Assignment.class_id == c.id).order_by(Assignment.created_at.desc()):
            key = mastery.resolve(a.topic)["key"]
            work.append({**_assignment(a), **_status(events, a, key)})
        classes.append({"id": c.id, "name": c.name, "display_name": m.display_name, "assignments": work,
                        "syllabus_id": c.syllabus_id})
        if m.access and (access_at is None or (m.access_set_at and m.access_set_at > access_at)):
            access, access_at = json.loads(m.access), m.access_set_at
    return {"classes": classes, "access": access, "access_set_at": access_at}


@router.post("/{class_id}/assignments")
def assign(class_id: str, body: AssignmentIn, user: User = Depends(require_user), db: Session = Depends(get_db)) -> Dict:
    _owned(db, class_id, user)
    a = Assignment(class_id=class_id, kind=body.kind, topic=body.topic.strip(), note=body.note.strip())
    db.add(a)
    db.commit()
    return _assignment(a)


@router.delete("/{class_id}/assignments/{assignment_id}")
def unassign(class_id: str, assignment_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)) -> Dict:
    _owned(db, class_id, user)
    a = db.get(Assignment, assignment_id)
    if not a or a.class_id != class_id:
        raise HTTPException(status_code=404, detail="Assignment not found")
    db.delete(a)
    db.commit()
    return {"deleted": assignment_id}


@router.get("/{class_id}/progress")
def progress(class_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)) -> Dict:
    """Per student: each assignment's status, the Pólya habits (mean 0-3 per
    area over their graded grids), and when they were last active."""
    c = _owned(db, class_id, user)
    from ..ai import syllabus as sy

    syl = sy.get(c.syllabus_id) if c.syllabus_id else None
    work = db.query(Assignment).filter(Assignment.class_id == c.id).order_by(Assignment.created_at.desc()).all()
    keys = {a.id: mastery.resolve(a.topic)["key"] for a in work}
    students = []
    for m in db.query(ClassMember).filter(ClassMember.class_id == c.id).order_by(ClassMember.display_name):
        events = mastery.events_for(db, m.user_id)
        grids = db.query(PracticeAttempt).filter(PracticeAttempt.user_id == m.user_id, PracticeAttempt.mode == "tutor").all()
        habits = None
        if grids:
            habits = {
                area: round(sum(getattr(g, f"{area}_score") for g in grids) / len(grids), 1)
                for area in ("want", "have", "plan", "execute")
            }
        times = [e.created_at for e in events] + [g.created_at for g in grids]
        cover = None
        if syl:
            status = {(x["concept_id"] or x["key"]): x["status"] for x in mastery.mastery(events)}
            cover = sy.coverage(syl, status)
        students.append({
            "member_id": m.id,
            "name": m.display_name,
            "assignments": [_status(events, a, keys[a.id]) for a in work],
            "habits": habits,
            "grids": len(grids),
            "last_active": max(times) if times else None,
            "access": json.loads(m.access) if m.access else None,
            "coverage": cover,
        })
    return {"class": {"id": c.id, "name": c.name, "code": c.code, "syllabus_id": c.syllabus_id,
                      "syllabus_title": syl["title"] if syl else None},
            "assignments": [_assignment(a) for a in work], "students": students}


@router.put("/{class_id}/members/{member_id}/access")
def set_access(class_id: str, member_id: str, body: AccessIn, user: User = Depends(require_user),
               db: Session = Depends(get_db)) -> Dict:
    _owned(db, class_id, user)
    m = db.get(ClassMember, member_id)
    if not m or m.class_id != class_id:
        raise HTTPException(status_code=404, detail="Student not found")
    m.access = json.dumps(body.model_dump())
    m.access_set_at = datetime.utcnow()
    db.commit()
    return {"member_id": m.id, "access": body.model_dump()}


@router.put("/{class_id}/syllabus")
def set_syllabus(class_id: str, body: SyllabusPick, user: User = Depends(require_user), db: Session = Depends(get_db)) -> Dict:
    """The syllabus this class follows (or none)."""
    from ..ai import syllabus as sy

    c = _owned(db, class_id, user)
    if body.syllabus_id and not (sy.get(body.syllabus_id) or {}).get("published"):
        raise HTTPException(status_code=404, detail="No published syllabus with that id")
    c.syllabus_id = body.syllabus_id
    db.commit()
    return {"syllabus_id": c.syllabus_id}
