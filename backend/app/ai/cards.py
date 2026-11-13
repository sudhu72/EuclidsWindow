"""Distil a tutor exchange into one atomic card.

Heptabase's reading method: every card is headed by ONE claim written as a
full sentence, with the evidence beneath it. The model does the condensing;
a deterministic fallback (first sentence of the answer) means saving a
card never fails just because the model is busy.
"""
import re
import textwrap
from typing import Any, Dict, Optional

from ..logging_config import logger

DISTILL_SYSTEM_PROMPT = textwrap.dedent("""\
You turn a maths explanation into ONE note card for a learner's notebook.
Output ONLY a JSON object, no markdown fences, shaped exactly like:
{"claim": "the single most important idea, as one full sentence the learner could say from memory, under 25 words",
 "evidence": "2-4 short lines, each a reason, example or step that makes the claim true; keep any key equation in LaTeX",
 "concept": "the one mathematical concept this card is about, 1-4 words"}
Rules:
- The claim is a statement, never a question or a heading. It stands alone
  without the explanation.
- Prefer the learner's own question's answer over side remarks.
- Evidence is concrete: specific numbers, a specific example, a named theorem.
- No filler, no "in this explanation", no second claim.
""")


def _first_sentence(text: str, limit: int = 220) -> str:
    text = re.sub(r"\s+", " ", re.sub(r"[#*_>`]", "", text or "")).strip()
    m = re.match(r"(.+?[.!?])(\s|$)", text)
    return (m.group(1) if m else text)[:limit]


def distill(engine, question: str, answer: str, topic: str = "") -> Dict[str, Any]:
    """{claim, evidence, concept}; always returns something usable."""
    fallback = {"claim": _first_sentence(answer) or _first_sentence(question) or topic[:200],
                "evidence": (answer or "")[:600].strip(), "concept": topic[:80]}
    if engine is None or not engine.is_available():
        return fallback
    user = ""
    if topic:
        user += f"Topic: {topic[:200]}\n"
    if question:
        user += f"The learner asked: {question[:500]}\n"
    user += f"\nThe explanation:\n<<<\n{(answer or '')[:3500]}\n>>>\n\nOutput the JSON now."
    try:
        raw = engine.chat_json(
            [{"role": "system", "content": DISTILL_SYSTEM_PROMPT}, {"role": "user", "content": user}],
            timeout_seconds=45, num_predict=400, temperature=0.2,
        )
    except Exception as exc:  # noqa: BLE001 - fall back to the first sentence
        logger.warning(f"cards.distill failed: {exc}")
        return fallback
    if not isinstance(raw, dict) or not str(raw.get("claim") or "").strip():
        return fallback
    claim = re.sub(r"\s+", " ", str(raw["claim"])).strip()[:300]
    if claim.endswith("?"):
        return fallback
    return {
        "claim": claim,
        "evidence": str(raw.get("evidence") or "").strip()[:1200] or fallback["evidence"],
        "concept": str(raw.get("concept") or topic or "").strip()[:80],
    }


def resolve_concept(text: str, *candidates: Optional[str]):
    """Best concept-graph node for a card: try each candidate text in order."""
    from .concept_graph import get_concept_graph

    graph = get_concept_graph()
    for cand in (*candidates, text):
        if cand and cand.strip():
            nid = graph.resolve(cand)
            if nid:
                node = graph.node(nid) or {}
                return nid, node.get("name", nid)
    return None, None
