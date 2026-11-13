"""Spaced review: the schedule function and the review/grade routes."""
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from app.main import app
from app.services.spaced import schedule


def test_schedule_grows_with_good_grades_and_resets_on_again():
    i, e, due = schedule(2, 0.0, 2.5, 0)
    assert i == 1.0 and e == 2.5 and due > datetime.utcnow() + timedelta(hours=23)
    i, e, _ = schedule(2, 1.0, 2.5, 1)
    assert i == 3.0
    i, e, _ = schedule(2, 3.0, 2.5, 2)
    assert i == 7.5
    i, e, due = schedule(0, 7.5, 2.5, 3)
    assert i == 0.0 and e == 2.3 and due < datetime.utcnow() + timedelta(minutes=11)
    i, e, _ = schedule(3, 3.0, 2.5, 2)
    assert i == 9.75 and e == 2.65
    i, e, _ = schedule(1, 10.0, 1.3, 5)
    assert i == 12.0 and e == 1.3  # ease never drops below the floor
    assert schedule(3, 300.0, 3.0, 9)[0] == 365.0  # capped


def test_review_queue_and_grading():
    with TestClient(app) as client:
        made = [client.post("/api/cards", json={"claim": f"Claim {i} is true.", "topic": "spaced test"}).json()
                for i in range(2)]
        q = client.post("/api/cards", json={"kind": "question", "claim": "Open?", "topic": "spaced test"}).json()
        queue = client.get("/api/cards/review").json()
        ids = {c["id"] for c in queue["due"]}
        assert all(m["id"] in ids for m in made) and q["id"] not in ids  # questions are never reviewed
        graded = client.post(f"/api/cards/{made[0]['id']}/grade", json={"grade": 2}).json()
        assert graded["reviews"] == 1 and graded["interval_days"] == 1.0 and graded["last_grade"] == 2
        queue = client.get("/api/cards/review").json()
        assert made[0]["id"] not in {c["id"] for c in queue["due"]}
        assert queue["next_due_at"] is not None
        assert client.post(f"/api/cards/{q['id']}/grade", json={"grade": 2}).status_code == 404
        assert client.post(f"/api/cards/{made[1]['id']}/grade", json={"grade": 7}).status_code == 422
        for c in (*made, q):
            client.delete(f"/api/cards/{c['id']}")
