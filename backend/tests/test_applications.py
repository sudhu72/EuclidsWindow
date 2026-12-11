"""Where each idea is used: the loader, the API, the checked data, and the topic texts merge."""
import json

import pytest
from fastapi.testclient import TestClient

from app.ai import applications
from app.ai.applications import FIELDS, _valid, by_field, uses_for
from app.ai.concept_graph import get_concept_graph
from app.ai.topic_texts import KEYS, merge
from app.main import app

USE = {
    "field": "Computing & AI", "title": "Ranking web pages", "what": "PageRank is an eigenvector.",
    "kids": "Important pages are linked by important pages.", "deeper": "$G\\pi=\\pi$.",
    "try": {"question": "Two pages link to each other. Shares?", "answer": "1/2 each."},
    "related": ["matrices"],
}


@pytest.fixture
def sample(tmp_path, monkeypatch):
    path = tmp_path / "applications.json"
    path.write_text(json.dumps({"concepts": {
        "eigenvalues": {"name": "Eigenvalues & Eigenvectors", "uses": [USE, {**USE, "field": "Physics & space", "title": "Energy levels"}]},
        "agent_harness_engineering": {"name": "Agent harness", "skip": True, "uses": []},
    }}))
    monkeypatch.setattr(applications, "DATA", path)
    applications._cache["mtime"] = None
    yield path
    applications._cache["mtime"] = None


def test_uses_by_id_and_by_alias(sample):
    assert uses_for("eigenvalues")["name"] == "Eigenvalues & Eigenvectors"
    assert uses_for("eigenvector")["name"] == "Eigenvalues & Eigenvectors"
    assert uses_for("agent_harness_engineering") is None, "a skipped node shows nothing"
    assert uses_for("no such idea at all") is None


def test_by_field_groups_every_use(sample):
    groups = {g["field"]: g["uses"] for g in by_field()}
    assert set(groups) == {"Computing & AI", "Physics & space"}
    assert groups["Physics & space"][0] == {"concept_id": "eigenvalues", "concept": "Eigenvalues & Eigenvectors", "index": 1,
                                            "title": "Energy levels", "what": USE["what"]}


def test_valid_prunes_unknown_links_and_fields():
    u = _valid({**USE, "field": "Astrology", "related": ["matrices", "made_up"]}, {"matrices"})
    assert u["field"] == "Everyday life" and u["related"] == ["matrices"]
    assert _valid({**USE, "try": {"question": "q"}}, set()) is None, "a problem needs its answer"
    assert _valid({k: v for k, v in USE.items() if k != "kids"}, set()) is None


def test_api(sample):
    client = TestClient(app)
    r = client.get("/api/graph/uses", params={"concept": "eigenvalues"})
    assert r.status_code == 200
    body = r.json()
    assert body["concept_id"] == "eigenvalues" and len(body["uses"]) == 2
    assert body["uses"][0]["try"]["answer"] == "1/2 each."
    assert body["uses"][0]["related"] == [{"id": "matrices", "name": get_concept_graph().node("matrices")["name"]}]
    assert client.get("/api/graph/uses", params={"concept": "agent_harness_engineering"}).status_code == 404
    fields = client.get("/api/graph/uses/fields").json()
    assert [g["field"] for g in fields] == [f for f in FIELDS if f in {"Computing & AI", "Physics & space"}]


def test_the_written_uses_cover_the_graph():
    """The shipped file: every concept in the graph has an entry; every
    mathematical one has at least two checked uses, complete, with links
    only to concepts that exist."""
    data = json.loads(applications.DATA.read_text())["concepts"]
    graph = get_concept_graph()
    ids = {n["id"] for n in graph.to_dict()["nodes"]}
    assert ids <= set(data), f"no entry for {sorted(ids - set(data))[:10]}"
    maths = {k: v for k, v in data.items() if not v.get("skip")}
    assert len(maths) >= 0.85 * len(ids)
    for cid, entry in maths.items():
        assert len(entry["uses"]) >= 2, cid  # a puzzle may honestly have few real uses
        for u in entry["uses"]:
            assert u["field"] in FIELDS, (cid, u["field"])
            assert all(u[k] for k in ("title", "what", "kids", "deeper")), cid
            assert u["try"]["question"] and u["try"]["answer"], cid
            assert set(u["related"]) <= ids, cid
    for must in ("eigenvalues", "topology", "euclids_elements", "logical_fallacies", "pythagorean_theorem"):
        assert must in maths, must


def test_every_curated_topic_has_its_texts():
    topics = json.loads((applications.DATA.parent / "demo_topics.json").read_text())["topics"]
    missing = [t["id"] for t in topics if not all(t.get(k) for k in KEYS)]
    assert not missing, missing[:10]


def test_merge_fills_only_empty_topics(tmp_path):
    target = tmp_path / "topics.json"
    target.write_text(json.dumps({"topics": [
        {"id": "a", "name": "A", "keywords": []},
        {"id": "b", "name": "B", "keywords": [], "response_text": "kept"},
    ]}))
    draft = tmp_path / "draft.json"
    texts = {k: f"new {k}" for k in KEYS}
    draft.write_text(json.dumps({"a": {"texts": texts}, "b": {"texts": texts}}))
    assert merge(draft, target) == 1
    a, b = json.loads(target.read_text())["topics"]
    assert a["kids_content"] == "new kids_content" and b["response_text"] == "kept"


@pytest.mark.parametrize("q,yes", [
    ("Where is Euclid's geometry used?", True), ("where do we use eigenvectors", True),
    ("What are the applications of topology?", True), ("What is topology used for?", True),
    ("What is an eigenvector?", False), ("where does the formula come from", False), ("Explain topology", False),
])
def test_uses_questions(q, yes):
    assert applications.is_uses_question(q) is yes


def test_a_uses_question_is_grounded_in_the_checked_uses(sample):
    block = applications.context_for("Where are eigenvectors used in real life?")
    assert "Checked real-world uses of Eigenvalues & Eigenvectors" in block
    assert "- Ranking web pages (Computing & AI)" in block
    assert applications.context_for("What is an eigenvector?") == ""
    # a follow-up ("where is it used?") resolves through the conversation's focus
    assert "Eigenvalues" in applications.context_for("Where is it used?", focus="eigenvalues")


def test_a_uses_question_is_answered_from_the_uses(sample):
    teen = applications.uses_answer("eigenvalues", "teen")
    assert teen.startswith("## Where Eigenvalues & Eigenvectors is used")
    assert "### Ranking web pages" in teen and "### Energy levels" in teen
    assert USE["what"] in teen and USE["deeper"] not in teen and "> **Answer:** 1/2 each." in teen
    assert USE["kids"] in applications.uses_answer("eigenvalues", "kids")
    assert USE["deeper"] in applications.uses_answer("eigenvalues", "college")
    assert applications.uses_answer("agent_harness_engineering") == ""


def test_the_tutor_answers_where_is_it_used_from_the_uses(sample):
    client = TestClient(app)
    r = client.post("/api/ai/tutor", json={"question": "Where are eigenvalues used in real life?", "learner_level": "teen"})
    assert r.status_code == 200
    assert r.json()["solution"].startswith("## Where Eigenvalues & Eigenvectors is used")
