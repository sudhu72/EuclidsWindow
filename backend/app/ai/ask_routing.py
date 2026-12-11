"""Ask: which model answers a question, by how hard it is.

By default Ask follows Settings → "Use the cloud model for" (one choice for
every question). With ``ask_routing`` set to "difficulty", Ask stays on the
local model but sends the questions it handles worst to the cloud model.
The rules come from the tutor model eval (Dec 11, qwen3:4b-instruct, 32
questions): its wrong answers were proofs and university-level derivations,
while everyday and school questions were mostly right. They are deliberately
simple, so what goes where is predictable and the eval can measure the trade.

Also here: the answer settings Ask's streaming tutor uses, shared with the
eval so it measures exactly what learners get.
"""
import re
from typing import Optional, Tuple

# num_predict was 1200 until Dec 11: the eval found long answers (proofs,
# worked examples) cut off mid-sentence at that cap. The context grows with it
# so the grounded prompt and a long answer both fit.
ASK_STREAM_OPTS = dict(num_predict=2000, num_ctx=8192, temperature=0.4)

HARD = re.compile(
    r"\b(prove|proof|proving|derive|derivation|show that|demonstrate that|rigorous(?:ly)?|"
    r"why does .{0,60}\b(?:always|never|at most|at least)\b)",
    re.I,
)


def decide(question: str, level: Optional[str], mode: Optional[str]) -> Tuple[Optional[str], str]:
    """(route, reason): route is "cloud" for a hard question when routing by
    difficulty, None to follow the feature setting as before."""
    if (mode or "off") != "difficulty":
        return None, ""
    m = HARD.search(question or "")
    if m:
        return "cloud", f"asks for a {'proof' if 'pro' in m.group(1).lower() else 'derivation or general argument'}"
    if (level or "").lower() == "college":
        return "cloud", "university level"
    return "local", "an everyday or school question"
