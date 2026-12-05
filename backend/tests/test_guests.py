"""Guest profiles: one learner per browser without logging in, and the first
guest adopts the data written before guests existed."""
import uuid

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db import Base, Card, Conversation, User
from app.main import app
from app.services import guests


def _db():
    engine = create_engine("sqlite://")  # private in-memory DB: claiming must not touch the shared one
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def test_first_guest_adopts_legacy_rows_and_later_guests_do_not():
    db = _db()
    db.add_all([Conversation(title="old"), Card(claim="old card", source="manual")])
    db.commit()
    a, b = uuid.uuid4().hex, uuid.uuid4().hex
    ga = guests.get_or_create(db, a)
    assert ga.is_guest and db.query(Conversation).one().user_id == a and db.query(Card).one().user_id == a
    db.add(Conversation(title="headless, after guests exist"))
    db.commit()
    guests.get_or_create(db, b)
    assert db.query(Conversation).filter(Conversation.user_id.is_(None)).count() == 1  # b adopted nothing
    assert guests.get_or_create(db, a).id == a  # same browser, same profile


def test_guest_ids_cannot_reach_accounts():
    db = _db()
    account = User(email="real@example.com", hashed_password="x")
    db.add(account)
    db.commit()
    assert guests.get_or_create(db, account.id) is None  # dashed uuid: not a guest id
    assert guests.get_or_create(db, "not-hex") is None


def test_page_load_sets_cookie_and_browsers_are_separate():
    with TestClient(app) as one, TestClient(app) as two:
        assert guests.GUEST_COOKIE in one.get("/").cookies
        assert guests.GUEST_COOKIE not in one.get("/api/learning/today").cookies  # API calls never mint ids
        two.get("/")
        r = one.post("/api/cards", json={"claim": "zz guest card from browser one"})
        assert r.status_code == 200
        mine = [c["claim"] for c in one.get("/api/cards").json()]
        theirs = [c["claim"] for c in two.get("/api/cards").json()]
        assert "zz guest card from browser one" in mine and "zz guest card from browser one" not in theirs
        one.delete(f"/api/cards/{r.json()['id']}")


def test_guest_work_moves_into_the_account_on_register():
    email = f"zz-{uuid.uuid4().hex[:8]}@example.com"
    with TestClient(app) as browser:
        browser.get("/")
        card = browser.post("/api/cards", json={"claim": "zz made as a guest"}).json()
        r = browser.post("/api/auth/register", json={"email": email, "password": "correct horse 9", "name": "Z"})
        assert r.status_code == 200, r.text
        token = r.json()["access_token"]
        mine = browser.get("/api/cards", headers={"Authorization": f"Bearer {token}"}).json()
        assert any(c["id"] == card["id"] for c in mine)
        assert browser.post("/api/auth/register", json={"email": "x@guest.local", "password": "correct horse 9"}).status_code in (400, 422)
        browser.delete(f"/api/cards/{card['id']}", headers={"Authorization": f"Bearer {token}"})


def test_prune_removes_only_old_empty_guests():
    from datetime import datetime, timedelta

    db = _db()
    old_empty, old_busy, new_empty = (uuid.uuid4().hex for _ in range(3))
    long_ago = datetime.utcnow() - timedelta(days=40)
    for gid, created in ((old_empty, long_ago), (old_busy, long_ago), (new_empty, datetime.utcnow())):
        db.add(User(id=gid, email=f"{gid}@guest.local", hashed_password="!", is_guest=True, created_at=created))
    db.add(Card(claim="kept", source="manual", user_id=old_busy))
    db.commit()
    first = uuid.uuid4().hex  # the oldest guest is never pruned, even when empty
    db.add(User(id=first, email=f"{first}@guest.local", hashed_password="!", is_guest=True,
                created_at=long_ago - timedelta(days=1)))
    db.commit()
    assert guests.prune_empty(db) == 1
    assert db.get(User, old_empty) is None and db.get(User, old_busy) and db.get(User, new_empty) and db.get(User, first)
