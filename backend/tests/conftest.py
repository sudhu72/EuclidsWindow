"""The suite runs against the app's own SQLite file, so tests that hit the
API must not leave learner history behind. Learning events and practice
attempts written during a test are removed when it ends."""
from datetime import datetime

import pytest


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

    monkeypatch.setattr(RateLimitMiddleware, "MAX_REQUESTS", 10_000)
