"""Question types and teaching methods for story-mode videos.

A video that tries to do everything ends up as a flash of shapes. Story mode
now commits, before the storyboard is written, to:

1. ONE question the video answers, labelled with a question type (what kind
   of answer counts: a mechanism, a proof, a concept, a procedure, a
   correction of a wrong belief, or a story of how an idea arose).
2. ONE teaching method (a "presenter" style) chosen from the question type,
   never blended inside a video. Each method carries its own storyboard rules
   that are appended to the planning prompt, so a proof is staged as a
   blackboard derivation and a mechanism as a small world you can watch run.

Classification is a cheap heuristic over the request (and the tutor's
explanation, if any), optionally refined by one small JSON call to the LLM.
The heuristic alone is always good enough to pick a sane style, so a failed
or slow LLM call never blocks a video.
"""

import json
import re
from typing import Optional

QUESTION_TYPES = {
    "proof": "why a statement must be true, step by step",
    "mechanism": "how something works or why a quantity behaves the way it does",
    "concept": "what an idea is, and what counts as an example of it",
    "procedure": "how to carry out a method and get an answer",
    "conceptual_change": "why a tempting belief is wrong and what replaces it",
    "narrative": "how an idea arose: who needed it, what they tried, what changed",
}

# Each method is one way of teaching, modelled on a recognisable kind of
# explainer. The "rules" block is appended to the storyboard system prompt.
METHODS = {
    "derivation": {
        "label": "Step-by-step derivation",
        "blurb": "a blackboard walk from what we know to what must follow",
        "rules": """\
Teaching method: STEP-BY-STEP DERIVATION (blackboard style).
- Act 1 states the claim concretely on a specific example, so the viewer can
  check it by eye before any symbols appear.
- Every later act adds exactly ONE step, and each step is shown as a visible
  change to the SAME picture (a length that moves, a region that is recoloured,
  a term that slides into place). The viewer must see WHY the step is allowed,
  not just that it was taken.
- Name the step in the narration ("because the two triangles share this angle...").
- The last act lands the general statement and points back at the example.
- Never skip a step the viewer could not fill in themselves at this level.""",
    },
    "simulation": {
        "label": "Small-world simulation",
        "blurb": "a tiny model world you watch run, then change",
        "rules": """\
Teaching method: SMALL-WORLD SIMULATION.
- Act 1 builds a tiny concrete world: a handful of objects (dots, coins,
  people, cells) with a simple rule, and runs the rule once so the viewer
  sees what happens.
- Each later act changes ONE thing (a number, a rule, a starting state) and
  runs the world again; the narration asks the viewer to predict first, then
  shows the outcome.
- The pattern that survives every change IS the idea; the aha act names it.
- Keep the same objects and colours in every act so changes are obvious.
- Symbols appear only in the final act, as a label for what was already seen.""",
    },
    "case": {
        "label": "Case-based reasoning",
        "blurb": "judge one case, change one thing, extract the principle",
        "rules": """\
Teaching method: CASE-BASED REASONING.
- Act 1 presents one specific case with the tempting answer most people give,
  shown as if it were right.
- Act 2 tests that answer on the case and shows exactly where it breaks (a
  count that does not match, a figure that does not close).
- Later acts vary ONE feature of the case at a time, asking "does the same
  thing happen now?", until the correct principle is forced.
- The aha act states the principle and immediately shows a non-example it
  rules out.
- Narration must name the wrong belief explicitly before replacing it.""",
    },
    "story": {
        "label": "Historical storytelling",
        "blurb": "a crossroads in history where someone needed this idea",
        "rules": """\
Teaching method: HISTORICAL STORYTELLING.
- Act 1 sets a time, a place and a person with a concrete problem they could
  not solve with what they had (a map, a ledger, a sky, a wall to measure).
- Each later act is a crossroads: what they tried, what went wrong, what they
  noticed. Show the attempt as a picture of the actual problem.
- The aha act is the moment the idea appears, drawn the way THEY would have
  drawn it.
- The final act connects the historical picture to the modern statement.
- Keep the story accurate; when details are uncertain, say "the story goes".""",
    },
    "procedure": {
        "label": "Worked method",
        "blurb": "one worked example, every step shown and checked",
        "rules": """\
Teaching method: WORKED METHOD.
- Act 1 shows the problem and the ANSWER you will reach, so the viewer knows
  where this is going.
- Each later act performs ONE step of the method on the same problem; the
  thing being operated on stays on screen and visibly changes.
- After each step, the narration says how to check it (plug back in, count
  again, compare sizes).
- The aha act names the one thing that makes the method work.
- The final act shows the finished answer and the check that it is right.""",
    },
}

# Which method fits which kind of question.
DEFAULT_METHOD = {
    "proof": "derivation",
    "mechanism": "simulation",
    "concept": "simulation",
    "procedure": "procedure",
    "conceptual_change": "case",
    "narrative": "story",
}

_PATTERNS = [
    ("narrative", r"\b(histor|who (discovered|invented|first)|origin of|how did .* (come|arise)|ancient|babylon\w*|euclid|archimedes|newton|gauss|euler)\b"),
    ("conceptual_change", r"\b(why (isn'?t|is not|can'?t|doesn'?t)|common mistake|misconception|but (isn'?t|surely)|0\.999|divide by zero|infinity minus|paradox|counterintuitive)\b"),
    ("proof", r"\b(prove|proof|show that|why (is|must|does) .* (true|hold|equal)|theorem|always true|necessarily)\b"),
    ("procedure", r"\b(how (do|can|to) (i|you|we)? ?(solve|find|compute|calculate|factor|simplify|convert|integrate|differentiate|divide|multiply)|steps? (to|for)|method for|algorithm|long division|complete the square)\b"),
    ("mechanism", r"\b(why does|how does|what happens (when|if|to)|how come|what makes|why do|mechanism)\b"),
    ("concept", r"\b(what is|what are|what does .* mean|define|definition|explain|intuition|meaning of)\b"),
]


def classify_heuristic(topic: str, context: str = "") -> str:
    """Pick a question type from wording alone; 'concept' when nothing matches."""
    text = f"{topic} {context[:400]}".lower()
    for qtype, pattern in _PATTERNS:
        if re.search(pattern, text):
            return qtype
    return "concept"


def method_for(question_type: str) -> str:
    return DEFAULT_METHOD.get(question_type, "simulation")


# Methods a model may pick for each question type. Small models like to
# answer "story" for anything; a historical narrative only fits a narrative
# question, and a proof is never a simulation.
ALLOWED_METHODS = {
    "proof": {"derivation"},
    "mechanism": {"simulation", "derivation"},
    "concept": {"simulation", "case", "derivation"},
    "procedure": {"procedure", "derivation"},
    "conceptual_change": {"case", "simulation"},
    "narrative": {"story"},
}


def normalize(question_type: Optional[str], method: Optional[str]) -> tuple[str, str]:
    """Clamp model output to known names; a method that does not fit the
    question type falls back to the type's default."""
    qtype = (question_type or "").strip().lower().replace("-", "_").replace(" ", "_")
    if qtype not in QUESTION_TYPES:
        qtype = "concept"
    m = (method or "").strip().lower()
    if m not in METHODS or m not in ALLOWED_METHODS[qtype]:
        m = method_for(qtype)
    return qtype, m


CLASSIFY_SYSTEM_PROMPT = """\
You classify a learner's maths request before an explainer video is planned.
Output ONLY a JSON object, no commentary, shaped exactly like:
{"question": "the ONE question this video will answer, as a full question under 16 words",
 "question_type": "proof | mechanism | concept | procedure | conceptual_change | narrative",
 "method": "derivation | simulation | case | procedure | story"}

Question types:
""" + "\n".join(f"- {k}: {v}" for k, v in QUESTION_TYPES.items()) + """

Methods (pick the one whose rule fits first):
- case: the learner holds a tempting wrong belief that must be named and broken.
- story: the answer depends on particular people, needs and moments in history.
- simulation: the answer emerges from watching a small rule run on a few objects.
- procedure: the learner needs to be able to carry out a method and check it.
- derivation: otherwise; the answer is a chain of steps that must each be justified.
Pick exactly one question. If the request bundles several, choose the one a
viewer must understand first.
"""


def classify(llm, topic: str, context: str = "", level_instruction: str = "") -> dict:
    """Return {question, question_type, method}; the heuristic fills any gap."""
    qtype = classify_heuristic(topic, context)
    result = {"question": "", "question_type": qtype, "method": method_for(qtype)}
    if llm is None or not getattr(llm, "is_available", lambda: False)():
        return result
    ctx = context.strip()[:1200]
    user = f"{level_instruction}Request: {topic}\n"
    if ctx:
        user += f"\nThe tutor's explanation, if that helps decide:\n<<<\n{ctx}\n>>>\n"
    user += f"\nA keyword scan suggests question_type = {qtype}; override it only if the wording clearly says otherwise.\nOutput the JSON now."
    try:
        raw = llm.chat(
            [{"role": "system", "content": CLASSIFY_SYSTEM_PROMPT}, {"role": "user", "content": user}],
            task="codegen", timeout_seconds=30, num_predict=200, temperature=0.1, json_format=True,
        )
    except Exception:  # noqa: BLE001 - the heuristic answer is already good enough
        return result
    match = re.search(r"\{.*\}", raw or "", re.DOTALL)
    if not match:
        return result
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return result
    if not isinstance(data, dict):
        return result
    q, m = normalize(data.get("question_type"), data.get("method"))
    question = str(data.get("question") or "").strip()
    if question and not question.endswith("?"):
        question += "?"
    return {"question": question[:160], "question_type": q, "method": m}
