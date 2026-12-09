"""Practice: a continuous stream of real problems, solved with a fixed grid.

Every problem is broken into the same four boxes before any calculation:

    want    — the exact target quantity or decision
    have    — every given number, rule and condition, with units
    plan    — the bridge (formula, law, schema) from Have to Want
    execute — carry it out, state the answer, and verify it

(Pólya's loop: Understand = Want + Have, Plan, Execute, Look back = the
verify line inside Execute.) Doing it on every problem, even easy ones, is
what turns the grid into a habit.

Problems come from open datasets on the web through the Hugging Face
datasets-server API — GSM8K word problems, the MATH competition set by
subject and level, and calculus, probability and statistics from
NuminaMath-1.5 (Apache-2.0; human-written problems only) — each with a
reference solution. Problems written from the learner's own reference
library come from ./library_problems. The solution is never
sent to the browser before the learner submits; it grounds the tutor's
review and the deterministic answer check. A small built-in set keeps the
tab working offline.
"""
from __future__ import annotations

import json
import random
import re
import textwrap
import threading
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from ..logging_config import logger
from .prompts import LEVEL_INSTRUCTIONS

AREAS = ("want", "have", "plan", "execute")
HF_API = "https://datasets-server.huggingface.co"
GSM8K = "openai/gsm8k"
MATH = "EleutherAI/hendrycks_math"
NUMINA = "project-numina/NuminaMath-1.5"

# Calculus, probability and statistics, which MATH lacks (it has no calculus
# or statistics, and only competition counting), from NuminaMath-1.5. Filters
# keep human-written word problems whose problem and solution were judged
# valid; _numina_usable() then drops multi-part, figure-bound and
# unanswerable ones.
_NUMINA_BASE = ("\"question_type\"='math-word-problem' AND \"synthetic\"=false AND "
                "\"problem_is_valid\"='Yes' AND \"solution_is_valid\"='Yes' AND \"answer\" != 'proof'")
_STATS_TERMS = ("standard deviation", "variance", "median", "regression", "sample mean", "frequency distribution",
                "confidence interval", "stratified sampling", "systematic sampling", "normal distribution",
                "histogram", "correlation coefficient", "mode of", "average score", "box plot")
NUMINA_SUBJECTS = {
    "calculus": ("Calculus", "\"problem_type\"='Calculus'"),
    "probability": ("Probability", "\"problem\" ILIKE '%probability%' AND \"problem_type\" != 'Geometry'"),
    "numina_geometry": ("Geometry", "\"problem_type\"='Geometry'"),
    "numina_number_theory": ("Number Theory", "\"problem_type\"='Number Theory'"),
    "discrete": ("Discrete Maths", "\"problem_type\"='Combinatorics' AND \"problem\" ILIKE '%graph%'"
                 " OR \"problem_type\"='Combinatorics' AND \"problem\" ILIKE '%subset%'"
                 " OR \"problem_type\"='Combinatorics' AND \"problem\" ILIKE '%how many ways%'"
                 " OR \"problem_type\"='Combinatorics' AND \"problem\" ILIKE '%sequence%'"),
    "logic_puzzles": ("Logic", "\"problem_type\"='Logic and Puzzles'"),
    "linear_algebra": ("Linear Algebra", "(\"problem\" ILIKE '%matrix%' OR \"problem\" ILIKE '%matrices%' OR "
                       "\"problem\" ILIKE '%determinant%' OR \"problem\" ILIKE '%eigen%' OR \"problem\" ILIKE '%vectors%')"
                       " AND \"problem_type\" != 'Geometry'"),
    "complex_numbers": ("Complex Numbers", "(\"problem\" ILIKE '%complex number%' OR \"problem\" ILIKE '%imaginary unit%' OR "
                        "\"problem\" ILIKE '%complex plane%')"),
    "statistics": ("Statistics", "(" + " OR ".join(f"\"problem\" ILIKE '%{t}%'" for t in _STATS_TERMS) + ")"
                   " AND \"problem_type\" != 'Geometry' AND \"problem_type\" != 'Calculus'"),
}
# NuminaMath has no difficulty field; its sources stand in for one. School
# exam problems (cn_k12) for easy and medium, contests and olympiads for hard.
_NUMINA_EASY = "\"source\"='cn_k12'"
_NUMINA_HARD = "(" + " OR ".join(f"\"source\"='{s}'" for s in ("olympiads", "aops_forum", "cn_contest", "amc_aime")) + ")"

MATH_SUBJECTS = {
    "prealgebra": "Prealgebra",
    "algebra": "Algebra",
    "counting_and_probability": "Counting & Probability",
    "geometry": "Geometry",
    "number_theory": "Number Theory",
    "intermediate_algebra": "Intermediate Algebra",
    "precalculus": "Precalculus",
}

# Choosable streams. "mixed" draws from a level-appropriate blend.
SOURCES = {
    "mixed": "Mixed (matches your level)",
    "focus": "Your weak spots",
    "syllabus": "Your syllabus (topic by topic)",
    "word": "Word problems (GSM8K)",
    **{k: f"{v} (MATH)" for k, v in MATH_SUBJECTS.items()},
    **{k: f"{v} (NuminaMath)" for k, (v, _) in NUMINA_SUBJECTS.items()},
    "lib_calculus": "Calculus from your library",
    "lib_probability": "Probability from your library",
    "lib_statistics": "Statistics from your library",
    "lib_geometry": "Geometry from your library",
    "lib_number_theory": "Number theory from your library",
    "lib_logic": "Logic from your library",
    "lib_discrete": "Discrete maths from your library",
    "lib_linear_algebra": "Linear algebra from your library",
    "lib_complex": "Complex numbers from your library",
    "euclid": "Geometry & number theory, the Euclid way",
    "logic_basics": "Logic basics: truth tables, translation, quantifiers",
    "undergrad_core": "Undergraduate core: groups, rings, analysis, numerics, statistics",
    "graduate_core": "Graduate core: measure, topology, Galois, geometry, stochastics",
    "lib_abstract_algebra": "Abstract algebra from your library",
    "lib_real_analysis": "Real analysis from your library",
    "lib_measure": "Measure theory from your library",
    "lib_topology": "Topology from your library",
    "lib_stochastic": "Stochastic processes from your library",
    "lib_pde": "Partial differential equations from your library",
    "lib_diffgeo": "Differential geometry from your library",
    "lib_functional": "Functional analysis from your library",
    "proofs": "Proofs, step by step, Euclid's way",
    "logic_proofs": "Logic proofs: propositional, first- and second-order",
    "classic": "Classic examples (offline)",
}

DIFFICULTY_LEVELS = {"easy": (1, 2), "medium": (3,), "hard": (4, 5), "any": (1, 2, 3, 4, 5)}

# Learner level → which streams "mixed" draws from, and the MATH levels that suit it.
LEVEL_MIX = {
    "kids": (["word", "word", "prealgebra"], (1, 2)),
    "teen": (["word", "prealgebra", "algebra", "counting_and_probability", "geometry", "probability", "statistics"], (1, 2, 3)),
    "college": ([*MATH_SUBJECTS, *NUMINA_SUBJECTS], (3, 4, 5)),
    "adult": (["word", *MATH_SUBJECTS, *NUMINA_SUBJECTS], (2, 3, 4)),
}

# The three worked examples from the Want / Have / Plan guide, plus a few
# classics, so the stream never runs dry without a network.
CLASSICS: Dict[str, Dict[str, str]] = {
    "monty-hall": {
        "subject": "Probability",
        "text": "You are on a game show with 3 doors: 1 hides a car and 2 hide goats. You pick Door 1. "
                "The host (Monty) — who knows what is behind every door — opens Door 3 to reveal a goat. "
                "Should you switch to Door 2, or stay with Door 1? Give the probability of winning if you switch.",
        "answer": "2/3",
        "solution": "Assume you pick Door 1. The car is equally likely behind each door (1/3 each). "
                    "Car behind Door 1: switching loses. Car behind Door 2: Monty must open Door 3, switching wins. "
                    "Car behind Door 3: Monty must open Door 2, switching wins. Switching wins in 2 of 3 cases, "
                    "so switch: P(win | switch) = 2/3, P(win | stay) = 1/3.",
    },
    "acid-mixture": {
        "subject": "Algebra",
        "text": "A chemist has 20 liters of a 10% acid solution. How many liters of a 30% acid solution "
                "must be added to create a final mixture that is 15% acid?",
        "answer": "20/3",
        "solution": "Track pure acid: $0.10(20) + 0.30x = 0.15(20 + x)$, so $2 + 0.30x = 3 + 0.15x$, "
                    "$0.15x = 1$, $x = \\frac{20}{3} \\approx 6.67$ liters. Check: 15% is much closer to 10% "
                    "than to 30%, so we need less than the 20 L we started with.",
    },
    "ladder": {
        "subject": "Calculus (related rates)",
        "text": "A 10-foot ladder leans against a vertical wall. The bottom of the ladder slides away from the "
                "wall at 2 ft/s. How fast is the top of the ladder sliding down the wall when the bottom is "
                "6 feet from the wall? (Give dy/dt in ft/s.)",
        "answer": "-3/2",
        "solution": "$x^2 + y^2 = 100$. At $x = 6$, $y = 8$. Differentiate: $2x\\,\\frac{dx}{dt} + 2y\\,\\frac{dy}{dt} = 0$. "
                    "Substitute: $2(6)(2) + 2(8)\\frac{dy}{dt} = 0$, so $\\frac{dy}{dt} = -\\frac{24}{16} = -1.5$ ft/s. "
                    "The negative sign means the top is sliding down.",
    },
    "train-meet": {
        "subject": "Rates",
        "text": "Two trains leave stations 300 km apart at the same time and travel toward each other, one at "
                "70 km/h and the other at 80 km/h. After how many hours do they meet?",
        "answer": "2",
        "solution": "They close the gap at 70 + 80 = 150 km/h. Time = 300 / 150 = 2 hours. "
                    "Check: 70·2 + 80·2 = 140 + 160 = 300 km.",
    },
    "handshakes": {
        "subject": "Counting",
        "text": "At a party, every one of the 12 guests shakes hands exactly once with every other guest. "
                "How many handshakes take place?",
        "answer": "66",
        "solution": "Each handshake is a pair of guests: $\\binom{12}{2} = \\frac{12 \\cdot 11}{2} = 66$. "
                    "Check with a small case: 3 guests give 3 handshakes = 3·2/2.",
    },
    "rectangle": {
        "subject": "Geometry",
        "text": "A rectangle's length is 3 cm more than twice its width. Its perimeter is 36 cm. "
                "What is its area in square centimetres?",
        "answer": "65",
        "solution": "Width $w$, length $2w + 3$. Perimeter $2(w + 2w + 3) = 36$ so $6w + 6 = 36$, $w = 5$, "
                    "length 13. Area $= 5 \\cdot 13 = 65$ cm². Check: 2(5 + 13) = 36.",
    },
}


def _load_bank() -> None:
    """Fold data/practice_classics.json (calculus, probability, statistics,
    and geometry and number theory tied to Euclid's Elements; every answer
    computed independently) into CLASSICS, so each subject works offline."""
    from pathlib import Path

    path = Path(__file__).resolve().parents[2] / "data" / "practice_classics.json"
    try:
        for p in json.loads(path.read_text()).get("problems", []):
            CLASSICS[p["key"]] = {k: v for k, v in p.items() if k != "key"}
    except (OSError, ValueError) as exc:
        logger.warning(f"practice: offline bank not loaded ({exc})")


_load_bank()

# Which offline problems stand in for an online stream that can't be reached.
_OFFLINE_FOR = {"calculus": "c-", "probability": "p-", "counting_and_probability": "p-", "statistics": "s-",
                "geometry": "g-", "numina_geometry": "g-", "number_theory": "n-", "numina_number_theory": "n-",
                "lib_calculus": "c-", "lib_probability": "p-", "lib_statistics": "s-", "lib_geometry": "g-",
                "lib_number_theory": "n-", "logic_puzzles": "lg-", "lib_logic": "lg-", "discrete": "d-",
                "lib_discrete": "d-", "linear_algebra": "m-", "lib_linear_algebra": "m-", "complex_numbers": "z-",
                "lib_complex": "z-", "lib_abstract_algebra": "u-", "lib_real_analysis": "u-", "lib_measure": "gr-",
                "lib_topology": "gr-", "lib_stochastic": "gr-", "lib_pde": "gr-", "lib_diffgeo": "gr-", "lib_functional": "gr-"}


# --------------------------------------------------------------------------
# Problem feed
# --------------------------------------------------------------------------

def _http_json(path: str, params: Dict[str, Any], timeout: int = 10) -> Optional[dict]:
    url = f"{HF_API}/{path}?{urllib.parse.urlencode(params)}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "EuclidsWindow/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:  # noqa: BLE001 - offline / rate-limited → caller falls back
        logger.warning(f"practice feed: {path} failed ({exc})")
        return None


def extract_boxed(solution: str) -> str:
    """The contents of the last \\boxed{...} (brace-matched) in a MATH solution."""
    idx = max(solution.rfind("\\boxed"), solution.rfind("\\fbox"))
    if idx < 0:
        return ""
    start = solution.find("{", idx)
    if start < 0:
        return ""
    depth = 0
    for i in range(start, len(solution)):
        if solution[i] == "{":
            depth += 1
        elif solution[i] == "}":
            depth -= 1
            if depth == 0:
                return solution[start + 1:i].strip()
    return ""


def _gsm8k_problem(split: str, row_idx: int, row: dict) -> Dict[str, Any]:
    answer_text = row.get("answer", "")
    solution, _, final = answer_text.rpartition("####")
    solution = re.sub(r"<<[^>]*>>", "", solution).strip()
    return {
        "id": f"word/{split}/{row_idx}",
        "source": "word",
        "source_label": "GSM8K (grade-school word problems)",
        "source_url": f"https://huggingface.co/datasets/{GSM8K}/viewer/main/{split}?row={row_idx}",
        "subject": "Word problem",
        "difficulty": "",
        "text": row.get("question", "").strip(),
        "answer": final.strip().replace(",", ""),
        "solution": solution,
    }


def _tex_quotes(text: str) -> str:
    """MATH writes quotes TeX-style (``word''); show them as plain quotes."""
    return re.sub(r"``(.*?)''", r'"\1"', text)


def _math_problem(subject: str, split: str, row_idx: int, row: dict) -> Dict[str, Any]:
    solution = _tex_quotes(row.get("solution", ""))
    return {
        "id": f"{subject}/{split}/{row_idx}",
        "source": subject,
        "source_label": "MATH competition dataset",
        "source_url": f"https://huggingface.co/datasets/{MATH}/viewer/{subject}/{split}?row={row_idx}",
        "subject": MATH_SUBJECTS.get(subject, subject),
        "difficulty": row.get("level", ""),
        "text": _tex_quotes(row.get("problem", "")).strip(),
        "answer": extract_boxed(solution),
        "solution": solution.strip(),
    }


_HEADER = re.compile(r"^(?:#+\s*(?:Problem Statement|Task(?: Condition)?(?:\s+[A-Z]?-?[\d.]+)?|Problem\s*\d*)\.?\s*"
                     r"|[^.?!$]{0,60}?\bProblem\s+\d+[.:]?\s+)", re.I)  # "## Task B-2.2.", "XLVIII OM - II - Problem 5"
_ASKS = re.compile(r"\?|\b(find|calculate|compute|determine|evaluate|what|how|which|show|estimate|solve|prove|is it|"
                   r"give|write|state|express|differentiate|integrate|approximate)\b|____", re.I)
_LEADING_NUMBER = re.compile(r"^\s*(?:#+\s*)?(?:(?:Example|Problem|Task|Exercise)\s*)?(?:\d+(?:\.\d+)*[.)]?|[IVX]+[.)])\s+(?:\([^)]{0,40}points?\)\s*)?", re.I)
_MULTIPART = re.compile(r"\$?\((?:1|2|I|II|Ⅰ|Ⅱ|i|ii)\)\$?|\b[ab]\)\s|①|Part\s+[12I]|(?:^|\s)1\.\s+\S[\s\S]*\s2\.\s+\S", re.I)


def _numina_usable(row: dict) -> bool:
    """One question, one checkable answer, no figure."""
    text, answer = row.get("problem") or "", (row.get("answer") or "").strip()
    if not answer or len(answer) > 40 or answer.lower() in ("notfound", "proof", "none") or answer[0] in ")]:;":
        return False
    if not re.search(r"\d|\\frac|\\sqrt|\\pi|\\infty|\be\b|\bi\b", answer) or ";" in answer or "\\text" in answer:
        return False
    if "," in answer and "=" in answer:  # several values ("p=12, q=24"): not one checkable answer
        return False
    if re.search(r"\bFig(?:ure)?\b|\[asy\]|shown in the (?:figure|graph|table|diagram)|as shown|following (?:figure|graph|table)", text, re.I):
        return False
    if _MULTIPART.search(text) or text.lstrip().lower().startswith(("solution", "# solution", "answer")):
        return False
    if not _ASKS.search(text):  # a bare "$y=2^x \cos x$." lost its "Find the derivative" heading
        return False
    return 15 < len(text) < 1200


def _bare_answer(answer: str) -> str:
    answer = re.sub(r"(?<=\S)\s*\$?\s*\([A-Za-z ]+\)$", "", answer).replace("$", "").strip()  # "1.7$ (thousand yuan)"
    return _value_side(answer)


def _value_side(answer: str) -> str:
    """"P(1 < X < 3) = 0.3" or "\\phi=\\frac{2\\pi}{3}" -> the value, so the
    mechanical check compares values; an equation like "7x - y - 9 = 0" stays."""
    lhs, sep, rhs = answer.rpartition("=")
    if sep and lhs.count("=") == 0 and not re.search(r"[+\-]", lhs.replace("\\left", "")) and rhs.strip() \
            and not re.search(r"(?<!\\)\b[a-zA-Z]\b", re.sub(r"\\[a-zA-Z]+", "", rhs)):
        return rhs.strip()
    return answer


def _numina_problem(subject: str, row_idx: int, row: dict) -> Dict[str, Any]:
    label = NUMINA_SUBJECTS[subject][0]
    return {
        "id": f"{subject}/train/{row_idx}",
        "source": subject,
        "source_label": f"NuminaMath-1.5 ({label}, from {row.get('source', 'a problem set')})",
        "source_url": f"https://huggingface.co/datasets/{NUMINA}/viewer/default/train?row={row_idx}",
        "subject": label,
        "difficulty": "contest" if row.get("source") != "cn_k12" else "school",
        "text": _LEADING_NUMBER.sub("", _HEADER.sub("", (row.get("problem") or "").strip(), count=1), count=1).strip(),
        "answer": _bare_answer((row.get("answer") or "").strip()),
        "solution": (row.get("solution") or "").strip()[:4000],
    }


def custom_problem(problem_id: str, text: str) -> Optional[Dict[str, Any]]:
    """A problem the learner brought: no answer key, so the tutor judges the
    grid on the rubric and its own working, and nothing is checked mechanically."""
    text = (text or "").strip()
    if not problem_id.startswith("custom/") or not text:
        return None
    return {"id": problem_id[:200], "source": "custom", "source_label": "Your own problem", "source_url": "",
            "subject": "", "difficulty": "", "text": text[:1500], "answer": "", "solution": ""}


def _classic_problem(key: str) -> Dict[str, Any]:
    c = CLASSICS[key]
    return {
        "id": f"classic/{key}",
        "source": "classic",
        "source_label": "Euclid's Elements, applied" if c.get("elements") else "Want / Have / Plan guide & classics",
        "elements": list(c.get("elements") or []),
        "plan_hint": c.get("plan_hint", ""),
        "source_url": "",
        "subject": c["subject"],
        "difficulty": "",
        "text": c["text"],
        "answer": c["answer"],
        "solution": c["solution"],
    }


def _usable(problem: Dict[str, Any]) -> bool:
    """Skip problems a text grid can't hold: diagrams, missing answers, walls of text."""
    text = problem.get("text", "")
    return bool(text and problem.get("answer")) and "[asy]" not in text and len(text) < 1500


BATCH = 20          # problems fetched per request to the dataset API
LOW_WATER = 5       # refill a stream's stock in the background below this
BATCH_TIMEOUT = 25  # the filter API is slow; a batch is worth waiting for


class ProblemFeed:
    """Random problems from the web datasets.

    Each stream (word problems, or a MATH subject at a set of levels) keeps a
    small stock, fetched BATCH at a time and topped up in the background, so a
    draw is usually instant: the dataset API's filter queries take 7-16 s each
    and often time out. A stream that can't be reached never quietly turns
    into another subject; the problem says why it's a classic instead.
    """

    def __init__(self) -> None:
        self._totals: Dict[Tuple[str, str, str, str], int] = {}
        self._cache: Dict[str, Dict[str, Any]] = {}
        self._stock: Dict[Tuple, List[Dict[str, Any]]] = {}
        self._filling: set = set()
        self._lock = threading.Lock()

    def next(self, source: str = "mixed", level: str = "teen", difficulty: str = "any",
             exclude: Optional[List[str]] = None) -> Dict[str, Any]:
        exclude_set = set(exclude or [])
        levels = tuple(DIFFICULTY_LEVELS.get(difficulty, DIFFICULTY_LEVELS["any"]))
        if source == "classic":
            return self._keep(self._random_classic(exclude_set))
        if source in ("proofs", "logic_proofs"):
            from .proofs import problems

            pool = problems("euclid" if source == "proofs" else "logic")
            fresh = [p for p in pool if p["id"] not in exclude_set] or pool
            return self._keep(random.choice(fresh))
        if source in ("undergrad_core", "graduate_core"):
            prefix = "u-" if source == "undergrad_core" else "gr-"
            return self._keep(self._random_classic(exclude_set, lambda k: k.startswith(prefix)))
        if source == "logic_basics":
            return self._keep(self._random_classic(exclude_set, lambda k: k.startswith("lg-")))
        if source == "euclid":
            return self._keep(self._random_classic(exclude_set, lambda k: bool(CLASSICS[k].get("elements"))))
        if source == "mixed":
            streams, level_levels = LEVEL_MIX.get(level, LEVEL_MIX["teen"])
            if difficulty == "any":
                levels = tuple(level_levels)
            keys = [self._key(s, levels) for s in dict.fromkeys(streams)]
            for key in keys:
                self._refill_soon(key)
            # Mixed doesn't mind which subject: take from whatever is in stock.
            stocked = [k for k in keys if self._stock.get(k)]
            for key in random.sample(stocked, len(stocked)):
                problem = self._take(key, exclude_set)
                if problem:
                    return problem
            key = random.choice(keys)
            self._fill(key)
            return self._take(key, exclude_set) or self._fallback(exclude_set, None)
        if source.startswith("lib_"):
            from .library_problems import get_library_problems

            problem = get_library_problems().next(source[4:], level, exclude_set)
            return self._keep(problem) if problem else self._fallback(exclude_set, source)
        if source not in MATH_SUBJECTS and source not in NUMINA_SUBJECTS and source != "word":
            return self._keep(self._random_classic(exclude_set))
        key = self._key(source, levels)
        problem = self._take(key, exclude_set)
        if not problem:
            self._fill(key)  # first draw on this stream: wait for one batch
            problem = self._take(key, exclude_set)
        return problem or self._fallback(exclude_set, source)

    def prewarm(self) -> None:
        """Stock the streams a first visitor is likely to open (the mixed
        blends for each level, and every subject at any difficulty), one at a
        time in the background so a cold start doesn't make anyone wait."""
        keys = []
        for streams, levels in LEVEL_MIX.values():
            keys += [self._key(st, tuple(levels)) for st in streams]
        keys += [self._key(st, tuple(DIFFICULTY_LEVELS["any"])) for st in ("word", *MATH_SUBJECTS, *NUMINA_SUBJECTS)]

        def run():
            for key in dict.fromkeys(keys):
                if not self._stock.get(key):
                    self._fill(key)

        threading.Thread(target=run, daemon=True, name="practice-prewarm").start()

    # ------------------------------------------------------------------

    @staticmethod
    def _key(stream: str, levels: Tuple[int, ...]) -> Tuple:
        if stream == "word":
            return ("word",)
        if stream in NUMINA_SUBJECTS:
            band = "easy" if max(levels) <= 3 else "hard" if min(levels) >= 4 else "any"
            return ("numina", stream, band)
        return ("math", stream, levels)

    def _take(self, key: Tuple, exclude: set) -> Optional[Dict[str, Any]]:
        with self._lock:
            stock = self._stock.get(key) or []
            while stock:
                problem = stock.pop()
                if problem["id"] not in exclude:
                    break
            else:
                problem = None
            remaining = len(stock)
        if remaining < LOW_WATER:
            self._refill_soon(key)
        return self._keep(problem) if problem else None

    def _keep(self, problem: Dict[str, Any]) -> Dict[str, Any]:
        self._cache[problem["id"]] = problem
        return problem

    def _fallback(self, exclude: set, stream: Optional[str]) -> Dict[str, Any]:
        prefix = _OFFLINE_FOR.get(stream or "")
        problem = dict(self._random_classic(exclude, (lambda k: k.startswith(prefix)) if prefix else None))
        name = SOURCES.get(stream, "the problem bank") if stream else "the online problem banks"
        problem["note"] = (f"Couldn't reach {name} just now, so here's a classic problem while it loads. "
                           "Press Skip in a moment for one from your chosen stream.")
        return self._keep(problem)

    def _refill_soon(self, key: Tuple) -> None:
        with self._lock:
            if key in self._filling or len(self._stock.get(key) or []) >= LOW_WATER:
                return
            self._filling.add(key)
        threading.Thread(target=self._fill, args=(key, True), daemon=True).start()

    def _fill(self, key: Tuple, background: bool = False) -> None:
        """Fetch one batch into a stream's stock (offline: nothing happens)."""
        try:
            batch = self._fetch_batch(key)
            random.shuffle(batch)
            with self._lock:
                self._stock.setdefault(key, []).extend(p for p in batch if _usable(p))
        except Exception as exc:  # noqa: BLE001 - a failed refill just leaves the stock as it was
            logger.warning(f"practice feed: refill {key} failed ({exc})")
        finally:
            if background:
                with self._lock:
                    self._filling.discard(key)

    def _fetch_batch(self, key: Tuple) -> List[Dict[str, Any]]:
        split = random.choice(["train", "test"])
        if key[0] == "word":
            total = self._totals.get((GSM8K, "main", split, ""))
            offset = random.randrange(max(1, total - BATCH)) if total else 0
            data = _http_json("rows", {"dataset": GSM8K, "config": "main", "split": split,
                                       "offset": offset, "length": BATCH}, timeout=BATCH_TIMEOUT)
            self._note_total((GSM8K, "main", split, ""), data)
            return [_gsm8k_problem(split, r["row_idx"], r["row"]) for r in (data or {}).get("rows") or []]
        if key[0] == "numina":
            _, subject, band = key
            where = f"{NUMINA_SUBJECTS[subject][1]} AND {_NUMINA_BASE}"
            if band != "any":
                where += f" AND {_NUMINA_EASY if band == 'easy' else _NUMINA_HARD}"
            total = self._totals.get((NUMINA, subject, "train", where))
            offset = random.randrange(max(1, total - 2 * BATCH)) if total else random.randrange(200)
            data = _http_json("filter", {"dataset": NUMINA, "config": "default", "split": "train", "where": where,
                                         "offset": offset, "length": 2 * BATCH}, timeout=BATCH_TIMEOUT)
            self._note_total((NUMINA, subject, "train", where), data)
            return [_numina_problem(subject, r["row_idx"], r["row"])
                    for r in (data or {}).get("rows") or [] if _numina_usable(r["row"])]
        _, subject, levels = key
        where = " OR ".join(f"\"level\"='Level {n}'" for n in levels)
        total = self._totals.get((MATH, subject, split, where))
        # Unknown size: start at 0; the reply carries the total for next time.
        offset = random.randrange(max(1, total - BATCH)) if total else 0
        data = _http_json("filter", {"dataset": MATH, "config": subject, "split": split, "where": where,
                                     "offset": offset, "length": BATCH}, timeout=BATCH_TIMEOUT)
        self._note_total((MATH, subject, split, where), data)
        return [_math_problem(subject, split, r["row_idx"], r["row"]) for r in (data or {}).get("rows") or []]

    def _note_total(self, key: Tuple[str, str, str, str], data: Optional[dict]) -> None:
        total = int((data or {}).get("num_rows_total") or 0)
        if total:
            self._totals[key] = total

    def get(self, problem_id: str) -> Optional[Dict[str, Any]]:
        """Look a problem up by id: the cache, else re-fetch the exact row."""
        if problem_id in self._cache:
            return self._cache[problem_id]
        parts = problem_id.split("/")
        problem = None
        if parts[0] == "classic" and len(parts) == 2 and parts[1] in CLASSICS:
            problem = _classic_problem(parts[1])
        elif len(parts) == 3 and parts[2].isdigit() and parts[1] in ("train", "test"):
            source, split, idx = parts[0], parts[1], int(parts[2])
            if source == "word":
                row = self._row(GSM8K, "main", split, idx)
                problem = _gsm8k_problem(split, idx, row) if row else None
            elif source in MATH_SUBJECTS:
                row = self._row(MATH, source, split, idx)
                problem = _math_problem(source, split, idx, row) if row else None
            elif source in NUMINA_SUBJECTS:
                row = self._row(NUMINA, "default", split, idx)
                problem = _numina_problem(source, idx, row) if row else None
        elif parts[0] == "proof" and len(parts) == 2:
            from .proofs import as_problem, exercises

            problem = as_problem(exercises()[parts[1]]) if parts[1] in exercises() else None
        elif parts[0] == "lib":
            from .library_problems import get_library_problems

            problem = get_library_problems().get(problem_id)
        elif parts[0] == "syl":
            from .syllabus_practice import get_syllabus_problems

            problem = get_syllabus_problems().get(problem_id)
        if problem:
            self._cache[problem_id] = problem
        return problem

    # ------------------------------------------------------------------

    def _random_classic(self, exclude: set, keep=None) -> Dict[str, Any]:
        pool = [k for k in CLASSICS if keep is None or keep(k)] or list(CLASSICS)
        keys = [k for k in pool if f"classic/{k}" not in exclude] or pool
        return _classic_problem(random.choice(keys))

    @staticmethod
    def _row(dataset: str, config: str, split: str, idx: int) -> Optional[dict]:
        data = _http_json("rows", {"dataset": dataset, "config": config, "split": split,
                                   "offset": idx, "length": 1})
        rows = (data or {}).get("rows") or []
        return rows[0]["row"] if rows else None


# --------------------------------------------------------------------------
# Deterministic checks
# --------------------------------------------------------------------------

_NUM_RE = re.compile(r"-?\d[\d,]*(?:\.\d+)?|-?\.\d+")


def numbers_in(text: str) -> List[str]:
    """Numbers as written, commas dropped, de-duplicated in order."""
    out: List[str] = []
    for m in _NUM_RE.findall(text or ""):
        n = m.replace(",", "").rstrip(".")
        if n and n not in out:
            out.append(n)
    return out


def missing_givens(problem_text: str, have: str) -> List[str]:
    """Numbers stated in the problem that the Have box never mentions.

    The guide's rule is "list every given number with its units" — this is
    the one part of the Have box a machine can check without judgement.
    "10%" in Have also counts for "0.10", and "20" for "20.0".
    """
    have_vals = set()
    for n in numbers_in(have):
        try:
            v = float(n)
            have_vals.update({v, v / 100, v * 100})
        except ValueError:
            pass
    missing = []
    for n in numbers_in(problem_text):
        try:
            if float(n) not in have_vals:
                missing.append(n)
        except ValueError:
            continue
    return missing[:8]


def _latex_to_sympy(s: str) -> str:
    s = s.strip().strip("$").strip()
    s = re.sub(r"\\text\{[^}]*\}|\\mbox\{[^}]*\}", "", s)
    s = re.sub(r"\\(left|right|displaystyle|,|;|!|\s)", "", s)
    s = s.replace("\\dfrac", "\\frac").replace("\\tfrac", "\\frac")
    s = s.replace("^\\circ", "").replace("^{\\circ}", "").replace("\\%", "").replace("%", "")
    for _ in range(6):
        s = re.sub(r"\\frac\{([^{}]*)\}\{([^{}]*)\}", r"((\1)/(\2))", s)
        s = re.sub(r"\\frac(\d)(\d)", r"((\1)/(\2))", s)
        s = re.sub(r"\\sqrt\[([^\]]*)\]\{([^{}]*)\}", r"((\2)**(1/(\1)))", s)
        s = re.sub(r"\\sqrt\{([^{}]*)\}", r"sqrt(\1)", s)
    s = re.sub(r"\\sqrt(\d+)", r"sqrt(\1)", s)
    # A boxed final answer: \boxed{...} (and \fbox) is just the answer.
    boxed = extract_boxed(s) if ("\\boxed" in s or "\\fbox" in s) else ""
    if boxed:
        s = boxed
    # Superscript digits as typed or written: x² -> x^(2), e³ -> e^(3).
    sup = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹⁻", "0123456789-")
    s = re.sub(r"[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+", lambda m: "^(" + m.group(0).translate(sup) + ")", s)
    # Symbols as typed on the keypad or written by a model: π, √, ×, ·, −.
    s = s.replace("π", "pi").replace("×", "*").replace("·", "*").replace("−", "-")
    s = re.sub(r"√\s*\(?([\w.]+)\)?", r"sqrt(\1)", s)
    s = s.replace("\\pi", "pi").replace("\\cdot", "*").replace("\\times", "*")
    s = re.sub(r"\\(ln|log|exp|sin|cos|tan|arcsin|arccos|arctan)", r"\1", s)
    s = s.replace("^", "**").replace("{", "(").replace("}", ")")
    s = re.sub(r"(\d),(\d{3})", r"\1\2", s)
    return s


def _to_number(s: str):
    """A SymPy value for an answer string, or None when it isn't a single value."""
    try:
        from sympy import nsimplify
        from sympy.parsing.sympy_parser import (implicit_multiplication_application, parse_expr,
                                                standard_transformations)
    except ImportError:
        return None
    expr = _latex_to_sympy(s)
    if not expr or "\\" in expr or "=" in expr or len(expr) > 120:
        return None
    try:
        from sympy import E, I, log

        # "e" is Euler's number and "ln" the natural log: calculus and
        # probability answers are full of e^{-2} and \ln 3.
        val = parse_expr(expr, transformations=standard_transformations + (implicit_multiplication_application,),
                         local_dict={"e": E, "ln": log, "i": I}, evaluate=True)
        if val.free_symbols:
            return None
        from sympy import expand

        return expand(nsimplify(val))
    except Exception:  # noqa: BLE001 - not a plain value
        return None


# LaTeX symbols and their Unicode forms are the same answer: (-\infty,1)\cup(1,5) = (-∞,1) ∪ (1,5).
_SYMBOLS = [(r"\\infty(?![a-z])", "∞"), (r"\\cup(?![a-z])", "∪"), (r"\\cap(?![a-z])", "∩"),
            (r"\\(?:leq?|leqslant)(?![a-z])", "≤"), (r"\\(?:geq?|geqslant)(?![a-z])", "≥"),
            (r"\\(?:neq?)(?![a-z])", "≠"), (r"\\pi(?![a-z])", "π"), (r"\\in(?![a-z])", "∈"),
            (r"\\(?:emptyset|varnothing)(?![a-z])", "∅"), (r"\\mathbb\{R\}", "ℝ"), (r"\\to(?![a-z])", "→"),
            (r"<=", "≤"), (r">=", "≥"), (r"!=", "≠"), (r"\binf(?:inity)?\b", "∞")]


def _norm_text(s: str) -> str:
    s = re.sub(r"\\text\{([^}]*)\}", r"\1", s or "")
    for pat, sym in _SYMBOLS:
        s = re.sub(pat, sym, s)
    s = re.sub(r"(?<=[a-z]{2})-(?=[a-z]{2})", " ", s.lower())  # "first-order" = "first order"; "x-y" keeps its minus
    s = re.sub(r"[\s$\\{},;:!?]|left|right|dfrac|tfrac", "", s)
    return s.replace("frac", "").strip(".")


def check_answer(student: str, reference: str) -> Optional[bool]:
    """True/False when the final answer can be compared mechanically, else None.

    Numbers are compared as values (so 20/3, 6.67-ish rounding aside, and
    \\frac{20}{3} agree); otherwise normalised text must match exactly.
    """
    student, reference = (student or "").strip(), (reference or "").strip()
    if not student or not reference:
        return None
    ref_val = _to_number(reference)
    if ref_val is not None:
        candidates = [student, *reversed(re.findall(r"-?\d+(?:\.\d+)?\s*/\s*\d+|-?\d[\d,]*(?:\.\d+)?", student))]
        for cand in candidates:
            val = _to_number(cand)
            if val is None:
                continue
            try:
                a, b = complex(val), complex(ref_val)
                if abs(a - b) <= 1e-6 * max(1.0, abs(b)):
                    return True
                # Accept a decimal rounded to 2+ places for an irrational/fraction reference.
                if "." in cand and abs(a - b) <= 0.006 * max(1.0, abs(b)):
                    return True
            except (TypeError, ValueError):
                continue
        return False if any(_to_number(c) is not None for c in candidates) else None
    if _norm_text(student) == _norm_text(reference):
        return True
    return None


# --------------------------------------------------------------------------
# The tutor
# --------------------------------------------------------------------------

RUBRIC = textwrap.dedent("""\
    The four boxes and what a 3/3 looks like (from Polya's loop and the
    Want / Have / Plan grid):
    - WANT: names the exact target quantity or decision, with its unit or
      form ("x = liters of 30% solution to add"; "dy/dt at the instant x = 6").
      Short. Not a copy of the whole problem, not a method.
    - HAVE: every given number, rule and condition, each with its units,
      including hidden constraints the story implies (e.g. "the host must open
      a goat door"). Separates snapshot values from general relations. No
      calculations.
    - PLAN: ONE chosen strategy that names the bridge from Have to Want — the
      formula, law, conservation idea or case split — as ordered steps, before
      any arithmetic. Working backward from Want is a good plan.
    - EXECUTE: follows the plan cleanly, reaches a final answer, and VERIFIES
      it (units, sign, plug back in, sanity / boundary check).
    Scores: 0 = empty or wrong, 1 = major gap, 2 = mostly there with one gap,
    3 = complete.
    """)

REVIEW_SYSTEM = textwrap.dedent("""\
    You are a patient problem-solving tutor training a student to externalise
    every problem into four boxes — WANT, HAVE, PLAN, EXECUTE — before and
    while solving it. You are given the problem, a REFERENCE SOLUTION that only
    you can see, and the student's boxes.

    {rubric}
    Review ONLY these boxes: {areas}. Respond with JSON only:
    {{
      "areas": {{
        "<box>": {{"score": 0-3, "feedback": "1-3 sentences: what is good and the single most important fix, quoting the student's words",
                   "hint": "one Polya-style question that would lead them to the fix (empty if score is 3)"}}
      }},
      "summary": "one encouraging sentence naming the habit to work on next"{model_field}
    }}

    Rules:
    - Judge the boxes against the rubric and the reference solution. A
      different but valid plan is fine — don't demand the reference's method.
    - {reveal_rule}
    - Speak to the student directly ("you"), warmly and concretely.
    """)

MODEL_FIELD = (',\n      "model_grid": {"want": "the target in one line", '
               '"have": ["each given, with units"], "plan": "the bridge as short numbered steps"}')


_CITE = re.compile(r"\b((?:XIII|XII|XI|IX|X|VIII|VII|VI|IV|V|III|II|I)\.(?:(?:Post|CN|Def)\.)?\d+)\b")


def citation_check(problem: Dict[str, Any], plan: str, work: str = "") -> Optional[Dict[str, Any]]:
    """Which propositions of the Elements the learner cites, against the ones
    the problem rests on. None when neither side mentions Euclid."""
    from .euclid_chain import _data as chain, label

    cited = list(dict.fromkeys(_CITE.findall(f"{plan}\n{work}")))
    expected = list(problem.get("elements") or [])
    if not cited and not expected:
        return None
    known = set(chain()["props"]) | set(chain()["axioms"])
    unknown = [c for c in cited if c not in known]
    matched = [c for c in cited if c in expected]
    notes = []
    if matched:
        notes.append("📜 You named " + ", ".join(f"Elements {c} ({label(c)})" for c in matched) + ": the right bridge.")
    other = [c for c in cited if c in known and c not in expected]
    if other:
        notes.append("📜 You cited " + ", ".join(f"{c} ({label(c)})" for c in other)
                     + (": check it really carries the step you use it for." if expected else "."))
    if unknown:
        notes.append(f"📜 {', '.join(unknown)} isn't a result I can trace in the Elements; check the reference.")
    if expected and not matched:
        notes.append("📜 Name the proposition that justifies your plan, the way Euclid would (see the 'Rests on' chips above the grid).")
    return {"cited": cited, "expected": expected, "matched": matched, "unknown": unknown,
            "note": " ".join(notes)}


class PracticeTutor:
    def __init__(self, engine=None) -> None:
        if engine is None:
            from .engine import LocalLLMEngine
            engine = LocalLLMEngine()
        self._engine = engine

    def is_available(self) -> bool:
        return self._engine.is_available()

    def review(self, problem: Dict[str, Any], boxes: Dict[str, str], areas: List[str],
               level: str = "teen", final: bool = False) -> Dict[str, Any]:
        """Score the requested boxes; `final` adds the answer check and a model grid.

        Deterministic results come first and bound the model: an empty box is
        a 0, missing givens are listed, and a wrong final answer caps Execute.
        """
        areas = [a for a in areas if a in AREAS] or list(AREAS)
        proof = bool(problem.get("proof"))  # Execute is a step-by-step proof: no answer to check
        answer_ok = None if proof else (check_answer(boxes.get("answer", ""), problem.get("answer", "")) if "execute" in areas else None)
        missing = missing_givens(problem.get("text", ""), boxes.get("have", "")) if "have" in areas else []
        cites = citation_check(problem, boxes.get("plan", ""), boxes.get("work", "")) if "plan" in areas else None

        results: Dict[str, Dict[str, Any]] = {}
        to_ask = []
        for area in areas:
            text = boxes.get(area, "") if area != "execute" else (boxes.get("work", "") + boxes.get("answer", ""))
            if not text.strip():
                results[area] = {"score": 0, "feedback": EMPTY_FEEDBACK[area], "hint": STARTER_HINT[area]}
            else:
                to_ask.append(area)

        summary = ""
        model_grid = None
        if to_ask and self.is_available():
            raw = self._ask(problem, boxes, to_ask, level, final, answer_ok, missing, cites)
            if raw:
                # Small models echo the prompt's "PLAN" casing; match boxes case-insensitively.
                got = {str(k).strip().lower(): v for k, v in raw["areas"].items()}
                for area in to_ask:
                    r = got.get(area) if isinstance(got.get(area), dict) else None
                    if r and str(r.get("feedback") or "").strip():
                        results[area] = {
                            "score": _clamp_score(r.get("score")),
                            "feedback": str(r["feedback"]).strip(),
                            "hint": str(r.get("hint") or "").strip(),
                        }
                summary = str(raw.get("summary") or "").strip()
                mg = raw.get("model_grid")
                if final and isinstance(mg, dict):
                    have = mg.get("have")
                    model_grid = {
                        "want": str(mg.get("want") or ""),
                        "have": [str(h) for h in have] if isinstance(have, list) else [str(have or "")],
                        "plan": str(mg.get("plan") or ""),
                    }
        for area in to_ask:
            results.setdefault(area, self._fallback(area, boxes, missing, answer_ok))

        # Deterministic bounds on what the model said.
        if "have" in results and missing:
            r = results["have"]
            r["score"] = min(r["score"], 2 if len(missing) <= 1 else 1)
            note = f"Givens not in your Have box yet: {', '.join(missing)}."
            if note not in r["feedback"]:
                r["feedback"] = f"{r['feedback']} {note}".strip()
        if "plan" in results and cites and to_ask.count("plan"):
            r = results["plan"]
            if cites["expected"] and not cites["matched"]:
                r["score"] = min(r["score"], 2)  # the bridge was found but not named
            if cites["note"] and cites["note"] not in r["feedback"]:
                r["feedback"] = f"{r['feedback']}\n\n{cites['note']}".strip()
        if "execute" in results and to_ask.count("execute"):
            r = results["execute"]
            if answer_ok is False:
                r["score"] = min(r["score"], 1)
            elif answer_ok is True:
                r["score"] = max(r["score"], 2)
            if not boxes.get("check", "").strip() and not proof:
                r["score"] = min(r["score"], 2)
                r["feedback"] = (r["feedback"] + " Add a Verify line: check units, the sign, or plug the answer back in.").strip()
        if not final:
            for area, r in results.items():
                r["feedback"] = _redact(r["feedback"], problem)
                r["hint"] = _redact(r["hint"], problem)

        out: Dict[str, Any] = {"areas": results, "summary": summary, "missing_givens": missing, "euclid": cites}
        if final:
            out.update({
                "answer_correct": answer_ok,
                "reference_answer": problem.get("answer", ""),
                "solution": problem.get("solution", ""),
                "model_grid": model_grid,
            })
        return out

    def _ask(self, problem, boxes, areas, level, final, answer_ok, missing, cites=None) -> Optional[dict]:
        reveal_rule = (
            "The student has submitted; you may refer to the correct answer."
            if final else
            "The student is still working: NEVER state the final answer or any "
            "intermediate result from the reference solution. Point, don't solve."
        )
        system = REVIEW_SYSTEM.format(rubric=RUBRIC, areas=", ".join(a.upper() for a in areas),
                                      model_field=MODEL_FIELD if final else "", reveal_rule=reveal_rule)
        facts = []
        if missing:
            facts.append(f"Numbers in the problem missing from HAVE: {', '.join(missing)}.")
        if answer_ok is not None:
            facts.append(f"A mechanical check found the final answer {'CORRECT' if answer_ok else 'WRONG'}.")
        if cites and cites["expected"]:
            facts.append(f"This problem rests on Euclid's Elements {', '.join(cites['expected'])}. "
                         f"The student cited: {', '.join(cites['cited']) or 'nothing'}. Judge whether the cited "
                         "result justifies their plan; a plan should name its bridge the way Euclid does.")
        user = (
            LEVEL_INSTRUCTIONS.get(level, "")
            + f"PROBLEM:\n{problem['text'][:1500]}\n\n"
            + (f"REFERENCE SOLUTION (private):\n{problem.get('solution', '')[:1800]}\n"
               f"REFERENCE ANSWER (private): {problem.get('answer', '')}\n\n"
               if problem.get("solution") else
               "REFERENCE SOLUTION: none. The student brought this problem; solve it yourself, "
               "carefully and privately, before judging their boxes.\n\n")
            + "STUDENT'S BOXES:\n"
            + f"WANT: {boxes.get('want', '')[:600]}\n"
            + f"HAVE: {boxes.get('have', '')[:1000]}\n"
            + f"PLAN: {boxes.get('plan', '')[:1000]}\n"
            + f"EXECUTE (working): {boxes.get('work', '')[:1500]}\n"
            + f"FINAL ANSWER: {boxes.get('answer', '')[:200]}\n"
            + f"VERIFY: {boxes.get('check', '')[:500]}\n"
            + (f"STUDENT'S FIGURE (built in the app, measured exactly): {boxes.get('figure', '')[:1500]}\n"
               "Check that it matches the problem's givens and use it when judging HAVE.\n" if boxes.get("figure") else "")
            + "\n"
            + ("\n".join(facts) + "\n\n" if facts else "")
            + "Output the JSON now."
        )
        messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        for attempt in range(2):
            try:
                raw = self._engine.chat_json(
                    messages, task="polya", timeout_seconds=120,
                    num_predict=1400 if final else 600, num_ctx=6144,
                    temperature=0.3 if attempt == 0 else 0.5,
                )
            except Exception as exc:  # noqa: BLE001 - fall back to the deterministic review
                logger.warning(f"practice review failed: {exc}")
                return None
            if isinstance(raw, dict) and isinstance(raw.get("areas"), dict):
                return raw
        return None

    @staticmethod
    def _fallback(area, boxes, missing, answer_ok) -> Dict[str, Any]:
        """A review that needs no model: enough to keep the habit loop going."""
        if area == "have":
            score = 3 if not missing else (2 if len(missing) <= 1 else 1)
            fb = "Every number in the problem appears in your Have box." if not missing else ""
            return {"score": score, "feedback": fb, "hint": "" if not missing else STARTER_HINT["have"]}
        if area == "execute":
            if answer_ok is True:
                return {"score": 3 if boxes.get("check", "").strip() else 2, "feedback": "Your final answer is correct.", "hint": ""}
            if answer_ok is False:
                return {"score": 1, "feedback": "Your final answer doesn't match the reference.", "hint": STARTER_HINT["execute"]}
        return {"score": 2, "feedback": "The tutor couldn't review this box just now, so it was only checked for being filled in.",
                "hint": STARTER_HINT[area]}


EMPTY_FEEDBACK = {
    "want": "Your Want box is empty. Before anything else, write the exact thing you're asked to find.",
    "have": "Your Have box is empty. List every given number, rule and condition, with units.",
    "plan": "Your Plan box is empty. Pick one strategy that links what you have to what you want, before calculating.",
    "execute": "Nothing in Execute yet. Carry out your plan and state a final answer.",
}

STARTER_HINT = {
    "want": "Cover everything except the last sentence: what single quantity or decision does it ask for, and in what units?",
    "have": "Read the setup line by line: which numbers, units and rules does each sentence give you?",
    "plan": "Work backward: what is the one quantity you'd need right before you could write the answer?",
    "execute": "Follow your plan one step per line, then check the result: units, sign, and does it fit the story?",
}


def _clamp_score(v) -> int:
    try:
        return max(0, min(3, int(round(float(v)))))
    except (TypeError, ValueError):
        return 1


def _redact(text: str, problem: Dict[str, Any]) -> str:
    """Keep the reference answer out of mid-solve feedback.

    Only redacts an answer that isn't already one of the problem's own
    numbers (a "2" that is also a given is fair game to mention).
    """
    ans = (problem.get("answer") or "").strip()
    if not text or not ans or len(ans) > 40:
        return text
    if ans in numbers_in(problem.get("text", "")):
        return text
    pattern = r"(?<![\w.])" + re.escape(ans) + r"(?![\w.])"
    return re.sub(pattern, "…", text)


# --------------------------------------------------------------------------
# Prerequisites: what to know before starting
# --------------------------------------------------------------------------

PREREQ_SYSTEM = textwrap.dedent("""\
    A student is about to solve the problem below. List the 2-4 pieces of
    PRIOR KNOWLEDGE they need before starting — definitions, facts or
    formulas they should already be comfortable with. Respond with JSON only:
    {"prereqs": [{"concept": "standard name of the concept, 1-4 words",
                  "refresher": "one sentence reminding what it is or states, with a tiny example"}]}
    Rules: name general concepts (e.g. "percent", "Pythagorean theorem",
    "implicit differentiation"), never the solution steps, never the answer,
    and never numbers taken from this problem.
    """)

# When no model is available: the basics each stream leans on.
SUBJECT_PREREQS = {
    "word": [("Arithmetic operations", "Know when a story calls for adding, subtracting, multiplying or dividing."),
             ("Percent", "p% of a quantity is p/100 times it: 60% of $5 is $3."),
             ("Units", "Carry units through every step: (km/h) × h = km.")],
    "prealgebra": [("Fractions", "a/b × c/d = ac/bd; to add, use a common denominator."),
                   ("Order of operations", "Brackets, powers, × and ÷, then + and −.")],
    "algebra": [("Linear equations", "Do the same thing to both sides to isolate the unknown."),
                ("Factoring", "x² + 5x + 6 = (x + 2)(x + 3).")],
    "counting_and_probability": [("Counting principle", "If one choice has m ways and the next n, together they have m·n."),
                                 ("Combinations", "C(n, k) = n! / (k!(n − k)!) counts unordered selections."),
                                 ("Probability", "P = favourable outcomes / equally likely outcomes.")],
    "geometry": [("Pythagorean theorem", "In a right triangle, a² + b² = c²."),
                 ("Area formulas", "Triangle ½bh, rectangle lw, circle πr²."),
                 ("Similar triangles", "Matching sides of similar triangles share one ratio.")],
    "number_theory": [("Divisibility", "a divides b when b = a·k for an integer k."),
                      ("Prime factorization", "Every integer > 1 is a unique product of primes: 60 = 2²·3·5."),
                      ("Modular arithmetic", "a ≡ b (mod n) when n divides a − b.")],
    "intermediate_algebra": [("Polynomials", "A degree-n polynomial has at most n roots."),
                             ("Vieta's formulas", "For x² + bx + c, the roots sum to −b and multiply to c."),
                             ("Inequalities", "Multiplying by a negative flips the inequality.")],
    "precalculus": [("Trigonometric identities", "sin²θ + cos²θ = 1."),
                    ("Vectors", "Dot product u·v = |u||v|cos θ."),
                    ("Complex numbers", "i² = −1; a + bi plots as the point (a, b).")],
    "classic": [("Breaking a problem into cases", "List every possibility once, then count or combine.")],
}


def prerequisites(problem: Dict[str, Any], engine=None, level: str = "teen") -> List[Dict[str, Any]]:
    """[{concept, refresher, concept_id, concept_name}] — each concept is
    resolved against the concept graph so the UI can link to a real lesson."""
    from .concept_graph import get_concept_graph

    items: List[Tuple[str, str]] = []
    if engine is not None and engine.is_available():
        user = (LEVEL_INSTRUCTIONS.get(level, "") + f"Subject: {problem.get('subject', '')}\n"
                f"PROBLEM:\n{problem['text'][:1500]}\n\nOutput the JSON now.")
        try:
            raw = engine.chat_json(
                [{"role": "system", "content": PREREQ_SYSTEM}, {"role": "user", "content": user}],
                task="polya", timeout_seconds=60, num_predict=500, temperature=0.2,
            )
        except Exception as exc:  # noqa: BLE001 - fall back to the subject list
            logger.warning(f"practice prereqs failed: {exc}")
            raw = None
        for p in (raw or {}).get("prereqs") or []:
            if isinstance(p, dict) and str(p.get("concept") or "").strip():
                items.append((str(p["concept"]).strip()[:60], str(p.get("refresher") or "").strip()[:300]))
    if not items:
        items = SUBJECT_PREREQS.get(problem.get("source", ""), SUBJECT_PREREQS["classic"])

    graph = get_concept_graph()
    out = []
    for concept, refresher in items[:4]:
        nid = graph.resolve(concept)
        node = graph.node(nid) if nid else None
        out.append({
            "concept": concept,
            "refresher": _redact(refresher, problem),
            "concept_id": nid,
            "concept_name": node.get("name") if node else None,
        })
    return out
