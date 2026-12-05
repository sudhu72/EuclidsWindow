"""Guest profiles: each browser that isn't logged in gets its own learner.

The page sets an ``ew_guest`` cookie (32 hex characters); the first data
request carrying it creates a guest User row with that id. Before guests
existed, everyone not logged in shared rows with ``user_id`` NULL. The very
first guest ever created adopts those rows, so the person who has been using
the app keeps their history. Requests with no guest id at all (curl, tools)
still use the shared NULL pool.
"""
import re
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import Card, Conversation, LearningEvent, PracticeAttempt, User
from ..logging_config import logger

GUEST_COOKIE = "ew_guest"
GUEST_HEADER = "x-euclid-guest"
_GUEST_ID = re.compile(r"^[0-9a-f]{32}$")  # account ids are dashed UUIDs, so the two never collide
LEGACY_TABLES = (Conversation, Card, PracticeAttempt, LearningEvent)


def valid_guest_id(gid: Optional[str]) -> bool:
    return bool(gid and _GUEST_ID.match(gid))


def get_or_create(db: Session, gid: str) -> Optional[User]:
    if not valid_guest_id(gid):
        return None
    guest = db.get(User, gid)
    if guest is not None:
        return guest if guest.is_guest else None
    first = db.query(User.id).filter(User.is_guest.is_(True)).first() is None
    try:
        db.add(User(id=gid, email=f"{gid}@guest.local", hashed_password="!", is_guest=True))
        db.flush()
        if first:
            adopted = {t.__tablename__: db.query(t).filter(t.user_id.is_(None))
                       .update({t.user_id: gid}, synchronize_session=False) for t in LEGACY_TABLES}
            logger.info(f"First guest profile adopted the earlier anonymous data: {adopted}")
        db.commit()
    except IntegrityError:  # the page's parallel first requests raced to create it
        db.rollback()
    return db.get(User, gid)


def merge_into(db: Session, gid: Optional[str], user_id: str) -> dict:
    """Move a guest's rows to the account they just logged in to or created
    from the same browser, so signing up never loses the work done before."""
    if not valid_guest_id(gid) or gid == user_id:
        return {}
    guest = db.get(User, gid)
    if guest is None or not guest.is_guest:
        return {}
    moved = {t.__tablename__: db.query(t).filter(t.user_id == gid)
             .update({t.user_id: user_id}, synchronize_session=False) for t in LEGACY_TABLES}
    db.commit()
    if any(moved.values()):
        logger.info(f"Moved guest data into account {user_id}: {moved}")
    return moved


def prune_empty(db: Session, older_than_days: int = 30) -> int:
    """Delete guest profiles that never saved anything (a visit that only
    looked around, or a test browser). Any guest with data is kept."""
    cutoff = datetime.utcnow() - timedelta(days=older_than_days)
    owned = set()
    for t in LEGACY_TABLES:
        owned.update(uid for (uid,) in db.query(t.user_id).filter(t.user_id.isnot(None)).distinct())
    # The oldest guest always stays: "no guests yet" is what lets the first
    # browser adopt the pre-guest data, and that must happen only once.
    oldest = db.query(User.id).filter(User.is_guest.is_(True)).order_by(User.created_at).first()
    keep = owned | ({oldest[0]} if oldest else set())
    stale = [u for u in db.query(User).filter(User.is_guest.is_(True), User.created_at < cutoff) if u.id not in keep]
    for u in stale:
        db.delete(u)
    db.commit()
    if stale:
        logger.info(f"Removed {len(stale)} empty guest profiles")
    return len(stale)
