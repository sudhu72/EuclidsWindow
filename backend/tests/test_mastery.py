"""Concept mastery from learning events, the Today steps, and the hooks
that record evidence (probe assess, card recall, practice grid)."""
from datetime import datetime, timedelta
from types import SimpleNamespace

from fastapi.testclient import TestClient

import app.routers.practice as practice_router
from app.ai.practice import PracticeTutor
from app.db import LearningEvent
from app.db.base import SessionLocal
from app.main import app
from app.services import mastery

NOW = datetime(2026, 12, 5, 12)


def ev(key, score, days=0, kind="practice", name=None):
    return SimpleNamespace(concept_key=key, concept_id=None, concept_name=name or key, kind=kind,
                           score=score, created_at=NOW - timedelta(days=days))


def test_mastery_weights_recent_evidence():
    out = {c["key"]: c for c in mastery.mastery([ev("fractions", 0.0, days=60), ev("fractions", 1.0)], NOW)}
    assert out["fractions"]["mastery"] > 0.9 and out["fractions"]["status"] == "solid"


def test_status_bands_and_order():
    out = mastery.mastery([ev("a", 0.2), ev("b", 0.6), ev("c", 1.0, days=30), ev("d", None, kind="lesson")], NOW)
    assert [(c["key"], c["status"]) for c in out] == [("a", "weak"), ("b", "shaky"), ("c", "stale"), ("d", "studied")]


def test_subject_mapping():
    assert mastery.subject_for("Conditional probability") == "counting_and_probability"
    assert mastery.subject_for("Pythagorean theorem") == "geometry"
    assert mastery.subject_for("Why is the sky blue") is None


def test_today_orders_review_weak_practice():
    concepts = mastery.mastery([ev("Binomial coefficients", 0.2), ev("Euler's identity", None, kind="lesson")], NOW)
    steps = mastery.today(concepts, due_cards=2, practice={"today": 1, "daily_goal": 3, "focus": "plan"})
    kinds = [s["kind"] for s in steps]
    assert kinds[:3] == ["review", "relearn", "practice"] and "check" in kinds
    practice = steps[2]
    assert practice["source"] == "focus" and "Plan" in practice["detail"]
    assert mastery.today([], 0, {"today": 3, "daily_goal": 3, "total": 3})[0]["kind"] == "start"
    fresh = mastery.today([], 0, {"today": 0, "daily_goal": 3, "total": 0})
    assert [s["kind"] for s in fresh] == ["start"]  # no practice quota before anything is known


def _cleanup(since, practice_ref):
    """Only rows this test wrote: the suite shares the app database."""
    db = SessionLocal()
    try:
        q = db.query(LearningEvent).filter(LearningEvent.created_at >= since)
        q.filter((LearningEvent.concept_name == "zz test concept") | (LearningEvent.source_ref == practice_ref)) \
            .delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()


def test_hooks_record_evidence(monkeypatch):
    monkeypatch.setattr(practice_router, "tutor", PracticeTutor(SimpleNamespace(is_available=lambda: False)))
    since, p = datetime.utcnow(), {"id": ""}
    with TestClient(app) as client:
        try:
            r = client.post("/api/learning/event", json={"concept": "zz test concept", "kind": "quiz", "score": 0.0,
                                                         "source_ref": "test:quiz"})
            assert r.status_code == 204
            probe = {"id": "p1", "kind": "prerequisite", "tests": "t", "question": "q", "options": ["a", "b"], "answer_index": 0}
            r = client.post("/api/ai/probe/assess", json={"topic": "zz test concept", "level": "teen",
                                                          "probes": [probe], "answers": {"p1": 1}})
            assert r.status_code == 200
            m = {c["name"]: c for c in client.get("/api/learning/mastery").json()}
            assert m["zz test concept"]["status"] == "weak" and m["zz test concept"]["checks"] == 2

            p = client.get("/api/practice/next", params={"source": "classic"}).json()
            client.post("/api/practice/review", json={"problem_id": p["id"], "area": "all",
                                                      "boxes": {"want": "w", "have": "h", "plan": "p", "work": "x", "answer": "1"}})
            db = SessionLocal()
            try:  # the subject may resolve to a concept-graph node with another name
                assert db.query(LearningEvent).filter(LearningEvent.source_ref == f"practice:{p['id']}").count() >= 1
            finally:
                db.close()
            today = client.get("/api/learning/today").json()
            assert today["steps"] and any(s.get("topic") == "zz test concept" for s in today["steps"])
            assert client.get("/api/practice/next", params={"source": "focus"}).status_code == 200
        finally:
            _cleanup(since, f"practice:{p['id']}")
            if p["id"]:
                from tests.test_practice import _delete_latest_attempt
                _delete_latest_attempt(p["id"])


def test_recall_check_strips_option_letters_and_defers_on_words():
    with TestClient(app) as client:
        post = lambda a, ref: client.post("/api/learning/check", json={"answer": a, "reference": ref}).json()["correct"]
        assert post("12", "B) 12") is True
        assert post("about 13", "B) 12") is False
        assert post("it reflects across zero", "C) Multiplying by -1 flips direction") is None
        assert post("Multiplying by -1 flips direction", "C) Multiplying by -1 flips direction") is True


def test_stream_for_lesson_topics():
    assert mastery.stream_for("Why is the probability of two heads 1/4?") == "counting_and_probability"
    assert mastery.stream_for("What is the Pythagorean theorem, really?") == "geometry"
    assert mastery.stream_for("zz nothing recognisable") == "mixed"
    with TestClient(app) as client:
        r = client.get("/api/practice/stream-for", params={"topic": "Why is the area of a circle pi r squared?"}).json()
        assert r["source"] == "geometry" and "Geometry" in r["label"]


def test_studied_concept_with_problems_points_to_practice():
    concepts = mastery.mastery([ev("Conditional probability", None, kind="lesson")], NOW)
    check = [s for s in mastery.today(concepts, 0, {"today": 3, "daily_goal": 3, "total": 3}) if s["kind"] == "check"][0]
    assert check["tab"] == "practice" and check["source"] == "counting_and_probability"


def test_earlier_conversations_mean_not_a_new_learner():
    practice = {"today": 0, "daily_goal": 3, "total": 0}
    assert mastery.is_new_learner([], 0, practice) is True
    assert mastery.is_new_learner([], 0, practice, has_history=True) is False
    assert [s["kind"] for s in mastery.today([], 0, practice, has_history=True)] == ["practice"]


def test_notebook_cards_appear_on_the_map_until_checked():
    concepts = mastery.mastery([ev("fractions", 0.0, name="Fractions")], NOW)
    cards = [SimpleNamespace(concept_id=None, concept_name="Derivatives", topic="", created_at=NOW),
             SimpleNamespace(concept_id=None, concept_name="Fractions", topic="", created_at=NOW)]  # already on the map
    shown = mastery.with_notebook(concepts, cards, NOW)
    assert [(c["name"], c["status"]) for c in shown] == [("Fractions", "weak"), ("Derivatives", "noted")]
