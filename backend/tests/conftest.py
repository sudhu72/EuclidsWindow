"""The suite runs against its own throwaway SQLite file, never the app's.

It used to share the app's database, which is how a thousand test accounts
ended up beside real learners. DATABASE_URL is set here, before anything
imports the app, so the engine is created on a temporary file that is
deleted when the run ends. Learning events and practice attempts written
during a test are still removed when it ends, so tests stay independent."""
import atexit
import os
import shutil
import tempfile
from datetime import datetime

_TMP = tempfile.mkdtemp(prefix="ew-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP}/test.db"
atexit.register(shutil.rmtree, _TMP, ignore_errors=True)

import pytest  # noqa: E402


def pytest_configure(config):
    from app.db import init_db
    from app.db.base import engine

    assert _TMP in str(engine.url), "tests must never open the app's own database"
    init_db()


@pytest.fixture(autouse=True)
def _forget_learning_history():
    since = datetime.utcnow()
    yield
    from app.db import LearningEvent, PracticeAttempt
    from app.db.base import SessionLocal

    db = SessionLocal()
    try:
        for model in (LearningEvent, PracticeAttempt):
            db.query(model).filter(model.created_at >= since).delete(synchronize_session=False)
        db.commit()
    except Exception:  # noqa: BLE001 - tables may not exist in a fresh DB yet
        db.rollback()
    finally:
        db.close()


@pytest.fixture
def as_admin():
    """Act as the administrator, for tests of admin-only endpoints' behaviour
    (the gate itself is tested in test_admin.py)."""
    from types import SimpleNamespace

    from app.deps import require_admin
    from app.main import app

    app.dependency_overrides[require_admin] = lambda: SimpleNamespace(id="admin", is_admin=True)
    yield
    app.dependency_overrides.pop(require_admin, None)


@pytest.fixture(autouse=True)
def _no_rate_limit_between_tests(monkeypatch):
    """The suite is one client making many /api/ai/ calls over a few seconds;
    the per-minute limit is for real clients (tested in test_rate_limit.py)."""
    from app.middleware import RateLimitMiddleware

    monkeypatch.setattr(RateLimitMiddleware, "LIMITS", {p: 10_000 for p in RateLimitMiddleware.LIMITS})
