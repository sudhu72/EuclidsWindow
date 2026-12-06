"""Bridges between branches: data integrity, concept resolution, the API, and branch tags."""
from fastapi.testclient import TestClient

from app.ai.bridges import branch_of, bridges_for, load_bridges
from app.main import app


def test_every_bridge_joins_two_branches_and_two_concepts():
    bridges = load_bridges()
    assert len(bridges) >= 20
    for b in bridges:
        assert len(set(b["branches"])) == 2, b["id"]
        assert b["idea"].endswith(".") and b["example"] and b["ask"].endswith("?")
        ids = [e["concept_id"] for e in b["ends"] if e["concept_id"]]
        assert len(ids) == len(set(ids)), f"{b['id']} joins a concept to itself"


def test_bridges_for_a_concept():
    ids = {b["id"] for b in bridges_for("Pythagorean theorem")}
    assert {"pythagoras-distance", "law-of-cosines"} <= ids
    assert "systems-intersections" in {b["id"] for b in bridges_for("systems_of_equations_graphical")}


def test_branch_rules():
    assert branch_of("Derivatives (Calculus)") == "Calculus"
    assert branch_of("Pythagorean Theorem") == "Geometry"
    assert branch_of("Quadratic Equations") == "Algebra"
    assert branch_of("Monty Hall Problem") == "Probability & Statistics"


def test_api_lists_bridges_and_branches():
    with TestClient(app) as client:
        all_b = client.get("/api/graph/bridges").json()
        assert len(all_b) >= 20 and all_b[0]["ends"][0]["name"]
        some = client.get("/api/graph/bridges", params={"concept": "area"}).json()
        assert some and all(any(e["concept_id"] == "area" for e in b["ends"]) for b in some)
        nodes = client.get("/api/graph").json()["nodes"]
        assert any(n["branch"] == "Geometry" for n in nodes)
