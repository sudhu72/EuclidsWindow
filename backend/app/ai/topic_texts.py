"""Write the curated explanations that some topics in demo_topics.json lack.

Most curated topics carry a general explanation (response_text) and one per
learner level (kids, teen, college, adult). Topics added later for routing
have only a name and keywords, so Ask fell back to writing an answer on the
spot. This fills them once, offline, in the house style: Claude writes the
five texts, and a second model checks each for mathematical errors and either
keeps it or returns a corrected version. Drafts go to a state file; ``merge``
copies them into demo_topics.json.

    python -m app.ai.topic_texts write  data/state/topic_texts_draft.json
    python -m app.ai.topic_texts merge  data/state/topic_texts_draft.json
"""
import json
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, Optional

from .applications import CHECK_MODEL, _claude, _json
from .concept_graph import get_concept_graph

TOPICS = Path(__file__).resolve().parent.parent.parent / "data" / "demo_topics.json"
KEYS = ("response_text", "kids_content", "teen_content", "college_content", "adult_content")

STYLE_TOPIC = "non_euclidean_geometry"

WRITE_PROMPT = """You are writing a maths tutor's curated explanation of one topic, in five versions.

Topic: {name} (id: {id})
Search keywords that lead here: {keywords}
Related topics in the tutor: {related}

Write in Markdown, about 900-1300 characters each, in the house style shown by this example of the same field for another topic:
--- example (teen_content) ---
{example}
--- end example ---

The five versions:
- "response_text": the general explanation. Start with "**In plain English**:" and one sentence; then the core idea, a short worked example, and where it leads.
- "kids_content": for about age 8-11. A friendly bold title with one emoji, short sentences, a hands-on example with small whole numbers, no jargon.
- "teen_content": for secondary school. A bold title, the definition, a worked example, a common mistake, and why it matters.
- "college_content": for university. Precise definitions and notation (inline LaTeX as $...$), a statement of the key theorem with a proof sketch or the idea of the proof, and connections.
- "adult_content": for an adult returning to maths. Intuition first, then the method, then one or two real uses.

Every number, formula, date and attribution must be correct; leave out any detail you are not certain of. Do not invent quotations.
Answer only with JSON: {{"response_text": "...", "kids_content": "...", "teen_content": "...", "college_content": "...", "adult_content": "..."}}"""

CHECK_PROMPT = """Check these five explanations of "{name}" from a maths tutor for mathematical and factual errors: wrong formulas,
wrong arithmetic in examples, false history or attributions, or statements that would mislead a learner at that level.
Work each example yourself.

{texts}

Answer only with JSON: {{"ok": true}} if all five are correct, or
{{"ok": false, "fixes": {{"<field>": "the full corrected text of that field"}}, "reasons": ["short"]}} correcting only the faulty fields."""


def _missing() -> list:
    return [t for t in json.loads(TOPICS.read_text())["topics"] if not t.get("response_text")]


def write(out: Path, workers: int = 6) -> None:
    chat, model = _claude()
    topics = json.loads(TOPICS.read_text())["topics"]
    example = next(t for t in topics if t["id"] == STYLE_TOPIC)["teen_content"]
    graph = get_concept_graph()
    done: Dict[str, Any] = json.loads(out.read_text()) if out.exists() else {}
    todo = [t for t in _missing() if t["id"] not in done]
    print(f"{len(done)} done, {len(todo)} to write with {model}, checked by {CHECK_MODEL}", flush=True)
    lock = threading.Lock()

    def one(t: Dict[str, Any]) -> None:
        related = ", ".join(graph.node(i)["name"] for i in sorted(graph.neighbors(t["id"], 1)) if graph.node(i)) or "(none)"
        for attempt in range(2):
            texts = _json(chat(WRITE_PROMPT.format(name=t["name"], id=t["id"], keywords=", ".join(t.get("keywords", [])[:12]),
                                                   related=related, example=example), 16000))
            if texts and all(isinstance(texts.get(k), str) and len(texts[k]) > 300 for k in KEYS):
                break
            print(f"  {t['id']}: attempt {attempt + 1} gave no usable texts", flush=True)
        else:
            return
        texts = {k: texts[k].strip() for k in KEYS}
        check = _json(chat(CHECK_PROMPT.format(name=t["name"], texts=json.dumps(texts, ensure_ascii=False, indent=1)), 16000, checker=True))
        if check is None:
            print(f"  {t['id']}: the checker gave no verdict; not saved", flush=True)
            return
        fixed = []
        if not check.get("ok"):
            for k, v in (check.get("fixes") or {}).items():
                if k in KEYS and isinstance(v, str) and len(v) > 300:
                    texts[k] = v.strip()
                    fixed.append(k)
        with lock:
            done[t["id"]] = {"texts": texts, "fixed": fixed, "reasons": check.get("reasons", [])}
            tmp = out.with_suffix(".tmp")
            tmp.write_text(json.dumps(done, ensure_ascii=False, indent=1))
            tmp.replace(out)
            print(f"  {t['id']}: written{' (fixed ' + ', '.join(fixed) + ')' if fixed else ''} [{len(done)}]", flush=True)

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(one, todo))


def merge(draft: Path, target: Optional[Path] = None) -> int:
    """Copy drafted texts into demo_topics.json, only into topics still without them."""
    target = target or TOPICS
    data = json.loads(target.read_text())
    texts = json.loads(draft.read_text())
    n = 0
    for t in data["topics"]:
        d = texts.get(t["id"])
        if d and not t.get("response_text"):
            t.update(d["texts"])
            n += 1
    target.write_text(json.dumps(data, indent=2) + "\n")
    return n


if __name__ == "__main__":
    cmd, path = sys.argv[1], Path(sys.argv[2])
    if cmd == "write":
        write(path)
    elif cmd == "merge":
        print(f"merged {merge(path, Path(sys.argv[3]) if len(sys.argv) > 3 else None)} topics")
