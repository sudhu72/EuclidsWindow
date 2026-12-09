"""Practice written for a syllabus topic.

A topic's learning objectives say what a learner must be able to do; this
writes problems that assess exactly that, grounded in the library (the
syllabus document's own passage on the topic and any textbook covering it),
and keeps one only when an independent solve reaches the same answer, as
library-written problems are checked. Graded answers count for the topic
itself (see mastery.record's syllabus tag), so practice moves syllabus
coverage, not only the concept the topic shares with others.

Problems are banked per topic (data/state/syllabus_practice.json): served at
once when one is unseen, written on demand otherwise, and topped up in the
background. An administrator can prepare a whole syllabus in advance.
"""
import json
import re
import threading
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from ..logging_config import logger
from . import syllabus as sy

WRITE_SYSTEM = (
    "You write practice problems for a course that follows a syllabus. Write ONE new problem that assesses the "
    "learning objectives given, for the topic given, at the level and in the notation of that course. Rules:\n"
    "- Stay inside the topic: no technique from a later topic, and nothing the syllabus excludes.\n"
    "- Self-contained: every number needed is in the problem; no figures, tables to look up, or earlier parts.\n"
    "- One question with ONE final answer that is a number or a short exact expression (e.g. 3/8, 2*sqrt(5), "
    "e^2 - 1). No proofs, no multi-part questions, no answers in words.\n"
    "- Write a new problem: never copy an exercise or exam question from the passages; change numbers, setting and wording.\n"
    'Return JSON only: {"problem": "...", "answer": "...", "solution": "worked solution, step by step", '
    '"objective": "which objective it assesses"}. Use LaTeX in $...$ for maths.'
)
SOLVE_SYSTEM = (
    "Solve the problem carefully, step by step, checking each step. Return JSON only: "
    '{"working": "...", "answer": "the final answer as a number or short exact expression"}'
)
BANK_MAX = 4000
STOCK_LOW = 2


def _bank_path() -> Path:
    return sy._store_path().with_name("syllabus_practice.json")


def _maths(text: str) -> str:
    """A problem's mathematics with the wording and LaTeX spacing stripped, for spotting repeats."""
    t = re.sub(r"\\(displaystyle|left|right|[,;:! ]|quad)", "", text)
    t = re.sub(r"\\[\[\]()]", "", t)
    t = re.sub(r"\b[A-Za-z]{3,}\b", "", t)  # words, not variable names or \frac-style commands' remains
    return re.sub(r"[\s{}$]", "", t)


def is_repeat(text: str, others: List[str]) -> bool:
    from difflib import SequenceMatcher

    m = _maths(text)
    return any(SequenceMatcher(None, m, _maths(o)).ratio() > 0.85 for o in others)


def _find(sid: str, tid: str) -> Optional[Tuple[Dict[str, Any], Dict[str, Any], Dict[str, Any]]]:
    s = sy.get(sid)
    if not s:
        return None
    for u in s["units"]:
        for t in u["topics"]:
            if t["id"] == tid:
                return s, u, t
    return None


class SyllabusProblems:
    def __init__(self, engine=None) -> None:
        self._engine = engine
        self._lock = threading.Lock()
        self._filling: set = set()
        self._bank: List[Dict[str, Any]] = []
        self._mtime = -1.0
        self._refresh()

    def _refresh(self) -> None:
        """Re-read the bank when the file changed (another process may have written to it)."""
        try:
            m = _bank_path().stat().st_mtime
            if m != self._mtime:
                disk = json.loads(_bank_path().read_text())
                mine = {p["id"] for p in disk}
                self._bank = disk + [p for p in self._bank if p["id"] not in mine]
                self._mtime = m
        except (OSError, ValueError):
            pass

    def _eng(self):
        if self._engine is None:
            from .engine import LocalLLMEngine

            self._engine = LocalLLMEngine()
        return self._engine

    # ------------------------------------------------------------------
    def for_topic(self, sid: str, tid: str) -> List[Dict[str, Any]]:
        self._refresh()
        return [p for p in self._bank if p["syllabus_ref"] == f"{sid}/{tid}"]

    def get(self, problem_id: str) -> Optional[Dict[str, Any]]:
        self._refresh()
        return next((dict(p) for p in self._bank if p["id"] == problem_id), None)

    def next(self, sid: str, tid: str, exclude: set, top_up: bool = True) -> Optional[Dict[str, Any]]:
        """An unseen problem for the topic: from the bank at once, else written now."""
        fresh = [p for p in self.for_topic(sid, tid) if p["id"] not in exclude]
        if top_up and len(fresh) < STOCK_LOW + 1:
            self._top_up(sid, tid)
        if fresh:
            return dict(fresh[0])
        for _ in range(2):  # a write can be discarded by the check; try once more
            made = self.write(sid, tid)
            if made:
                return made
        return None

    def _top_up(self, sid: str, tid: str, n: int = 2) -> None:
        key = f"{sid}/{tid}"
        with self._lock:
            if key in self._filling:
                return
            self._filling.add(key)

        def run():
            try:
                for _ in range(n):
                    self.write(sid, tid)
            finally:
                with self._lock:
                    self._filling.discard(key)

        threading.Thread(target=run, daemon=True, name=f"syllabus-practice-{key}").start()

    # ------------------------------------------------------------------
    def _grounding(self, s: Dict[str, Any], t: Dict[str, Any]) -> str:
        """The syllabus's own passage on the topic, and a textbook passage on it."""
        from .library import get_library

        lib = get_library()
        query = f"{t['title']}. {' '.join(t.get('objectives') or [])}"[:400]
        parts: List[str] = []
        try:
            own = lib.search(query, k=2, where={"source": s["source"]})
            other = [h for h in lib.search(f"{t['title']} example exercise", k=6)
                     if h.get("source") != s["source"] and (h.get("distance") is None or h["distance"] < 0.8)]
            for h in (own[:1] + other[:1]):
                parts.append(str(h.get("text") or "")[:1400])
        except Exception as exc:  # noqa: BLE001 - grounding is a help, not a requirement
            logger.info(f"syllabus practice: no grounding ({exc})")
        return "\n---\n".join(p for p in parts if p.strip())

    def write(self, sid: str, tid: str) -> Optional[Dict[str, Any]]:
        """Write, double-solve and bank one problem for the topic; None if it didn't survive."""
        from .practice import check_answer

        found = _find(sid, tid)
        engine = self._eng()
        if not found or not engine.is_available():
            return None
        s, u, t = found
        objectives = t.get("objectives") or [t["title"]]
        brief = (f"COURSE: {s['title']}\nUNIT: {u['number']} {u['title']}\nTOPIC: {t['number']} {t['title']}\n"
                 f"LEARNING OBJECTIVES:\n" + "\n".join(f"- {o}" for o in objectives))
        have = [p["text"] for p in self.for_topic(sid, tid)]
        if have:
            brief += ("\n\nALREADY WRITTEN for this topic; write one that is clearly different (another function, "
                      "setting or form of the skill):\n" + "\n".join(f"- {h[:200]}" for h in have[-6:]))
        grounding = self._grounding(s, t)
        if grounding:
            brief += f"\n\nPASSAGES (for scope and notation only):\n{grounding}"
        try:
            made = engine.chat_json(
                [{"role": "system", "content": WRITE_SYSTEM}, {"role": "user", "content": brief}],
                task="polya", timeout_seconds=180, num_predict=2500, num_ctx=8192, temperature=0.7,
            )
            if not (isinstance(made, dict) and made.get("problem") and made.get("answer")):
                return None
            if re.search(r"\b(show|prove|verify|demonstrate|justify) that\b", str(made["problem"]), re.I):
                logger.info("syllabus practice: discarded a proof question")
                return None
            if is_repeat(str(made["problem"]), have):
                logger.info("syllabus practice: discarded a repeat of a problem already written")
                return None
            solved = engine.chat_json(
                [{"role": "system", "content": SOLVE_SYSTEM}, {"role": "user", "content": str(made["problem"])}],
                task="polya", timeout_seconds=180, num_predict=2500, num_ctx=4096, temperature=0.1,
            )
        except Exception as exc:  # noqa: BLE001 - a failed write is simply not banked
            logger.warning(f"syllabus practice: write failed ({exc})")
            return None
        second = str((solved or {}).get("answer") or "") if isinstance(solved, dict) else ""
        if check_answer(second, str(made["answer"])) is not True:
            logger.info(f"syllabus practice: discarded ({made['answer']!r} vs independent {second!r})")
            return None
        name = f"{t['number']} {t['title']}".strip()
        problem = {
            "id": f"syl/{sid}/{tid}/{uuid.uuid4().hex[:8]}",
            "syllabus_ref": f"{sid}/{tid}",
            "source": "syllabus",
            "source_label": f"Written for {s['title']}, topic {name}",
            "source_url": "",
            "subject": f"{s['title']} · {name}"[:120],
            "difficulty": "",
            "text": str(made["problem"]).strip()[:1500],
            "answer": str(made["answer"]).strip()[:120],
            "solution": str(made.get("solution") or "").strip()[:4000],
            "objective": str(made.get("objective") or "").strip()[:300],
            "note": f"This assesses: {str(made.get('objective') or objectives[0]).strip()[:240]}",
            "concept": t.get("concept") or "",
        }
        with self._lock:
            self._refresh()  # merge what another process wrote, so nothing is lost
            self._bank.append(problem)
            self._bank = self._bank[-BANK_MAX:]
            try:
                path = _bank_path()
                tmp = path.with_suffix(f".{uuid.uuid4().hex[:6]}.tmp")
                tmp.write_text(json.dumps(self._bank, ensure_ascii=False))
                tmp.replace(path)
                self._mtime = path.stat().st_mtime
            except OSError as exc:
                logger.warning(f"syllabus practice: could not save the bank ({exc})")
        return dict(problem)


_instance: Optional[SyllabusProblems] = None


def get_syllabus_problems() -> SyllabusProblems:
    global _instance
    if _instance is None:
        _instance = SyllabusProblems()
    return _instance


def next_topic(s: Dict[str, Any], status: Dict[str, str], recent: List[str]) -> Optional[str]:
    """The topic to practise: the one the learner was just on, until it is
    solid; then the first in-scope topic that isn't."""
    order = [t["id"] for u in sy.in_scope(s) for t in u["topics"]]
    for pid in recent:  # most recent first
        m = re.match(rf"syl/{re.escape(s['id'])}/([^/]+)/", pid)
        if m and m.group(1) in order and status.get(m.group(1)) not in ("solid", "stale"):
            return m.group(1)
    return next((tid for tid in order if status.get(tid) not in ("solid", "stale")), order[0] if order else None)


# ── preparing a whole syllabus in advance (an administrator's job) ──────────
_jobs: Dict[str, Dict[str, Any]] = {}


def start_prepare(sid: str, per_topic: int = 2) -> str:
    s = sy.get(sid)
    if not s:
        raise ValueError("No such syllabus")
    jid = uuid.uuid4().hex[:10]
    todo = [(t["id"], f"{t['number']} {t['title']}") for u in sy.in_scope(s) for t in u["topics"]]
    _jobs[jid] = {"status": "running", "done": 0, "total": len(todo), "written": 0, "topic": ""}
    bank = get_syllabus_problems()

    def run():
        try:
            for k, (tid, name) in enumerate(todo):
                _jobs[jid]["topic"] = name
                have = len(bank.for_topic(sid, tid))
                for _ in range(max(0, per_topic - have)):
                    if bank.write(sid, tid):
                        _jobs[jid]["written"] += 1
                _jobs[jid]["done"] = k + 1
            _jobs[jid]["status"] = "done"
        except Exception as exc:  # noqa: BLE001
            logger.warning(f"syllabus practice: preparing failed ({exc})")
            _jobs[jid].update(status="error", error=str(exc))

    threading.Thread(target=run, daemon=True, name=f"syllabus-prepare-{sid}").start()
    return jid


def prepare_job(jid: str) -> Optional[Dict[str, Any]]:
    return _jobs.get(jid)
