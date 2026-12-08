"""Classes: a teacher creates a class and sets work, a guest student joins with
the code, does the work, and the teacher sees it, plus the access profile the
teacher sets reaching the student."""
import uuid

from fastapi.testclient import TestClient

from app.main import app


def _teacher(client):
    email = f"teach_{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/auth/register", json={"email": email, "password": "correct horse 9", "name": "T"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_class_flow():
    with TestClient(app) as teacher, TestClient(app) as student:
        h = _teacher(teacher)
        c = teacher.post("/api/classes", json={"name": "Year 10 maths"}, headers=h).json()
        assert len(c["code"]) == 6 and not set(c["code"]) & set("01OIL")
        a = teacher.post(f"/api/classes/{c['id']}/assignments", json={"kind": "lesson", "topic": "Pythagorean theorem"}, headers=h).json()

        # Only the owner may set work or read progress; anonymous can't create.
        assert teacher.post("/api/classes", json={"name": "x"}).status_code in (401, 422)
        other = _teacher(TestClient(app))
        assert teacher.get(f"/api/classes/{c['id']}/progress", headers=other).status_code == 404

        student.cookies.set("ew_guest", uuid.uuid4().hex)
        assert student.post("/api/classes/join", json={"code": "NOPE99", "display_name": "Ana"}).status_code == 404
        assert student.post("/api/classes/join", json={"code": c["code"].lower(), "display_name": "Ana"}).status_code == 200
        mine = student.get("/api/classes/joined").json()
        assert mine["classes"][0]["assignments"][0]["done"] is False

        # The student studies the topic: a lesson event marks it done.
        from app.db.base import SessionLocal
        from app.services import mastery
        db = SessionLocal()
        sid = db.query(__import__("app.db", fromlist=["ClassMember"]).ClassMember).filter_by(class_id=c["id"]).one().user_id
        mastery.record(db, sid, "Pythagorean theorem", "quiz", 1.0)
        db.close()
        assert student.get("/api/classes/joined").json()["classes"][0]["assignments"][0]["done"] is True

        prog = teacher.get(f"/api/classes/{c['id']}/progress", headers=h).json()
        ana = prog["students"][0]
        assert ana["name"] == "Ana" and ana["assignments"][0] == {"assignment_id": a["id"], "done": True, "score": 1.0}

        # Teacher sets Ana's access profile; her browser receives it.
        r = teacher.put(f"/api/classes/{c['id']}/members/{ana['member_id']}/access",
                        json={"voice": True, "listen": True, "scan": "auto", "dwell": False}, headers=h)
        assert r.status_code == 200
        got = student.get("/api/classes/joined").json()
        assert got["access"]["scan"] == "auto" and got["access_set_at"]

        assert teacher.delete(f"/api/classes/{c['id']}/assignments/{a['id']}", headers=h).status_code == 200
        assert teacher.get("/api/classes/teaching", headers=h).json()[0]["assignments"] == []
