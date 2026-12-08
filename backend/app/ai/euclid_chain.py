"""Euclid's axiomatic chain: what each proposition rests on, down to the axioms.

data/euclid_chain.json records, for each proposition, the results its proof
cites. From that, any theorem can be traced to the handful of postulates and
common notions everything is built from, which is the point of the
Elements and the method this app is named after.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List

DATA = Path(__file__).resolve().parents[2] / "data" / "euclid_chain.json"


@lru_cache(maxsize=1)
def _data() -> Dict[str, Any]:
    raw = json.loads(DATA.read_text())
    return {"axioms": raw["axioms"], "props": {p["ref"]: p for p in raw["propositions"]}}


def kind(ref: str) -> str:
    if ".Post." in ref:
        return "postulate"
    if ".CN." in ref:
        return "common_notion"
    if ".Def." in ref:
        return "definition"
    return "proposition"


def label(ref: str) -> str:
    d = _data()
    if ref in d["props"]:
        return d["props"][ref]["title"]
    return d["axioms"].get(ref, "")


def closure(ref: str) -> Dict[str, Any]:
    """Everything beneath ``ref``: the propositions on the way, and the axioms
    and definitions at the bottom. Results cited but not recorded here (in
    Books V and VII, say) are listed as 'beyond'."""
    props, axioms, beyond = set(), set(), set()
    stack = list(_data()["props"].get(ref, {}).get("uses", []))
    depth: Dict[str, int] = {}
    while stack:
        r = stack.pop()
        if r in props or r in axioms or r in beyond:
            continue
        if kind(r) != "proposition":
            axioms.add(r)
        elif r in _data()["props"]:
            props.add(r)
            stack.extend(_data()["props"][r].get("uses", []))
        else:
            beyond.add(r)
    return {
        "propositions": sorted(props, key=_order),
        "axioms": sorted(axioms, key=_order),
        "beyond": sorted(beyond, key=_order),
        "uses_parallel_postulate": "I.Post.5" in axioms or ref == "I.29",
    }


_ROMAN = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8, "IX": 9, "X": 10}


def _order(ref: str):
    book, _, rest = ref.partition(".")
    tail = rest.split(".")[-1]
    return (_ROMAN.get(book, 99), {"definition": 0, "postulate": 1, "common_notion": 2}.get(kind(ref), 3),
            int(tail) if tail.isdigit() else 0)


def summary() -> List[Dict[str, Any]]:
    return [{"ref": r, "title": p["title"], "book": r.split(".")[0], "has_proof": bool(p.get("steps"))}
            for r, p in sorted(_data()["props"].items(), key=lambda kv: _order(kv[0]))]


def detail(ref: str) -> Dict[str, Any] | None:
    p = _data()["props"].get(ref)
    if not p:
        return None
    from .practice import CLASSICS
    from .proofs import exercises

    used_by = [r for r, q in _data()["props"].items() if ref in q.get("uses", [])]
    return {
        **p,
        "uses": [{"ref": u, "kind": kind(u), "label": label(u)} for u in p.get("uses", [])],
        "used_by": [{"ref": u, "label": label(u)} for u in sorted(used_by, key=_order)],
        "closure": closure(ref),
        "axiom_text": {a: _data()["axioms"][a] for a in closure(ref)["axioms"] if a in _data()["axioms"]},
        "provable": ref in exercises(),
        "practice": [{"key": k, "subject": c["subject"], "text": c["text"]}
                     for k, c in CLASSICS.items() if ref in (c.get("elements") or [])],
    }
