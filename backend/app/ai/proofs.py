"""Step-by-step proof checking, in Euclid's style or in natural deduction.

A proof is a list of steps, each a statement and a reason. Two systems:

  euclid  reasons are Euclid's postulates (I.Post.n), common notions (I.CN.n),
          definitions (I.Def.n) and propositions (I.32), or Given /
          Construction / Assumption / Algebra / Definition / Step k. Proving a
          proposition, only what Euclid proved *before it* may be cited, so
          circular proofs are caught the way the Elements avoids them.
  logic   reasons are natural-deduction rules (→E, ∀I, ...) citing earlier
          lines, as in "→E (1, 3)" or "→I (3–5)".

Deterministic checks run first and always: each step has a reason, the
reason exists, cited lines come earlier, and no citation is circular or out
of order. The tutor then judges each step's logic (valid / gap / invalid)
against a model proof it never reveals, and whether the goal is reached.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..logging_config import logger

DATA = Path(__file__).resolve().parents[2] / "data" / "proof_exercises.json"

# Natural deduction (Fitch style), first- and second-order.
RULES: Dict[str, str] = {
    "Premise": "a given premise",
    "Assumption": "open a subproof (for →I, ¬I, ∨E, ∃E)",
    "Repetition": "repeat an earlier line",
    "∧I": "from A and B, conclude A ∧ B",
    "∧E": "from A ∧ B, conclude A (or B)",
    "∨I": "from A, conclude A ∨ B",
    "∨E": "from A ∨ B, a subproof A ⊢ C and a subproof B ⊢ C, conclude C",
    "→I": "a subproof assuming A and reaching B gives A → B",
    "→E": "from A → B and A, conclude B (modus ponens)",
    "↔I": "from A → B and B → A, conclude A ↔ B",
    "↔E": "from A ↔ B and A, conclude B",
    "¬I": "a subproof assuming A and reaching ⊥ gives ¬A",
    "¬E": "from A and ¬A, conclude ⊥",
    "⊥E": "from ⊥, conclude anything",
    "DNE": "from ¬¬A, conclude A",
    "∀E": "from ∀x A(x), conclude A(t) for any term t",
    "∀I": "from A(a) with a arbitrary (in no open assumption), conclude ∀x A(x)",
    "∃I": "from A(t), conclude ∃x A(x)",
    "∃E": "from ∃x A(x) and a subproof A(c) ⊢ C with c fresh, conclude C",
    "=I": "conclude t = t",
    "=E": "from a = b and A(a), conclude A(b)",
    "∀²E": "from ∀X A(X), conclude A(P) for any property P (second-order)",
    "∀²I": "from A(P) with P arbitrary, conclude ∀X A(X) (second-order)",
    "∃²I": "from A(P), conclude ∃X A(X) (second-order)",
    "Comprehension": "any formula defines a property: ∃X ∀z (X(z) ↔ φ(z))",
}
EUCLID_WORDS = {"given", "construction", "assumption", "algebra", "definition", "explanation"}

_STEP = re.compile(r"\bsteps?\s+(\d+)", re.I)
_LINES = re.compile(r"\(([\d\s,–\-]+)\)")


@lru_cache(maxsize=1)
def exercises() -> Dict[str, Dict[str, Any]]:
    return {e["id"]: e for e in json.loads(DATA.read_text())["exercises"]}


def _cited_lines(reason: str) -> List[int]:
    nums: List[int] = [int(n) for n in _STEP.findall(reason)]
    for group in _LINES.findall(reason):
        for part in re.split(r"[,\s]+", group.strip()):
            if not part:
                continue
            ends = re.split(r"[–\-]", part)
            nums += [int(x) for x in ends if x.isdigit()]
    return nums


def allowed_refs(ex: Dict[str, Any]) -> List[str]:
    """What a Euclid-style proof of this exercise may cite."""
    from .euclid_chain import _data as chain, _order

    limit = ex.get("target") or ex.get("after")
    if not limit:
        return []
    strict = bool(ex.get("target"))
    refs = list(chain()["axioms"]) + list(chain()["props"])
    out = [r for r in refs if (_order(r) < _order(limit)) or (not strict and r == limit)]
    return sorted(out, key=_order)


def _euclid_ref_problem(ex: Dict[str, Any], ref: str) -> Optional[str]:
    """Why citing ``ref`` here is not allowed, or None."""
    from .euclid_chain import _data as chain, _order, closure, label

    known = set(chain()["axioms"]) | set(chain()["props"])
    target, after = ex.get("target"), ex.get("after")
    if ref == target:
        return f"{ref} is what you are proving: citing it is circular."
    if target and ref in chain()["props"] and target in closure(ref)["propositions"]:
        return f"{ref} ({label(ref)}) itself rests on {target}, so citing it here is circular."
    limit = target or after
    if limit and _order(ref) >= _order(limit) and not (after and ref == after):
        return (f"Euclid has not proved {ref} yet at this point: only results before {limit} may be cited."
                if ref in known else f"{ref} comes after {limit}; only earlier results may be cited.")
    if ref not in known:
        return None  # an earlier proposition the chain doesn't record: not an error
    return None


def check_structure(ex: Dict[str, Any], steps: List[Dict[str, str]]) -> List[List[str]]:
    """Deterministic issues per step (a list of messages for each)."""
    from .practice import _CITE

    issues: List[List[str]] = []
    for i, st in enumerate(steps, 1):
        msgs: List[str] = []
        statement = (st.get("statement") or "").strip()
        reason = (st.get("reason") or "").strip()
        if not statement:
            msgs.append("This step has no statement.")
        if not reason:
            msgs.append("Give a reason: every step needs one, as in Euclid.")
        for n in _cited_lines(reason):
            if n >= i:
                msgs.append(f"Step {n} is not earlier than this one; a step can only use steps before it.")
            elif n < 1:
                msgs.append(f"There is no step {n}.")
        if ex["system"] == "euclid":
            refs = _CITE.findall(reason)
            words = {w for w in EUCLID_WORDS if w in reason.lower()}
            if reason and not refs and not words and not _STEP.search(reason):
                msgs.append("Name the reason: a postulate, common notion, definition, earlier proposition, Given, Construction or a step.")
            for ref in refs:
                problem = _euclid_ref_problem(ex, ref)
                if problem:
                    msgs.append(problem)
        else:
            rule = reason.split("(")[0].strip()
            if reason and rule not in RULES:
                msgs.append(f"“{rule}” isn't one of the rules; pick one such as →E, ∀I or Assumption.")
            needs_lines = rule not in ("Premise", "Assumption", "=I", "Comprehension")
            if rule in RULES and needs_lines and not _cited_lines(reason):
                msgs.append(f"Say which earlier lines {rule} uses, e.g. “{rule} (1, 2)”.")
        issues.append(msgs)
    return issues


CHECK_SYSTEM = """You check a student's proof step by step. Each step is a statement with a reason.
System: {system_desc}
For EACH step decide:
- "valid": it follows from its stated reason and earlier steps (or it is a correct given/premise/construction);
- "gap": true, but the stated reason does not fully justify it, or a needed step is skipped;
- "invalid": it does not follow, is false, or misuses the rule.
Be strict about logic and generous about wording and notation. Then decide whether the steps, taken together,
establish the goal ("complete"). Never write out the missing proof: comments point to what is wrong or missing.
{level}
Return JSON only: {{"steps": [{{"n": 1, "verdict": "valid|gap|invalid", "comment": "one sentence"}}],
"complete": true|false, "summary": "two sentences on the proof as a whole", "next_hint": "one nudge toward the next step, without giving it away"}}"""

SYSTEM_DESC = {
    "euclid": "Euclid-style geometry/number theory. Reasons cite Euclid's postulates, common notions, definitions and "
              "propositions (e.g. I.4 is side-angle-side congruence, I.29 alternate angles with parallels, I.32 the "
              "angle sum), or Given / Construction / Assumption / Algebra / Definition / Step k.",
    "logic": "Natural deduction (Fitch style), first- and second-order. Rules: " + "; ".join(f"{k}: {v}" for k, v in RULES.items()),
}


def check(ex: Dict[str, Any], steps: List[Dict[str, str]], level: str = "teen", engine=None) -> Dict[str, Any]:
    """Deterministic issues plus the tutor's step-by-step verdicts."""
    from .euclid_chain import label
    from .prompts import LEVEL_INSTRUCTIONS

    steps = [s for s in steps if (s.get("statement") or "").strip() or (s.get("reason") or "").strip()][:40]
    issues = check_structure(ex, steps)
    verdicts: Dict[int, Dict[str, Any]] = {}
    complete, summary, hint = False, "", ""
    if engine is None:
        from .engine import LocalLLMEngine

        engine = LocalLLMEngine()
    if steps and engine.is_available():
        allowed = allowed_refs(ex) if ex["system"] == "euclid" else []
        user = (
            f"EXERCISE: {ex['statement']}\nGIVENS: {'; '.join(ex.get('givens') or []) or 'none'}\nGOAL: {ex['goal']}\n"
            + (f"MAY CITE (Euclid, before {ex.get('target') or ex.get('after')}): "
               + ", ".join(f"{r} {label(r)}" for r in allowed if label(r)) + "\n" if allowed else "")
            + "MODEL PROOF (private, one of many valid proofs; do not reveal it):\n"
            + "\n".join(f"{i}. {s['statement']}  [{s['reason']}]" for i, s in enumerate(ex.get("reference") or [], 1))
            + "\n\nSTUDENT'S PROOF:\n"
            + "\n".join(f"{i}. {s.get('statement', '')}  [{s.get('reason', '')}]" for i, s in enumerate(steps, 1))
            + ("\n\nSTRUCTURAL PROBLEMS ALREADY FOUND (mention them only if they matter):\n"
               + "\n".join(f"step {i}: {m}" for i, ms in enumerate(issues, 1) for m in ms) if any(issues) else "")
        )
        try:
            raw = engine.chat_json(
                [{"role": "system", "content": CHECK_SYSTEM.format(system_desc=SYSTEM_DESC[ex["system"]],
                                                                  level=LEVEL_INSTRUCTIONS.get(level, ""))},
                 {"role": "user", "content": user}],
                # Room for models that reason before answering: at 1400 tokens a
                # reasoning model could spend it all thinking and return nothing.
                task="polya", timeout_seconds=240, num_predict=5000, num_ctx=12288, temperature=0.2,
            )
        except Exception as exc:  # noqa: BLE001 - structural checks still stand
            logger.warning(f"proof check failed: {exc}")
            raw = None
        if isinstance(raw, dict):
            for v in raw.get("steps") or []:
                if not isinstance(v, dict):  # a model that answered in prose: leave that step unchecked
                    continue
                try:
                    n = int(v.get("n"))
                except (TypeError, ValueError):
                    continue
                if 1 <= n <= len(steps) and v.get("verdict") in ("valid", "gap", "invalid"):
                    verdicts[n] = {"verdict": v["verdict"], "comment": str(v.get("comment") or "").strip()}
            complete = bool(raw.get("complete"))
            summary = str(raw.get("summary") or "").strip()
            hint = str(raw.get("next_hint") or "").strip()

    out_steps = []
    for i, ms in enumerate(issues, 1):
        v = verdicts.get(i, {"verdict": "unchecked", "comment": ""})
        verdict = v["verdict"]
        if any("circular" in m or "not proved" in m or "isn't one of the rules" in m or "not earlier" in m for m in ms):
            verdict = "invalid"
        elif ms and verdict == "valid":
            verdict = "gap"
        out_steps.append({"n": i, "verdict": verdict, "comment": v["comment"], "issues": ms})
    bad = sum(1 for s in out_steps if s["verdict"] == "invalid")
    gaps = sum(1 for s in out_steps if s["verdict"] == "gap")
    complete = complete and not bad
    score = 0 if not out_steps else 3 if complete and not gaps else 2 if complete or (not bad and gaps <= 1) else 1
    return {"steps": out_steps, "complete": complete, "score": score, "summary": summary, "next_hint": hint,
            "reference": ex.get("reference") if complete else None}


def as_problem(ex: Dict[str, Any]) -> Dict[str, Any]:
    """A proof exercise as a Practice problem (the grid's Execute becomes the proof)."""
    from .euclid_chain import label

    euclid = ex["system"] == "euclid"
    level = ex.get("level", "")
    return {
        "id": f"proof/{ex['id']}",
        "source": "proofs" if euclid else "logic_proofs",
        "source_label": ("Prove it, Euclid's way" if euclid else f"Natural deduction ({level} logic)"),
        "source_url": "",
        "subject": f"Proof · {ex['title']}" + (f" (Elements {ex['target']})" if ex.get("target") else ""),
        "difficulty": "",
        "text": ex["statement"],
        "answer": "",
        "solution": "\n".join(f"{i}. {s['statement']} [{s['reason']}]" for i, s in enumerate(ex.get("reference") or [], 1)),
        "elements": [r for r in ([ex.get("target")] if ex.get("target") else []) if r],
        "plan_hint": ("Which earlier results will carry you from the givens to the goal? Name them."
                      if euclid else "Which rules will you need? Work backwards from the goal's main connective."),
        "proof": {
            "system": ex["system"],
            "level": level,
            "givens": ex.get("givens") or [],
            "goal": ex["goal"],
            "figure": ex.get("figure") or [],
            "hint": ex.get("hint", ""),
            "target": ex.get("target"),
            "may_cite": [{"ref": r, "label": label(r)} for r in allowed_refs(ex)] if euclid else [],
            "rules": [{"ref": k, "label": v} for k, v in RULES.items()] if not euclid else [],
        },
    }


def problems(system: str) -> List[Dict[str, Any]]:
    return [as_problem(e) for e in exercises().values() if e["system"] == system]
