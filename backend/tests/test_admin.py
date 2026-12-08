"""Server-wide changes need the administrator: the first account registered
while none exists (or ADMIN_EMAIL), never a guest or a later account."""
import uuid

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.main as main_module
from app.db import Base, User
from app.main import app


def test_admin_endpoints_refuse_guests_and_anonymous_callers():
    with TestClient(app) as client:
        client.get("/")  # a guest browser
        for method, path in (("put", "/api/settings"), ("delete", "/api/library/docs/x.md"),
                             ("post", "/api/learn/start"), ("post", "/api/tuning/start"),
                             ("post", "/api/settings/models/pull")):
            r = getattr(client, method)(path, json={}) if method != "delete" else client.delete(path)
            assert r.status_code == 403, (path, r.status_code)
        assert client.get("/api/settings").status_code == 200  # reading stays open


def test_first_registered_account_becomes_admin_and_later_ones_do_not(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    monkeypatch.setattr(main_module.settings, "admin_email", None)
    first, second = (User(email=f"{uuid.uuid4().hex[:6]}@example.com", hashed_password="x") for _ in range(2))
    db.add_all([first, second])
    db.commit()
    main_module._maybe_make_admin(db, first, registering=True)
    main_module._maybe_make_admin(db, second, registering=True)
    assert first.is_admin and not second.is_admin
    main_module._maybe_make_admin(db, second, registering=False)  # logging in never promotes
    assert not second.is_admin


def test_admin_email_names_the_administrator(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    monkeypatch.setattr(main_module.settings, "admin_email", "Owner@Example.com")
    other, owner = User(email="a@example.com", hashed_password="x"), User(email="owner@example.com", hashed_password="x")
    db.add_all([other, owner])
    db.commit()
    main_module._maybe_make_admin(db, other, registering=True)
    main_module._maybe_make_admin(db, owner, registering=False)
    assert owner.is_admin and not other.is_admin


def test_setup_reports_whether_an_admin_exists():
    from fastapi.testclient import TestClient

    from app.db import User
    from app.db.base import SessionLocal
    from app.main import app

    db = SessionLocal()
    has = db.query(User.id).filter(User.is_admin.is_(True)).first() is not None
    db.close()
    with TestClient(app) as client:
        assert client.get("/api/setup").json()["needs_admin"] is (not has)
