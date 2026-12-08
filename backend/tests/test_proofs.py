"""Step-by-step proof checking: structure (reasons, order, circularity) and the endpoint."""
import pytest
from fastapi.testclient import TestClient

from app.ai.proofs import RULES, allowed_refs, as_problem, check, check_structure, exercises
from app.main import app


@pytest.mark.parametrize("ex_id", sorted(exercises()))
def test_every_model_proof_passes_its_own_rules(ex_id):
    ex = exercises()[ex_id]
    issues = check_structure(ex, ex["reference"])
    assert not any(issues), (ex_id, issues)


def test_euclid_citations_respect_euclids_order():
    ex = exercises()["I.32"]
    allowed = allowed_refs(ex)
    assert "I.29" in allowed and "I.31" in allowed and "I.47" not in allowed and "I.32" not in allowed
    issues = check_structure(ex, [
        {"statement": "angles", "reason": "I.47"},
        {"statement": "angles", "reason": "I.32"},
        {"statement": "so", "reason": "Step 9"},
        {"statement": "so", "reason": ""},
    ])
    assert "not proved I.47 yet" in issues[0][0]
    assert "circular" in issues[1][0]
    assert "not earlier" in issues[2][0]
    assert "Give a reason" in issues[3][0]
    # An exercise "after I.34" may cite I.34 itself.
    assert "I.34" in allowed_refs(exercises()["ex-parallelogram"])


def test_circularity_through_the_chain():
    # Proving I.29 while citing I.32 is circular: I.32 rests on I.29.
    ex = {"system": "euclid", "target": "I.29"}
    issues = check_structure(ex, [{"statement": "x", "reason": "I.32"}])
    assert "circular" in issues[0][0]


def test_logic_rules_and_lines():
    ex = exercises()["L-mt"]
    issues = check_structure(ex, [
        {"statement": "Q", "reason": "→E"},
        {"statement": "¬P", "reason": "MT (1, 2)"},
    ])
    assert "which earlier lines" in issues[0][0]
    assert any("isn't one of the rules" in m for m in issues[1])
    assert {"∀E", "∃E", "∀²E", "Comprehension"} <= set(RULES)
    p = as_problem(exercises()["S-leibniz"])
    assert p["proof"]["system"] == "logic" and p["source"] == "logic_proofs" and p["proof"]["rules"]


def test_verdicts_combine_tutor_and_structure():
    class Tutor:
        def is_available(self): return True
        def chat_json(self, messages, **kw):
            return {"steps": [{"n": 1, "verdict": "valid", "comment": "ok"}, {"n": 2, "verdict": "valid", "comment": "ok"}],
                    "complete": True, "summary": "Fine.", "next_hint": ""}
    ex = exercises()["I.32"]
    r = check(ex, [{"statement": "Through C draw CE ∥ AB", "reason": "I.31"},
                   {"statement": "the angles make two right angles", "reason": "I.47"}], engine=Tutor())
    # The tutor said valid, but citing I.47 is out of order: invalid, so not complete.
    assert r["steps"][1]["verdict"] == "invalid" and not r["complete"] and r["reference"] is None
    good = check(ex, ex["reference"], engine=Tutor())
    assert good["steps"][0]["verdict"] == "valid"


def test_endpoint_and_feed():
    with TestClient(app) as client:
        p = client.get("/api/practice/next", params={"source": "proofs", "pick": "proof/I.5"}).json()
        assert p["id"] == "proof/I.5" and p["proof"]["figure"] and p["proof"]["may_cite"]
        lp = client.get("/api/practice/next", params={"source": "logic_proofs"}).json()
        assert lp["proof"]["system"] == "logic"
        r = client.post("/api/practice/proof-check", json={"problem_id": "proof/I.5", "steps": [{"statement": "AB = AC", "reason": "Given"}]})
        assert r.status_code == 200 and r.json()["steps"][0]["n"] == 1
        assert client.post("/api/practice/proof-check", json={"problem_id": "classic/c-box", "steps": []}).status_code == 404
