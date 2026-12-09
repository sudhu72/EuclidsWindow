"""Practice tab: answer checking, the Have-box givens check, the tutor's
deterministic bounds, prerequisites, and progress stats."""
from datetime import datetime, timedelta
from types import SimpleNamespace

from fastapi.testclient import TestClient

import app.routers.practice as practice_router
from app.ai.practice import (PracticeTutor, _classic_problem, check_answer, extract_boxed,
                             missing_givens, prerequisites)
from app.main import app


class _Engine:
    def __init__(self, reply=None, up=True):
        self.reply, self.up, self.calls = reply, up, []

    def is_available(self):
        return self.up

    def chat_json(self, messages, **kwargs):
        self.calls.append(messages)
        return self.reply


def test_check_answer_compares_values():
    assert check_answer("$64", "64") is True
    assert check_answer("20/3 liters", "\\frac{20}{3}") is True
    assert check_answer("about 6.67", "\\frac{20}{3}") is True
    assert check_answer("-1.5 ft/s", "-3/2") is True
    assert check_answer("\\sqrt{2}/2", "\\frac{\\sqrt{2}}{2}") is True
    assert check_answer("7", "5") is False
    assert check_answer("", "5") is None
    assert check_answer("(1, 4.5)", "\\left(1, \\frac{9}{2}\\right)") is None  # not a single value → tutor decides


def test_tex_quotes_become_plain():
    from app.ai.practice import _tex_quotes
    assert _tex_quotes("the word ``COPYRIGHT'' be") == 'the word "COPYRIGHT" be'


def test_extract_boxed_matches_braces():
    assert extract_boxed("so $\\boxed{\\frac{\\sqrt{51}}{7}}$.") == "\\frac{\\sqrt{51}}{7}"
    assert extract_boxed("no box") == ""


def test_missing_givens_accepts_percent_as_decimal():
    text = "A chemist has 20 liters of a 10% acid solution. Add 30% acid to reach 15% acid."
    assert missing_givens(text, "20 L at 0.10, x L at 30%") == ["15"]
    assert missing_givens(text, "20 L, 10%, 30%, 15%") == []


def test_review_bounds_model_scores_and_hides_answer():
    problem = _classic_problem("acid-mixture")
    engine = _Engine({"areas": {"WANT": {"score": 3, "feedback": "Great, x is 20/3 so you're done.", "hint": ""}}})
    out = PracticeTutor(engine).review(problem, {"want": "x liters of 30% solution"}, ["want"])
    assert out["areas"]["want"]["score"] == 3
    assert "20/3" not in out["areas"]["want"]["feedback"]  # mid-solve: no answer leak
    assert "REFERENCE SOLUTION" in engine.calls[0][1]["content"]


def test_final_review_caps_wrong_answer_and_flags_missing_givens():
    problem = _classic_problem("acid-mixture")
    reply = {"areas": {a: {"score": 3, "feedback": "ok"} for a in ("want", "have", "plan", "execute")},
             "summary": "s", "model_grid": {"want": "x", "have": ["20 L at 10%"], "plan": "acid balance"}}
    boxes = {"want": "x", "have": "20 L at 10%", "plan": "acid balance", "work": "0.15x = 2", "answer": "13", "check": ""}
    out = PracticeTutor(_Engine(reply)).review(problem, boxes, ["want", "have", "plan", "execute"], final=True)
    assert out["answer_correct"] is False
    assert out["areas"]["execute"]["score"] == 1
    assert out["areas"]["have"]["score"] <= 1 and "30" in out["areas"]["have"]["feedback"]
    assert out["reference_answer"] == "20/3" and out["model_grid"]["have"] == ["20 L at 10%"]


def test_empty_boxes_score_zero_without_model():
    engine = _Engine(up=False)
    out = PracticeTutor(engine).review(_classic_problem("handshakes"), {}, ["want", "plan"])
    assert out["areas"]["want"]["score"] == 0 and out["areas"]["plan"]["score"] == 0
    assert not engine.calls


def test_prerequisites_fall_back_to_subject_list():
    items = prerequisites(_classic_problem("handshakes"), _Engine(up=False))
    assert items and all(i["concept"] for i in items)
    items = prerequisites(_classic_problem("ladder"), _Engine({"prereqs": [{"concept": "Pythagorean theorem", "refresher": "a²+b²=c²"}]}))
    assert items[0]["concept"] == "Pythagorean theorem"


def test_progress_stats_streak_and_focus():
    now = datetime(2026, 12, 5, 12)
    mk = lambda days, w, h, p, e: SimpleNamespace(created_at=now - timedelta(days=days), want_score=w, have_score=h,
                                                  plan_score=p, execute_score=e, answer_correct=e >= 2)
    stats = practice_router.progress_stats([mk(2, 3, 2, 1, 3), mk(1, 3, 3, 1, 2), mk(0, 3, 3, 2, 3)], now)
    assert stats["streak_days"] == 3 and stats["today"] == 1
    assert stats["focus"] == "plan"
    assert len(stats["history"]) == 14


def test_practice_endpoints(monkeypatch):
    monkeypatch.setattr(practice_router, "tutor", PracticeTutor(_Engine(up=False)))
    with TestClient(app) as client:
        r = client.get("/api/practice/next", params={"source": "classic"})
        assert r.status_code == 200
        p = r.json()
        assert "answer" not in p and "solution" not in p
        r = client.post("/api/practice/review", json={"problem_id": p["id"], "area": "all",
                                                      "boxes": {"want": "w", "have": "h", "plan": "p", "work": "x", "answer": "1"}})
        assert r.status_code == 200 and r.json()["solution"]
        _delete_latest_attempt(p["id"])  # the suite shares the app database
        assert client.get("/api/practice/progress").json()["total"] >= 0
        assert client.get("/api/practice/prereqs", params={"problem_id": p["id"]}).status_code == 200
        assert client.get("/api/practice/next", params={"source": "nope"}).status_code == 422


def _delete_latest_attempt(problem_id):
    from app.db import PracticeAttempt
    from app.db.base import SessionLocal

    db = SessionLocal()
    try:
        row = (db.query(PracticeAttempt).filter(PracticeAttempt.problem_id == problem_id)
               .order_by(PracticeAttempt.created_at.desc()).first())
        if row:
            db.delete(row)
            db.commit()
    finally:
        db.close()


def test_missed_problem_comes_back_after_a_day():
    from datetime import datetime, timedelta

    from app.db import PracticeAttempt
    from app.db.base import SessionLocal

    db = SessionLocal()
    try:
        now = datetime.utcnow()
        db.add(PracticeAttempt(problem_id="classic/handshakes", source="classic", want_score=1, have_score=1,
                               plan_score=1, execute_score=0, answer_correct=False, created_at=now - timedelta(days=3)))
        db.add(PracticeAttempt(problem_id="classic/ladder", source="classic", want_score=1, have_score=0,
                               plan_score=0, execute_score=0, answer_correct=False, created_at=now - timedelta(hours=2)))
        db.commit()
        out = practice_router._due_retry(db, None, "mixed", [], chance=1.0)
        assert out and out.id == "classic/handshakes" and "3 days ago" in out.note  # ladder is too recent
        assert practice_router._due_retry(db, None, "algebra", [], chance=1.0) is None  # other stream
        assert practice_router._due_retry(db, None, "mixed", ["classic/handshakes"], chance=1.0) is None
        assert practice_router._due_retry(db, None, "mixed", [], chance=0.0) is None
    finally:
        db.close()


def test_own_problem_is_reviewed_without_an_answer_key(monkeypatch):
    engine = _Engine({"areas": {a: {"score": 2, "feedback": "ok"} for a in ("want", "have", "plan", "execute")},
                      "summary": "s"})
    monkeypatch.setattr(practice_router, "tutor", PracticeTutor(engine))
    with TestClient(app) as client:
        body = {"problem_id": "custom/abc123", "problem_text": "A train goes 120 km in 2 hours. What is its speed?",
                "area": "all", "boxes": {"want": "speed", "have": "120 km, 2 h", "plan": "d/t", "work": "60", "answer": "60"}}
        r = client.post("/api/practice/review", json=body)
        assert r.status_code == 200
        out = r.json()
        assert out["answer_correct"] is None and not out["solution"]  # nothing to check against
        assert "REFERENCE SOLUTION: none" in engine.calls[-1][1]["content"]
        assert client.post("/api/practice/review", json={**body, "problem_text": ""}).status_code == 404


def _fake_math_api(calls, fail=False):
    def fake(path, params, timeout=10):
        calls.append((path, params.get("config"), params.get("length")))
        if fail:
            return None
        n = params["length"]
        rows = [{"row_idx": params["offset"] + i,
                 "row": {"problem": f"Geometry problem {params['offset'] + i}?", "level": "Level 2",
                         "solution": "so $\\\\boxed{7}$"}} for i in range(n)]
        return {"rows": rows, "num_rows_total": 300}
    return fake


def test_feed_serves_a_stream_from_stock(monkeypatch):
    import app.ai.practice as practice
    calls = []
    monkeypatch.setattr(practice, "_http_json", _fake_math_api(calls))
    feed = practice.ProblemFeed()
    first = feed.next("geometry", "teen", "easy")
    assert first["source"] == "geometry" and "note" not in first
    fetched = len(calls)
    assert calls[0][2] == practice.BATCH  # one batched request, not one per problem
    for _ in range(5):
        assert feed.next("geometry", "teen", "easy")["source"] == "geometry"
    assert len(calls) == fetched  # served from stock: no new request


def test_unreachable_stream_says_so_instead_of_switching_subject(monkeypatch):
    import app.ai.practice as practice
    monkeypatch.setattr(practice, "_http_json", _fake_math_api([], fail=True))
    p = practice.ProblemFeed().next("geometry", "teen", "easy")
    assert p["source"] == "classic" and "Geometry" in p["note"]


def test_mixed_draws_from_whatever_is_stocked(monkeypatch):
    import app.ai.practice as practice
    calls = []
    monkeypatch.setattr(practice, "_http_json", _fake_math_api(calls))
    feed = practice.ProblemFeed()
    feed._stock[feed._key("algebra", (1, 2, 3))] = [practice._math_problem("algebra", "test", 1, {
        "problem": "Solve x + 1 = 2.", "level": "Level 1", "solution": "$\\\\boxed{1}$"})]
    monkeypatch.setattr(feed, "_refill_soon", lambda key: None)
    assert feed.next("mixed", "teen")["id"] == "algebra/test/1"


def test_latex_and_unicode_forms_of_an_answer_agree():
    from app.ai.practice import check_answer

    assert check_answer(r"$(-\infty,1)\cup(1,5)\cup(5,\infty)$", "(-∞,1) ∪ (1,5) ∪ (5,∞)") is True
    assert check_answer(r"x \leq 3", "x <= 3") is True
    assert check_answer(r"\left(0, \pi\right)", "(0, π)") is True
    assert check_answer(r"(-\infty,1)\cup(1,5)", "(-∞,1) ∪ (1,6)") is not True
