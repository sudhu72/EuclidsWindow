"""Where each idea is used: real applications of every concept in the graph.

data/applications.json holds, per concept-graph node, four to six uses, each
with the field it belongs to, what the maths does there (for a general
reader, a child, and a university student), a short problem to try, and the
concepts it connects to. A node that is not a mathematical idea (a study plan,
an engineering checklist) is marked ``skip`` and shows nothing.

The file is written once, offline, by ``python -m app.ai.applications``:
Claude writes each node's uses, then a second, separate call checks every use
for accuracy and either keeps it, corrects it, or drops it. Only checked uses
are saved. The run resumes where it stopped, so an interrupted run costs
nothing twice.
"""
import json
import logging
import re
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

from .concept_graph import get_concept_graph

logger = logging.getLogger(__name__)

DATA = Path(__file__).resolve().parent.parent.parent / "data" / "applications.json"

FIELDS = [
    "Engineering & building",
    "Physics & space",
    "Computing & AI",
    "Medicine & biology",
    "Money & economics",
    "Maps & navigation",
    "Art, music & design",
    "Earth & environment",
    "Society & reasoning",
    "Games & sport",
    "Everyday life",
]

_cache: Dict[str, Any] = {"mtime": None, "data": {}}
_lock = threading.Lock()


def load() -> Dict[str, Dict[str, Any]]:
    """All nodes' uses, re-read when the file changes."""
    try:
        mtime = DATA.stat().st_mtime
    except OSError:
        return {}
    with _lock:
        if _cache["mtime"] != mtime:
            _cache["data"] = json.loads(DATA.read_text()).get("concepts", {})
            _cache["mtime"] = mtime
        return _cache["data"]


def uses_for(concept: str) -> Optional[Dict[str, Any]]:
    """The uses of one concept (by id, name or alias), or None."""
    data = load()
    entry = data.get(concept)
    if entry is None:
        nid = get_concept_graph().resolve(concept)
        entry = data.get(nid) if nid else None
    if not entry or entry.get("skip") or not entry.get("uses"):
        return None
    return entry


def by_field() -> List[Dict[str, Any]]:
    """Every use, grouped by field, for browsing from an interest."""
    groups: Dict[str, List[Dict[str, Any]]] = {f: [] for f in FIELDS}
    for cid, entry in load().items():
        if entry.get("skip"):
            continue
        for i, u in enumerate(entry.get("uses", [])):
            groups.setdefault(u["field"], []).append(
                {"concept_id": cid, "concept": entry["name"], "index": i, "title": u["title"], "what": u["what"]}
            )
    # Uses of central ideas (most connected in the graph) first, so a field opens on
    # Pythagoras and probability rather than on an advanced corner of machine learning.
    graph = get_concept_graph()
    degree = {cid: len(graph.neighbors(cid, 1)) for cid in load()}
    return [{"field": f, "uses": sorted(us, key=lambda u: (-degree.get(u["concept_id"], 0), u["title"].lower()))}
            for f, us in groups.items() if us]


# A question about where an idea is used, rather than what it is.
_USES_Q = re.compile(
    r"\bwhere\b.{0,60}\b(used|use|uses|applied|apply|found|appear|appears|come up|comes up)\b"
    r"|\b(applications?|real[- ]world|real life|in everyday life|in practice|in industry)\b"
    r"|\bwhat\b.{0,40}\b(used for|useful for|good for)\b|\bwhy\b.{0,30}\b(useful|matter|learn)\b",
    re.I,
)


def is_uses_question(question: str) -> bool:
    return bool(_USES_Q.search(question or ""))


def context_for(question: str, focus: str = "") -> str:
    """For a question about where an idea is used: its checked uses, as a
    grounding block for the tutor's prompt. '' otherwise."""
    if not is_uses_question(question):
        return ""
    graph = get_concept_graph()
    nid = (graph.resolve(focus) if focus else None) or graph.resolve(question)
    entry = uses_for(nid) if nid else None
    if not entry:
        return ""
    lines = [f"Checked real-world uses of {entry['name']}. The learner is asking where it is used, so these uses are the "
             f"answer: after at most two sentences recalling what {entry['name']} is, give every use below its own short section of two or three sentences, "
             f"saying what the mathematics does there. Do not add uses with specific facts, names or numbers that are not here."]
    lines += [f"- {u['title']} ({u['field']}): {u['what']}" for u in entry["uses"]]
    return "\n".join(lines)


def uses_answer(concept: str, level: str = "teen") -> str:
    """The answer to "where is X used?", written straight from X's checked uses at
    the learner's level: instant, free, and only what has been checked. '' when
    X has no uses."""
    entry = uses_for(concept)
    if not entry:
        return ""
    kids = (level or "").lower() == "kids"
    deep = (level or "").lower() in ("college", "adult")
    parts = [f"## Where {entry['name']} is used", ""]
    for u in entry["uses"]:
        parts += [f"### {u['title']}", f"*{u['field']}*", "", u["kids"] if kids else u["what"], ""]
        if deep:
            parts += [u["deeper"], ""]
        parts += [f"**Try it:** {u['try']['question']}", "", f"> **Answer:** {u['try']['answer']}", ""]
    parts.append("*Every idea in the app has a page like this: Explore → Where maths is used.*")
    return "\n".join(parts)


# --- writing the file (offline) ----------------------------------------------

WRITE_PROMPT = """You are writing the "Where it's used" section of a maths tutor's page on one concept.

Concept: {name} (id: {id}, branch: {branch})
What the tutor already says about it: {about}
Concepts it is linked to in the tutor's map (use these ids in "related"): {related}

If this is not a mathematical idea (for example a study plan, a career roadmap, or a software engineering practice with no
mathematics of its own), answer exactly {{"skip": true}}.

Otherwise give 4 to 6 real, well-established uses of THIS concept, across different fields where possible. Prefer uses
where the concept does real work (Google's PageRank is an eigenvector; GPS solves distance equations), not loose
analogies. Include at least one use from everyday life or society if an honest one exists. Never invent products,
statistics, dates or people; if unsure of a detail, leave it out.

Answer only with JSON:
{{"uses": [{{
  "field": one of {fields},
  "title": "short title, at most 8 words",
  "what": "2-3 plain sentences: the problem there, and exactly what this concept does to solve it",
  "kids": "one sentence a 9-year-old understands",
  "deeper": "1-2 sentences for a university student, naming the precise mathematics; inline LaTeX as $...$",
  "try": {{"question": "a short problem in that setting, solvable by hand in a few minutes", "answer": "the answer with a one-line working"}},
  "related": ["ids from the list above that this use also relies on, at most 3"]
}}]}}"""

CHECK_PROMPT = """You are checking the accuracy of a maths tutor's list of real-world uses of "{name}".

{uses}

For each use, in order, decide:
- "keep" if it is accurate: the concept genuinely does that job there, and every fact, number and the "try" answer is correct;
- "fix" if a fact or the answer is wrong but the use itself is real; give the corrected use in full, same JSON shape;
- "drop" if the use is not real, is only a loose analogy, or cannot be checked.
Work each "try" problem yourself before judging its answer.

Answer only with JSON: {{"verdicts": [{{"verdict": "keep" | "fix" | "drop", "reason": "short", "use": {{...only when fix...}}}}]}}"""

# A different model checks the writer's work: an independent reader, at half the price.
CHECK_MODEL = "claude-sonnet-5-5"

_REQUIRED = ("field", "title", "what", "kids", "deeper", "try")


def _json(text: Optional[str]) -> Optional[Dict[str, Any]]:
    if not text:
        return None
    m = re.search(r"\{.*\}", text, re.S)
    try:
        return json.loads(m.group(0)) if m else None
    except json.JSONDecodeError:
        return None


def _valid(u: Any, ids: set) -> Optional[Dict[str, Any]]:
    """A use with every field present and sane, its related ids pruned, or None."""
    if not isinstance(u, dict) or not all(u.get(k) for k in _REQUIRED):
        return None
    t = u["try"]
    if not isinstance(t, dict) or not t.get("question") or not t.get("answer"):
        return None
    field = u["field"] if u["field"] in FIELDS else "Everyday life"
    return {
        "field": field,
        "title": str(u["title"]).strip(),
        "what": str(u["what"]).strip(),
        "kids": str(u["kids"]).strip(),
        "deeper": str(u["deeper"]).strip(),
        "try": {"question": str(t["question"]).strip(), "answer": str(t["answer"]).strip()},
        "related": [r for r in (u.get("related") or []) if r in ids][:3],
    }


@lru_cache(maxsize=1)
def _topics() -> Dict[str, Dict[str, Any]]:
    from ..content import TopicCatalog

    return {t["id"]: t for t in TopicCatalog()._topics}


def _about(node: Dict[str, Any]) -> str:
    text = _topics().get(node["id"], {}).get("response_text") or ""
    text = re.sub(r"\s+", " ", re.sub(r"[*#>`]", "", text)).strip()
    return text[:500] or "(no description yet)"


def _write_one(node: Dict[str, Any], graph, chat) -> Dict[str, Any]:
    from .bridges import branch_of

    ids = set(graph.neighbors(node["id"], 1)) | {node["id"]}
    related = ", ".join(f"{i} ({graph.node(i)['name']})" for i in sorted(ids - {node["id"]})) or "(none)"
    prompt = WRITE_PROMPT.format(
        name=node["name"], id=node["id"], branch=branch_of(node["name"], node.get("keywords")),
        about=_about(node), related=related, fields=json.dumps(FIELDS),
    )
    draft = _json(chat(prompt, 16000))
    if draft is None:
        raise RuntimeError("no JSON from the writer")
    if draft.get("skip"):
        return {"name": node["name"], "skip": True, "uses": []}
    uses = [v for v in (_valid(u, ids) for u in draft.get("uses", [])) if v]
    if not uses:
        raise RuntimeError("the writer gave no usable uses")
    check = _json(chat(CHECK_PROMPT.format(name=node["name"], uses=json.dumps(uses, ensure_ascii=False, indent=1)), 16000, checker=True))
    verdicts = (check or {}).get("verdicts")
    if not isinstance(verdicts, list) or len(verdicts) != len(uses):
        raise RuntimeError("the checker's verdicts don't line up with the uses")
    kept, dropped = [], []
    for u, v in zip(uses, verdicts):
        verdict = (v or {}).get("verdict")
        if verdict == "keep":
            kept.append(u)
        elif verdict == "fix" and _valid(v.get("use"), ids):
            kept.append(_valid(v["use"], ids))
        else:
            dropped.append({"title": u["title"], "reason": (v or {}).get("reason", "")})
    return {"name": node["name"], "uses": kept, "dropped": dropped}


def _claude():
    """A chat function on the configured Anthropic model, counted as background writing."""
    from ..settings_store import SettingsStore
    from . import cloud_usage
    from .providers import CLOUD_PROVIDERS, cloud_chat, resolve_cloud_model

    s = SettingsStore().get_effective_settings()
    key = s.get(CLOUD_PROVIDERS["anthropic"]["key_setting"])
    if not key:
        sys.exit("No Anthropic API key is set (Settings → cloud model).")
    model = resolve_cloud_model("anthropic", s.get("cloud_llm_model") if s.get("llm_provider") == "anthropic" else None)
    cloud_usage.current_feature.set("background")

    def chat(prompt: str, max_tokens: int, checker: bool = False) -> Optional[str]:
        cloud_usage.current_feature.set("background")
        return cloud_chat("anthropic", CHECK_MODEL if checker else model, key, [{"role": "user", "content": prompt}],
                          json_mode=True, max_tokens=max_tokens, timeout_seconds=300)
    return chat, model


def generate(out: Path, workers: int = 6, only: Optional[List[str]] = None) -> None:
    graph = get_concept_graph()
    chat, model = _claude()
    done: Dict[str, Any] = json.loads(out.read_text()).get("concepts", {}) if out.exists() else {}
    todo = [n for n in (graph.node(n["id"]) for n in sorted(graph.to_dict()["nodes"], key=lambda n: n["id"])) if n and n["id"] not in done]
    if only:
        todo = [n for n in todo if n["id"] in only]
    print(f"{len(done)} done, {len(todo)} to write with {model}", flush=True)
    save_lock = threading.Lock()

    def one(node):
        for attempt in range(2):
            try:
                entry = _write_one(node, graph, chat)
                break
            except Exception as exc:  # noqa: BLE001 - one bad node must not stop the run
                print(f"  {node['id']}: attempt {attempt + 1} failed: {exc}", flush=True)
        else:
            return
        with save_lock:
            done[node["id"]] = entry
            tmp = out.with_suffix(".tmp")
            tmp.write_text(json.dumps({"model": model, "concepts": done}, ensure_ascii=False, indent=1))
            tmp.replace(out)
            print(f"  {node['id']}: {'skip' if entry.get('skip') else len(entry['uses'])} "
                  f"({len(entry.get('dropped', []))} dropped) [{len(done)}]", flush=True)

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(one, todo))


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else DATA
    generate(target, only=sys.argv[2].split(",") if len(sys.argv) > 2 else None)
