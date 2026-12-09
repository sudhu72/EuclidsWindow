"""Learning paths and early-years answers."""
from fastapi.testclient import TestClient

from app.ai.concept_graph import get_concept_graph
from app.ai.practice import SOURCES
from app.main import app


def test_every_path_item_points_at_a_real_concept_and_source():
    with TestClient(app) as c:
        data = c.get("/api/paths").json()
    assert [t["id"] for t in data["tracks"]] == ["early", "undergrad", "graduate"]
    graph = get_concept_graph()
    early_ids = {"count", "compare", "tenframe", "place", "skip", "clock", "coins", "shapes", "ruler", "fraction", "equivalent",
                 "array", "factors", "area", "round", "decimal", "volume"}
    for t in data["tracks"]:
        for st in t["stages"]:
            for it in st["items"]:
                assert graph.node(it["concept"]), it["concept"]
                assert it["concept_name"]
                assert it.get("practice") in SOURCES or it.get("early") in early_ids or t["id"] == "graduate", it
                if "pick" in it:
                    from app.ai.practice import CLASSICS
                    assert it["pick"].split("/", 1)[1] in CLASSICS, it["pick"]
                if "early" in it:
                    assert it["early"] in early_ids


def test_early_answer_goes_on_the_map():
    with TestClient(app) as c:
        c.cookies.set("ew_guest", "early-test-guest-0001")
        assert c.post("/api/early/answer", json={"skill": "Telling Time", "correct": True}).json() == {"ok": True}
        today = c.get("/api/learning/today").json()
    assert any(x["name"] == "Telling Time" for x in today["concepts"])


def test_library_writer_rejects_proof_questions(monkeypatch):
    from app.ai import library_problems as lp

    class Engine:
        def is_available(self): return True
        def chat_json(self, messages, **kw):
            return {"problem": "Show that f is measurable.", "answer": "1", "solution": "..."}
    w = lp.LibraryProblems(engine=Engine())
    monkeypatch.setattr(w, "_passage", lambda subject: {"text": "x" * 300, "topic": "t", "source": "measure.pdf", "page": 3})
    assert w.write("measure") is None
