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
