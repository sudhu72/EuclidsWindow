"""The offline bank, the subject streams and Euclid's axiomatic chain."""
import json
from pathlib import Path

import pytest

from app.ai import practice
from app.ai.euclid_chain import _data as chain, closure, detail, summary
from app.ai.practice import (CLASSICS, NUMINA_SUBJECTS, ProblemFeed, _bare_answer, _numina_problem, _numina_usable,
                             check_answer)

BANK = json.loads((Path(__file__).resolve().parents[1] / "data" / "practice_classics.json").read_text())["problems"]


def test_every_offline_answer_matches_an_independent_computation():
    from tests.practice_bank_answers import R

    assert len(BANK) >= 100
    assert {p["key"].split("-")[0] for p in BANK} >= {"c", "p", "s", "g", "n", "lg", "d", "m", "z"}
    for p in BANK:
        r = str(R[p["key"]])
        assert check_answer(p["answer"], r) is True or p["answer"] == r, p["key"]
        assert p["key"] in CLASSICS


def test_every_euclid_tag_names_a_proposition_in_the_chain():
    known = set(chain()["props"]) | set(chain()["axioms"])
    tagged = [p for p in BANK if p.get("elements")]
    assert len([p for p in tagged if p["key"].startswith("g-")]) >= 12
    assert len([p for p in tagged if p["key"].startswith("n-")]) >= 6
    for p in tagged:
        assert set(p["elements"]) <= known, p["key"]
        assert "proposition" in p["plan_hint"]


def test_chain_cites_only_earlier_results_and_reaches_the_axioms():
    props = chain()["props"]
    for ref, p in props.items():
        book, num = ref.rsplit(".", 1)
        for u in p["uses"]:
            ubook, _, unum = u.rpartition(".")
            if ubook == book and unum.isdigit():
                assert int(unum) < int(num), f"{ref} cites a later {u}"
    assert len(summary()) >= 40
    assert "I.Post.5" not in closure("I.16")["axioms"]          # proved without parallels
    assert closure("I.29")["uses_parallel_postulate"]            # the first that needs them
    c47 = closure("I.47")
    assert {"I.32", "I.29"} - set(c47["propositions"]) == {"I.32"}  # I.47 doesn't go via the angle sum
    assert {f"I.Post.{i}" for i in range(1, 6)} <= set(c47["axioms"])
    d = detail("I.47")
    assert {u["ref"] for u in d["used_by"]} >= {"I.48"} and d["practice"]


@pytest.mark.parametrize("text,answer,ok", [
    ("Find the derivative of $y = x^2 e^x$ at $x = 0$.", "0", True),
    ("$y=2^{x} \\cdot \\cos x$.", "2^x", False),                                  # no question
    ("Given f. (1) Find a. (2) Find b.", "3", False),                             # multi-part
    ("As shown in the figure, find the area of the shaded region.", "4", False),  # needs a figure
    ("Find the probability that the event occurs at least once in 3 tries.", "\\text{Yes}", False),
    ("Find the mean of the data set 1, 2, 3, 4, 5, 6, 7.", "notfound", False),
])
def test_numina_usable(text, answer, ok):
    assert _numina_usable({"problem": text, "answer": answer}) is ok


def test_numina_answers_and_headers_are_cleaned():
    assert _bare_answer("P(1 < X < 3) = 0.3") == "0.3"
    assert _bare_answer("1.7$ (thousand yuan)") == "1.7"
    assert _bare_answer("7x - y - 9 = 0") == "7x - y - 9 = 0"
    p = _numina_problem("statistics", 7, {"problem": "XLVIII OM - II - Problem 5  In a certain school, find the median.", "answer": "3", "source": "olympiads"})
    assert p["text"] == "In a certain school, find the median." and p["id"] == "statistics/train/7"


def test_streams_offer_every_subject_and_fall_back_within_it(monkeypatch):
    for key in ("calculus", "probability", "statistics", "numina_geometry", "numina_number_theory",
                "lib_calculus", "lib_geometry", "lib_number_theory", "euclid"):
        assert key in practice.SOURCES
    monkeypatch.setattr(practice, "_http_json", lambda *a, **k: None)  # offline
    feed = ProblemFeed()
    assert feed.next("calculus")["id"].startswith("classic/c-")
    assert feed.next("numina_number_theory")["id"].startswith("classic/n-")
    euclid = feed.next("euclid")
    assert euclid["elements"] and euclid["plan_hint"]


def test_a_numina_batch_is_filtered_and_tagged(monkeypatch):
    rows = [{"row_idx": i, "row": {"problem": t, "answer": a, "source": "cn_k12", "solution": "..."}} for i, (t, a) in
            enumerate([("Find $\\int_0^1 2x\\,dx$.", "1"), ("$y = x^3$.", "3x^2"), ("Evaluate the limit as x goes to 0 of sin x / x.", "1")])]
    monkeypatch.setattr(practice, "_http_json", lambda path, params, timeout=10: {"rows": rows, "num_rows_total": 3})
    batch = ProblemFeed()._fetch_batch(ProblemFeed._key("calculus", (1, 2)))
    assert [p["id"] for p in batch] == ["calculus/train/0", "calculus/train/2"]
    assert NUMINA_SUBJECTS["calculus"][0] == "Calculus"


def test_new_concepts_resolve_and_sit_in_their_branches():
    from app.ai.concept_graph import get_concept_graph

    g = get_concept_graph()
    nodes = {n["id"]: n for n in g.to_dict()["nodes"]}
    for q, nid, branch in [("Euclid's Elements", "euclids_elements", "Geometry"), ("gcd", "euclidean_algorithm", "Number Theory"),
                           ("parallel postulate", "parallel_postulate", "Geometry"), ("congruent triangles", "congruent_triangles", "Geometry"),
                           ("standard deviation", "standard_deviation", "Probability & Statistics"), ("z-score", "z_scores", "Probability & Statistics"),
                           ("fundamental theorem of arithmetic", "fundamental_theorem_arithmetic", "Number Theory"),
                           ("hypothesis testing", "hypothesis_testing", "Probability & Statistics")]:
        assert g.resolve(q) == nid, q
        assert nodes[nid]["branch"] == branch, nid
    assert g.resolve("average") == "average" and g.resolve("parallel lines") == "points_lines"


@pytest.mark.parametrize("student,reference,expected", [
    ("8π", "8pi", True), ("π^2/6", "\\frac{\\pi^2}{6}", True), ("π²/6", "pi^2/6", True), ("3e²", "3e^2", True),
    ("3√6", "3sqrt(6)", True), ("−4", "-4", True), ("2×3", "6", True), ("2⁻¹", "1/2", True),
    ("\\boxed{\\dfrac{1}{2}}", "1/2", True), ("\\boxed{3}", "4", False), ("7π", "8pi", False),
])
def test_answers_as_typed_on_the_keypad_or_written_by_a_model(student, reference, expected):
    assert check_answer(student, reference) is expected
