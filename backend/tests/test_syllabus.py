"""Syllabus mode: extraction merges windows into units and topics, maps concepts,
scopes by tag, becomes a learning path, and reports coverage."""
import uuid

from fastapi.testclient import TestClient

from app.ai import syllabus as sy
from app.main import app

WINDOW_ITEMS = [
    [{"unit_number": "1", "unit_title": "Limits and Continuity", "topic_number": "1.2", "topic_title": "Defining Limits and Using Limit Notation",
      "objectives": ["Represent limits analytically using correct notation."], "tags": []}],
    [{"unit_number": "1", "unit_title": "Limits", "topic_number": "1.2", "topic_title": "Defining Limits",
      "objectives": ["Interpret limits expressed in analytic notation."], "tags": []},
     {"unit_number": "2", "unit_title": "Differentiation: Definition and Fundamental Properties", "topic_number": "2.1",
      "topic_title": "Defining Average and Instantaneous Rates of Change at a Point", "objectives": [], "tags": []}],
    [{"unit_number": "6", "unit_title": "Integration and Accumulation of Change", "topic_number": "6.11",
      "topic_title": "Integrating Using Integration by Parts", "objectives": ["Integration by parts."], "tags": ["BC only"]}],
]


class FakeEngine:
    def __init__(self):
        self.n = 0
    def is_available(self): return True
    def chat_json(self, messages, **kw):
        if messages[0]["content"] == sy.MAP_SYSTEM:  # the concept-mapping pass
            return {"map": {"u1t1": "limit", "u2t1": "not_a_real_node"}}
        items = WINDOW_ITEMS[self.n % len(WINDOW_ITEMS)]
        self.n += 1
        return {"items": items}


def test_extract_merges_maps_and_scopes(monkeypatch, tmp_path):
    monkeypatch.setattr(sy, "_store_path", lambda: tmp_path / "syllabi.json")
    text = "\n".join(f"UNIT {k} TOPIC {k}.1 learning objective 1.{k} chapter" + " filler" * 1000 for k in range(3))
    monkeypatch.setattr(sy, "document_text", lambda source: text)
    s = sy.extract("ced.pdf", "AP Calculus AB", engine=FakeEngine())
    units = {u["number"]: u for u in s["units"]}
    assert list(units) == ["1", "2", "6"]
    t12 = units["1"]["topics"][0]
    # the longer title and both objectives survive the merge across windows
    assert t12["title"] == "Defining Limits and Using Limit Notation" and len(t12["objectives"]) == 2
    assert units["1"]["title"] == "Limits and Continuity"
    assert t12["concept"] == "limit" and s["tags"] == ["bc only"]
    # the model's choice must be a real concept: an invented id leaves the keyword mapping
    assert units["2"]["topics"][0]["concept"] != "not_a_real_node"
    s["exclude_tags"] = ["bc only"]
    assert [u["number"] for u in sy.in_scope(s)] == ["1", "2"]
    s["published"] = True
    track = sy.as_track(s)
    assert track["id"] == f"syllabus:{s['id']}" and len(track["stages"]) == 2
    first = track["stages"][0]["items"][0]
    assert "Represent limits analytically" in first["ask"] and first["practice"] == "syllabus" and first["pick"].startswith("syllabus-topic:")
    # coverage counts each topic by its own evidence: nothing yet, then a lesson quiz on that topic
    assert sy.coverage(s, [])[0] == {"unit": "Limits and Continuity", "number": "1", "topics": 1, "solid": 0, "studied": 0}


def test_api_publish_path_and_class(monkeypatch, tmp_path):
    monkeypatch.setattr(sy, "_store_path", lambda: tmp_path / "syllabi.json")
    s = {"id": "abc123", "title": "Test Syllabus", "source": "x.pdf", "tags": [], "exclude_tags": [], "published": True, "created": 0,
         "units": [{"id": "u1", "number": "1", "title": "Limits", "topics": [{"id": "u1t1", "number": "1.1", "title": "Limits", "objectives": [],
                                                                               "tags": [], "concept": "limit", "include": True}]}]}
    sy.save(s)
    with TestClient(app) as c:
        assert any(x["id"] == "abc123" for x in c.get("/api/syllabi").json())
        paths = c.get("/api/paths").json()["tracks"]
        assert any(t["id"] == "syllabus:abc123" and t["stages"][0]["items"][0]["concept_name"] for t in paths)
        assert c.put("/api/syllabi/abc123", json={"title": "x", "units": [], "published": True}).status_code in (401, 403)
        r = c.post("/api/auth/register", json={"email": f"t_{uuid.uuid4().hex[:6]}@example.com", "password": "correct horse 9"})
        h = {"Authorization": f"Bearer {r.json()['access_token']}"}
        cls = c.post("/api/classes", json={"name": "AB"}, headers=h).json()
        assert c.put(f"/api/classes/{cls['id']}/syllabus", json={"syllabus_id": "abc123"}, headers=h).json() == {"syllabus_id": "abc123"}
        assert c.put(f"/api/classes/{cls['id']}/syllabus", json={"syllabus_id": "nope"}, headers=h).status_code == 404
        prog = c.get(f"/api/classes/{cls['id']}/progress", headers=h).json()
        assert prog["class"]["syllabus_title"] == "Test Syllabus"


def test_merge_orders_numbers_and_titles_together():
    units = sy.merge([
        {"unit_number": "1", "unit_title": "A", "topic_number": "1.10", "topic_title": "Ten"},
        {"unit_number": "1", "unit_title": "A", "topic_number": "", "topic_title": "Review"},
        {"unit_number": "1", "unit_title": "A", "topic_number": "1.2", "topic_title": "Two"},
        {"unit_number": "", "unit_title": "Appendix", "topic_number": "", "topic_title": "Tables"},
        {"unit_number": "2", "unit_title": "B", "topic_number": "2.1", "topic_title": "One"},
    ])
    assert [u["title"] for u in units] == ["A", "B", "Appendix"]
    assert [t["title"] for t in units[0]["topics"]] == ["Two", "Ten", "Review"]


def test_extract_reuses_what_it_already_read(monkeypatch, tmp_path):
    monkeypatch.setattr(sy, "_store_path", lambda: tmp_path / "syllabi.json")
    monkeypatch.setattr(sy, "document_text", lambda source: "UNIT 1 TOPIC 1.1 learning objective chapter " * 50)
    first = FakeEngine()
    sy.extract("doc.pdf", "X", engine=first)
    again = FakeEngine()
    sy.extract("doc.pdf", "X", engine=again)
    assert first.n >= 1 and again.n == 0  # the second run read nothing new


def test_objectives_are_the_topics_own():
    generic = "Apply appropriate mathematical rules or procedures, with and without technology."
    raw = [{"unit_number": "1", "unit_title": "U", "topic_number": f"1.{k}", "topic_title": f"Topic {k}",
            "objectives": [f"Topic {k}", generic, f"LIM-1.{chr(65 + k)} Do the specific thing number {k}."]} for k in range(1, 6)]
    topics = sy.merge(raw)[0]["topics"]
    assert all(t["objectives"] == [f"Do the specific thing number {k}."] for k, t in enumerate(topics, 1))


class Ev:
    def __init__(self, ref, score=1.0, key="limit", kind="quiz"):
        from datetime import datetime

        self.source_ref, self.score, self.concept_key, self.concept_id = ref, score, key, key
        self.concept_name, self.kind, self.created_at = "Limit", kind, datetime.utcnow()


def test_coverage_counts_each_topic_by_its_own_evidence(monkeypatch, tmp_path):
    """Ten topics sharing the concept "limit" don't all turn solid when one does."""
    monkeypatch.setattr(sy, "_store_path", lambda: tmp_path / "syllabi.json")
    topics = [{"unit_number": "1", "unit_title": "Limits", "topic_number": f"1.{k}", "topic_title": f"Limit idea {k}"} for k in range(1, 5)]
    units = sy.merge(topics)
    for t in units[0]["topics"]:
        t["concept"] = "limit"
    s = {"id": "abc", "title": "Calc", "source": "x", "units": units, "tags": [], "exclude_tags": [], "published": True}
    sy.save(s)
    # a lesson asked from topic 1.2 is recognised from its prompt, and tagged with that topic
    prompt = sy.lesson_prompt(s, units[0], units[0]["topics"][1])
    assert sy.topic_for_text(prompt) == f"abc/{units[0]['topics'][1]['id']}"
    assert sy.topic_for_text("Teach me limits") is None
    ref = f"syllabus:abc/{units[0]['topics'][1]['id']}|lesson-quiz"
    events = [Ev(ref), Ev(ref), Ev(ref), Ev("lesson-quiz")]  # the untagged one is generic "limit" evidence
    cov = sy.coverage(s, events)[0]
    assert cov["solid"] == 1 and cov["topics"] == 4 and cov["studied"] == 1
    st = sy.topic_status(s, events)
    assert sorted(st.values()) == ["none", "none", "none", "solid"]


def test_recording_tags_a_syllabus_lesson(monkeypatch, tmp_path):
    from app.services import mastery

    monkeypatch.setattr(sy, "_store_path", lambda: tmp_path / "syllabi.json")
    units = sy.merge([{"unit_number": "1", "unit_title": "Limits", "topic_number": "1.1", "topic_title": "Defining limits"}])
    s = {"id": "abc", "title": "Calc", "source": "x", "units": units, "tags": [], "exclude_tags": [], "published": True}
    sy.save(s)

    class DB:
        def __init__(self): self.added = []
        def add(self, ev): self.added.append(ev)
        def commit(self): pass

    db = DB()
    mastery.record(db, None, sy.lesson_prompt(s, units[0], units[0]["topics"][0]), "quiz", 1.0, source_ref="lesson-quiz")
    assert db.added[0].source_ref == f"syllabus:abc/{units[0]['topics'][0]['id']}|lesson-quiz"
