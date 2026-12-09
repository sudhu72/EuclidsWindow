"""Bridges between branches of mathematics, and each concept's branch.

A bridge is one idea seen from two branches (Pythagoras is the distance
formula; completing the square completes a real square). They are curated
in data/bridges.json; their ends are resolved against the concept graph so
the explorer can draw them and the tutor can point to them.

Branches for the concept graph's nodes are derived from each node's name and
keywords by the rules below, most specific first. They are a reasonable
guess for colouring and grouping, not a curriculum.
"""
import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

from .concept_graph import get_concept_graph

DATA = Path(__file__).resolve().parent.parent.parent / "data" / "bridges.json"

BRANCH_RULES = [
    # Advanced branches first: "complex analysis" is analysis, "algebraic topology" is not algebra.
    ("Analysis", ("real analysis", "complex analysis", "functional analysis", "measure", "lebesgue", "hilbert", "banach",
                  "metric space", "manifold", "differential geometry", "riemannian", "partial differential", "fourier analysis",
                  "numerical methods", "ordinary differential")),
    ("Algebra & Topology", ("group theory", "rings and fields", "galois", "representation theory", "algebraic topology",
                            "homology", "category theory", "algebraic geometry", "commutative algebra", "topolog")),
    ("Calculus", ("derivative", "integral", "limit", "calculus", "differential", "taylor", "rate of change", "tangent line")),
    ("Linear Algebra", ("matri", "vector", "eigen", "determinant", "linear transformation", "linear algebra", "dot product")),
    ("Trigonometry", ("trig", "sine", "cosine", "unit circle", "radian", "law of cosines", "law of sines", "polar")),
    ("Probability & Statistics", ("probab", "statistic", "random", "distribution", "bayes", "expected", "variance", "regression", "monty hall", "birthday",
                                  "standard deviation", "median", "z-score", "confidence interval", "correlation", "chi-square",
                                  "t-test", "hypothesis test", "sampling")),
    ("Number Theory", ("prime", "divisib", "modular", "gcd", "number theory", "fermat", "congruence", "diophant", "totient", "euclidean algorithm",
                       "fundamental theorem of arithmetic", "factorization", "factorisation", "perfect number", "collatz", "goldbach", "riemann")),
    ("Discrete Math", ("graph theory", "combinat", "permutation", "pascal", "logic", "set theory", "boolean", "puzzle", "recursion", "induction", "fibonacci", "algorithm", "game theory", "binomial theorem",
                       "deduction", "gödel", "godel", "soundness", "inclusion-exclusion", "recurrence", "model theory")),
    ("Geometry", ("triangle", "circle", "postulate", "parallel", "angle", "polygon", "pythag", "geometr", "area", "volume", "euclid", "conic", "ellipse", "parabola", "tessellat", "fractal", "topolog", "shape", "symmetr", "coordinate", "perpendicular", "transformation", "rotation", "golden ratio", "pi")),
    ("Algebra", ("equation", "algebra", "quadratic", "polynomial", "function", "exponent", "logarithm", "factor", "inequalit", "complex number", "sequence", "euler", "imaginary", "completing the square", "expanding", "slope")),
    ("Arithmetic", ("comparing numbers", "telling time", "clock", "volume and capacity", "fraction", "percent", "ratio", "decimal", "arithmetic", "negative", "number line", "integer", "place value", "multiplication", "division", "counting")),
]


def branch_of(name: str, keywords: Optional[List[str]] = None) -> str:
    """The name decides first, then the keywords: "Congruent Triangles" is
    geometry even though a keyword ("congruence") also names number theory."""
    for text in ((name or "").lower(), " ".join([name or "", *(keywords or [])]).lower()):
        for branch, words in BRANCH_RULES:
            if any(w in text for w in words):
                return branch
    return "Other"


@lru_cache(maxsize=1)
def load_bridges() -> List[Dict[str, Any]]:
    """Bridges with their ends resolved to concept-graph nodes where possible."""
    raw = json.loads(DATA.read_text())["bridges"]
    graph = get_concept_graph()
    out = []
    for b in raw:
        ends = []
        pinned = b.get("concepts") or []
        for i, name in enumerate(b["ends"]):
            pin = pinned[i] if i < len(pinned) else None
            nid = pin if pin and graph.node(pin) else graph.resolve(name)
            node = graph.node(nid) if nid else None
            ends.append({"name": name, "concept_id": nid, "concept_name": node.get("name") if node else None})
        out.append({**{k: v for k, v in b.items() if k != "concepts"}, "ends": ends})
    return out


def bridges_for(concept: str) -> List[Dict[str, Any]]:
    """Bridges touching a concept (by node id or by name)."""
    graph = get_concept_graph()
    nid = graph.resolve(concept) or concept
    low = concept.lower()
    return [b for b in load_bridges()
            if any(e["concept_id"] == nid or e["name"].lower() == low or (e["concept_name"] or "").lower() == low for e in b["ends"])]
