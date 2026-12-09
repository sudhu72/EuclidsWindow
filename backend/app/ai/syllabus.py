"""Syllabus mode: a syllabus in the library becomes a structured, reviewable course.

Retrieval alone fetches passages; a syllabus is structure (units in order,
topics, learning objectives, what is in or out of scope). So a syllabus
document already in the library is read once into that structure:

  1. its text is cut into windows and windows with no heading cues are
     skipped (exam-format pages, sample questions);
  2. the model lists the units, topics, learning objectives and scope tags
     ("BC only", "not assessed") in each window, as JSON;
  3. the lists are merged by unit and topic number (or title), and each
     topic is mapped to concept-graph nodes.

The result is a draft for a person to review (rename, drop, remap, choose
which tags to exclude, e.g. "BC only" for AP Calculus AB). Once published it
is a learning path like the others, lessons on its topics are pitched to its
objectives, and a teacher can set it for a class. Syllabi live in
data/state/syllabi.json beside the database, not in the repository: the
documents they come from are usually someone else's copyright.
"""
from __future__ import annotations

import hashlib
import json
import re
import threading
import time
import uuid
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..logging_config import logger

CUES = re.compile(r"\b(unit|topic|chapter|module|week|learning (objective|outcome)|outcome|objective|section)\b|\b\d+\.\d+\b", re.I)
WINDOW = 6000
OVERLAP = 400

EXTRACT_SYSTEM = (
    "You read part of a course syllabus or course description and list its course structure. Return JSON only:\n"
    '{"items": [{"unit_number": "1", "unit_title": "...", "topic_number": "1.2", "topic_title": "...", '
    '"objectives": ["..."], "tags": ["..."]}]}\n'
    "Rules:\n"
    "- One item per topic (or per unit, if this part only names a unit). Use the numbers and titles exactly as "
    "written, joining titles broken across lines.\n"
    "- objectives: the learning objectives or outcomes stated for that topic, short, in the syllabus's words. Not the "
    "topic title again, and not general skills or practices listed for many topics.\n"
    "- tags: scope labels the text attaches to the topic, such as \"BC only\", \"optional\", \"not assessed\", "
    "\"higher tier\". Empty if none.\n"
    "- Skip exam instructions, sample questions, scoring guides and page furniture. If this part contains no course "
    "structure, return {\"items\": []}."
)


def _store_path() -> Path:
    base = Path(__file__).resolve().parents[2] / "data"
    state = base / "state"
    return (state if state.is_dir() else base) / "syllabi.json"


_lock = threading.Lock()
_jobs: Dict[str, Dict[str, Any]] = {}


def load_all() -> List[Dict[str, Any]]:
    try:
        return json.loads(_store_path().read_text())
    except (OSError, ValueError):
        return []


def _save_all(items: List[Dict[str, Any]]) -> None:
    path = _store_path()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, ensure_ascii=False, indent=1))
    tmp.replace(path)


def get(sid: str) -> Optional[Dict[str, Any]]:
    return next((s for s in load_all() if s["id"] == sid), None)


def save(syllabus: Dict[str, Any]) -> Dict[str, Any]:
    with _lock:
        items = [s for s in load_all() if s["id"] != syllabus["id"]]
        items.append(syllabus)
        _save_all(items)
    return syllabus


def delete(sid: str) -> bool:
    with _lock:
        items = load_all()
        keep = [s for s in items if s["id"] != sid]
        _save_all(keep)
        return len(keep) != len(items)


# ── reading the document ───────────────────────────────────────────────────
def document_text(source: str) -> str:
    from .library import get_library

    lib = get_library()
    res = lib._collection.get(where={"source": source}, include=["documents", "metadatas"])
    pairs = sorted(zip(res.get("metadatas") or [], res.get("documents") or []),
                   key=lambda x: ((x[0] or {}).get("page") or 0, (x[0] or {}).get("chunk") or 0))
    return "\n".join(d for _, d in pairs)


def windows(text: str) -> List[str]:
    out, i = [], 0
    while i < len(text):
        w = text[i:i + WINDOW]
        if len(CUES.findall(w)) >= 3:
            out.append(w)
        i += WINDOW - OVERLAP
    return out


def _num_key(s: str) -> tuple:
    """Natural order for "1.2" < "1.10" < "2", and words after numbers; every
    part is (kind, value) so numbers and words never compare directly."""
    return tuple((0, int(p), "") if p.isdigit() else (1, 0, p) for p in re.findall(r"\d+|[a-z]+", (s or "").lower()))


def merge(raw: List[dict]) -> List[Dict[str, Any]]:
    """Merge per-window items into units → topics, by number, else by title."""
    units: Dict[str, Dict[str, Any]] = {}
    for it in raw:
        un = str(it.get("unit_number") or "").strip()
        tn = str(it.get("topic_number") or "").strip()
        tt = re.sub(r"\s+", " ", str(it.get("topic_title") or "")).strip()
        ut = re.sub(r"\s+", " ", str(it.get("unit_title") or "")).strip()
        # A topic numbered 2.4 belongs to unit 2, whatever unit a window
        # (overlapping two units) labelled it with.
        if tn and "." in tn:
            un = tn.split(".")[0]
        ukey = un or ut.lower()
        if not ukey:
            continue
        u = units.setdefault(ukey, {"number": un, "title": ut, "topics": {}})
        if ut and (not u["title"] or len(ut) > len(u["title"])):
            u["title"] = ut
        if not (tn or tt):
            continue
        tkey = tn or tt.lower()
        t = u["topics"].setdefault(tkey, {"number": tn, "title": tt, "objectives": [], "tags": []})
        if tt and (not t["title"] or len(tt) > len(t["title"])):
            t["title"] = tt
        for o in it.get("objectives") or []:
            o = re.sub(r"\s+", " ", str(o)).strip()
            if o and o.lower() not in {x.lower() for x in t["objectives"]} and len(t["objectives"]) < 8:
                t["objectives"].append(o)
        for g in it.get("tags") or []:
            g = re.sub(r"\s+", " ", str(g)).strip().lower()
            if g and g not in t["tags"]:
                t["tags"].append(g)
    # Keep objectives that belong to their topic: drop a repeat of the title,
    # leading codes ("2.B", "LIM-1.A"), and any line shared by several topics
    # (general skills or practices, which a syllabus attaches everywhere).
    code = re.compile(r"^\s*(?:[A-Z]{2,4}-\d+(?:\.[A-Z])?(?:\.\d+)?|\d+\.[A-Z])\s+")
    norm = lambda o: re.sub(r"[^a-z0-9]+", " ", o.lower()).strip()
    every = [t for u in units.values() for t in u["topics"].values()]
    for t in every:
        t["objectives"] = [code.sub("", o).strip() for o in t["objectives"]]
    seen = Counter(norm(o) for t in every for o in dict.fromkeys(t["objectives"]))
    for t in every:
        kept, have = [], set()
        for o in t["objectives"]:
            n = norm(o)
            if not n or n == norm(t["title"]) or seen[n] >= 4 or n in have:
                continue
            have.add(n)
            kept.append(o)
        t["objectives"] = kept
    out = []
    for u in sorted(units.values(), key=lambda u: _num_key(u["number"] or u["title"])):
        topics = sorted(u["topics"].values(), key=lambda t: _num_key(t["number"] or t["title"]))
        out.append({"id": f"u{len(out) + 1}", "number": u["number"], "title": u["title"] or f"Unit {u['number']}",
                    "topics": [{"id": f"u{len(out) + 1}t{i + 1}", **t, "include": True} for i, t in enumerate(topics) if t["title"]]})
    return [u for u in out if u["topics"]]


def map_concepts(units: List[Dict[str, Any]]) -> None:
    """Each topic's concept: the node its title resolves to, else the one its objectives agree on."""
    from .concept_graph import get_concept_graph

    g = get_concept_graph()
    for u in units:
        for t in u["topics"]:
            votes = Counter()
            first = g.resolve(t["title"])
            if first:
                votes[first] += 3
            for o in t["objectives"]:
                n = g.resolve(o)
                if n:
                    votes[n] += 1
            if not votes and u["title"]:
                n = g.resolve(u["title"])
                if n:
                    votes[n] += 1
            t["concept"] = votes.most_common(1)[0][0] if votes else None


MAP_SYSTEM = (
    "You map course topics to concepts in a fixed list. For each topic give the id of the ONE concept in the list that "
    "the topic most directly teaches, or null if none fits. Prefer the specific concept (e.g. a chain-rule concept for "
    "'The Chain Rule') over a broad one, and never pick a concept that only shares a word (the product rule is "
    "calculus, not multiplication). Return JSON only: {\"map\": {\"<topic id>\": \"<concept id or null>\"}}"
)


def map_concepts_with_model(units: List[Dict[str, Any]], engine) -> None:
    """Let the model choose each topic's concept from the graph's own list, one
    call per unit; keyword matching (already set) stays as the fallback."""
    from .concept_graph import get_concept_graph

    nodes = get_concept_graph().to_dict()["nodes"]
    valid = {n["id"] for n in nodes}
    catalogue = "\n".join(f"{n['id']}: {n['name']}" for n in sorted(nodes, key=lambda n: n["id"]))
    for u in units:
        listing = "\n".join(f"{t['id']}: {t['number']} {t['title']}" + (f" — {'; '.join(t['objectives'][:2])}" if t["objectives"] else "")
                             for t in u["topics"])
        try:
            got = engine.chat_json(
                [{"role": "system", "content": MAP_SYSTEM},
                 {"role": "user", "content": f"CONCEPTS (id: name):\n{catalogue}\n\nUNIT: {u['title']}\nTOPICS (id: title):\n{listing}"}],
                task="polya", timeout_seconds=300, num_predict=4000, num_ctx=16384, temperature=0.1)
        except Exception as exc:  # noqa: BLE001 - keyword mapping stays
            logger.warning(f"syllabus map: unit {u['number']} failed ({exc})")
            continue
        m = (got or {}).get("map") if isinstance(got, dict) else None
        if not isinstance(m, dict):
            continue
        for t in u["topics"]:
            c = m.get(t["id"])
            if isinstance(c, str) and c in valid:
                t["concept"] = c


def extract(source: str, title: str, engine=None, on_progress=None) -> Dict[str, Any]:
    """Read a library document into a draft syllabus."""
    if engine is None:
        from .engine import LocalLLMEngine

        engine = LocalLLMEngine()
    text = document_text(source)
    if not text.strip():
        raise ValueError(f"No text for {source} in the library.")
    wins = windows(text)
    # What the model read is kept per window on disk, so a failure later (or a
    # rerun after a prompt change to merging) never repeats a 20-minute read.
    cache_path = _store_path().with_name("syllabus_cache.json")
    try:
        cache = json.loads(cache_path.read_text())
    except (OSError, ValueError):
        cache = {}
    raw: List[dict] = []
    for k, w in enumerate(wins):
        key = f"{source}::{hashlib.sha1(w.encode()).hexdigest()[:16]}"
        if key in cache:
            raw += cache[key]
            if on_progress:
                on_progress(k + 1, len(wins))
            continue
        try:
            got = engine.chat_json([{"role": "system", "content": EXTRACT_SYSTEM}, {"role": "user", "content": w}],
                                   task="polya", timeout_seconds=300, num_predict=6000, num_ctx=12288, temperature=0.1)
        except Exception as exc:  # noqa: BLE001 - one window failing leaves the rest
            logger.warning(f"syllabus extract: window {k} failed ({exc})")
            got = None
        if isinstance(got, dict):
            items = [i for i in got.get("items") or [] if isinstance(i, dict)]
            raw += items
            cache[key] = items
            try:
                cache_path.write_text(json.dumps(cache, ensure_ascii=False))
            except OSError as exc:
                logger.warning(f"syllabus extract: cache not saved ({exc})")
        if on_progress:
            on_progress(k + 1, len(wins))
    units = merge(raw)
    map_concepts(units)
    map_concepts_with_model(units, engine)
    tags = sorted({g for u in units for t in u["topics"] for g in t["tags"]})
    return {"id": uuid.uuid4().hex[:10], "title": title, "source": source, "units": units, "tags": tags,
            "exclude_tags": [], "published": False, "created": time.time()}


def start_job(source: str, title: str) -> str:
    """Extraction takes minutes for a long document: run it in the background."""
    jid = uuid.uuid4().hex[:8]
    _jobs[jid] = {"status": "running", "done": 0, "total": 0, "syllabus_id": None, "error": ""}

    def progress(done, total):
        _jobs[jid].update(done=done, total=total)

    def run():
        try:
            s = extract(source, title, on_progress=progress)
            save(s)
            _jobs[jid].update(status="done", syllabus_id=s["id"])
        except Exception as exc:  # noqa: BLE001
            logger.warning(f"syllabus extract failed: {exc}")
            _jobs[jid].update(status="error", error=str(exc))

    threading.Thread(target=run, daemon=True, name=f"syllabus-{jid}").start()
    return jid


def job(jid: str) -> Optional[Dict[str, Any]]:
    return _jobs.get(jid)


# ── using a published syllabus ─────────────────────────────────────────────
PRACTICE_BY_BRANCH = {
    "Calculus": "calculus", "Probability & Statistics": "statistics", "Algebra": "algebra", "Geometry": "numina_geometry",
    "Linear Algebra": "linear_algebra", "Number Theory": "number_theory", "Discrete Math": "discrete",
    "Trigonometry": "precalculus", "Arithmetic": "prealgebra", "Analysis": "lib_real_analysis",
    "Algebra & Topology": "graduate_core",
}


def in_scope(s: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Units with the topics that are included and not excluded by tag."""
    ex = set(s.get("exclude_tags") or [])
    out = []
    for u in s["units"]:
        topics = [t for t in u["topics"] if t.get("include", True) and not (set(t.get("tags") or []) & ex)]
        if topics:
            out.append({**u, "topics": topics})
    return out


def lesson_prompt(s: Dict[str, Any], unit: Dict[str, Any], topic: Dict[str, Any]) -> str:
    objs = "; ".join(topic.get("objectives") or [])[:600]
    return (f"Teach me {topic['title']} as in {s['title']} ({unit['title']}). "
            + (f"Cover these learning objectives: {objs}. " if objs else "")
            + "Stay within the syllabus's scope and use its notation.")


_PROMPT = re.compile(r"^\s*teach me (.+?) as in (.+?) \(", re.I | re.S)


def topic_for_text(text: str) -> Optional[str]:
    """The syllabus topic a lesson was asked from ("{sid}/{tid}"), recognised
    from lesson_prompt's wording, or None. Lets evidence from that lesson count
    for its own topic, not just for the concept many topics share."""
    m = _PROMPT.match(text or "")
    if not m:
        return None
    norm = lambda x: re.sub(r"\s+", " ", x).strip().lower()
    title, course = norm(m.group(1)), norm(m.group(2))
    for s in load_all():
        if not s.get("published") or norm(s["title"]) != course:
            continue
        for u in s["units"]:
            for t in u["topics"]:
                if norm(t["title"]) == title:
                    return f"{s['id']}/{t['id']}"
    return None


def topic_status(s: Dict[str, Any], events: List[Any]) -> Dict[str, str]:
    """Per in-scope topic id: its own status, from evidence tagged with that
    topic (see topic_for_text): solid/stale/shaky/weak/studied, or "none"."""
    from ..services.mastery import mastery

    out: Dict[str, str] = {}
    for u in in_scope(s):
        for t in u["topics"]:
            ref = f"syllabus:{s['id']}/{t['id']}"
            mine = [e for e in events if (e.source_ref or "").startswith(ref)]
            got = mastery(mine)
            # several concepts can carry the same topic's evidence: the topic is as good as its best-evidenced one
            best = max(got, key=lambda c: (c["checks"], c["mastery"] or 0), default=None)
            out[t["id"]] = best["status"] if best else "none"
    return out


def as_track(s: Dict[str, Any]) -> Dict[str, Any]:
    """A published syllabus as a learning-path track."""
    from .bridges import branch_of
    from .concept_graph import get_concept_graph

    g = get_concept_graph()
    stages = []
    for u in in_scope(s):
        items = []
        for t in u["topics"]:
            node = g.node(t["concept"]) if t.get("concept") else None
            branch = branch_of(node["name"], node.get("keywords")) if node else "Other"
            item = {"title": f"{t['number']} {t['title']}".strip(), "concept": t.get("concept") or "", "topic": t["id"],
                    "ask": lesson_prompt(s, u, t), "practice": PRACTICE_BY_BRANCH.get(branch, "mixed")}
            items.append(item)
        stages.append({"title": f"{('Unit ' + u['number'] + ': ') if u['number'] else ''}{u['title']}", "items": items})
    return {"id": f"syllabus:{s['id']}", "title": s["title"], "level": "teen",
            "blurb": f"Follows {s['title']} unit by unit, from the syllabus document in your library.", "stages": stages}


def coverage(s: Dict[str, Any], events: List[Any]) -> List[Dict[str, Any]]:
    """Per unit: how many in-scope topics a learner has solid (and studied),
    each judged by that topic's own evidence, so one solid concept shared by
    ten topics counts once, not ten times."""
    st = topic_status(s, events)
    out = []
    for u in in_scope(s):
        ids = [t["id"] for t in u["topics"]]
        out.append({"unit": u["title"], "number": u["number"], "topics": len(ids),
                    "solid": sum(1 for i in ids if st[i] in ("solid", "stale")),
                    "studied": sum(1 for i in ids if st[i] != "none")})
    return out
