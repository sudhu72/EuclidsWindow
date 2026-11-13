"""Audience probes: parsing the model's questions and scoring the answers."""

from app.ai.probes import assess, parse_probes, prior_block


def _raw(n=3, idx=0):
    kinds = ["prerequisite", "picture", "misconception"]
    return {"probes": [
        {"kind": kinds[i], "tests": f"idea {i}", "question": f"q{i}?",
         "options": ["a", "b", "c", "d"], "answer_index": idx} for i in range(n)
    ]}


def test_parse_probes_cleans_and_ids():
    probes = parse_probes(_raw())
    assert [p["id"] for p in probes] == ["p1", "p2", "p3"]
    assert probes[2]["kind"] == "misconception"


def test_parse_probes_rejects_bad_shapes():
    assert parse_probes(None) == []
    assert parse_probes({"probes": "x"}) == []
    bad = _raw()
    bad["probes"][0]["answer_index"] = 9
    bad["probes"][1]["options"] = ["only", "two"]
    assert parse_probes(bad) == []  # one left, below the minimum of two
    bad["probes"][1]["options"] = ["a", "b", "c"]
    assert len(parse_probes(bad)) == 2


def test_assess_moves_level_only_at_the_extremes():
    probes = parse_probes(_raw())
    all_right = {p["id"]: 0 for p in probes}
    assert assess("teen", probes, all_right)["level"] == "college"
    assert assess("adult", probes, all_right)["level"] == "adult"
    none_right = {p["id"]: 1 for p in probes}
    assert assess("teen", probes, none_right)["level"] == "kids"
    assert assess("kids", probes, none_right)["level"] == "kids"
    mixed = {"p1": 0, "p2": 1, "p3": 0}
    assert assess("teen", probes, mixed)["level"] == "teen"


def test_assess_builds_the_prior_knowledge_block():
    probes = parse_probes(_raw())
    out = assess("teen", probes, {"p1": 0, "p2": 3, "p3": 2})
    assert out["known"] == ["idea 0"] and out["gaps"] == ["idea 1"] and out["misconceptions"] == ["idea 2 (answered 'c')"]
    assert "build on it" in out["prior_knowledge"] and "wrong belief" in out["prior_knowledge"]
    assert out["summary"].startswith("1 of 3 right")
    assert prior_block(out["prior_knowledge"]).startswith("What this learner already knows")
    assert prior_block("") == ""


def test_unanswered_probe_counts_as_a_gap():
    probes = parse_probes(_raw())
    out = assess("teen", probes, {"p1": 0})
    assert out["gaps"] == ["idea 1", "idea 2"] and out["misconceptions"] == []
