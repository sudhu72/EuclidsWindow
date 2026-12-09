"""Practice problems written from the learner's own reference library.

The library holds calculus, probability and statistics books (worked
examples and exercise sets). Copying their problems would republish them,
so the tutor reads an exercise passage and writes a *new* problem in its
style: same skill, new numbers and setting, one checkable answer. A second,
independent solve must reach the same answer (compared by the practice
answer checker) or the problem is thrown away, so a slip in either pass
never reaches a learner. Accepted problems are kept in a small JSON bank
(data/state, beside the database), which survives restarts, serves the
next learner instantly, and grows with use; each remembers the book and
page it was modelled on.
"""
from __future__ import annotations

import json
import random
import re
import threading
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..logging_config import logger
from .library import source_title

# Which library books feed each subject, and what to look for in them.
SUBJECTS: Dict[str, Dict[str, Any]] = {
    "calculus": {
        "label": "Calculus",
        "books": [
            "Calculus for Dummies 1001 practice problems.pdf", "Calculus Made Easy.pdf", "Calculus II for Dummies.pdf",
            "02-calculus.md", "calculus-the-language-of-change.md", "Advanced_Calculus.pdf",
        ],
        "topics": [
            "limit of a function evaluate", "derivative using the chain rule", "product and quotient rule derivative",
            "implicit differentiation find dy/dx", "related rates problem", "optimization maximum minimum problem",
            "tangent line equation at a point", "definite integral evaluate", "integration by substitution",
            "integration by parts", "area between two curves", "volume of a solid of revolution",
            "L'Hopital's rule limit", "Riemann sum approximation", "average value of a function",
            "Taylor polynomial approximation", "convergence of a series test", "exponential growth and decay",
        ],
    },
    "probability": {
        "label": "Probability",
        "books": [
            "Math--Bertsekas_Tsitsiklis_Introduction_to_probability.pdf", "probability.pdf", "03-probability.md",
            "04-markov-chains-and-probability-trees.md", "continuous-probability-distributions.md",
            "introduction_to_stochastic_processes.pdf",
        ],
        "topics": [
            "conditional probability problem", "Bayes rule example", "independent events probability",
            "binomial distribution probability", "expected value of a random variable", "variance of a random variable",
            "geometric distribution", "Poisson distribution example", "counting combinations probability",
            "total probability theorem", "uniform continuous random variable", "exponential distribution",
            "probability tree two stages", "Markov chain transition probability",
        ],
    },
    "geometry": {
        "label": "Geometry",
        "books": ["FourPillarsOfGeometry.pdf", "geometry.pdf", "geometry-toolkit.md", "proof-and-axiomatic-method.md",
                  "trigonometry-toolkit.md", "https://en.wikipedia.org/wiki/Euclid"],
        "topics": [
            "angles in a triangle exercise", "isosceles triangle angles", "parallel lines and transversal angles",
            "Pythagorean theorem exercise", "similar triangles ratio", "area of triangle and parallelogram",
            "angle at the centre of a circle", "angle in a semicircle", "chords of a circle", "tangent to a circle",
            "regular polygon angles", "coordinates distance and midpoint", "law of cosines", "volume of a solid",
        ],
        "euclid": True,
    },
    "number_theory": {
        "label": "Number Theory",
        "books": ["Elementary_Number_Theory-Clark.pdf", "10-number-theory.md", "http://www.numbertheory.org/book/"],
        "topics": [
            "greatest common divisor Euclidean algorithm", "least common multiple", "prime factorization",
            "divisibility rules exercise", "congruences modular arithmetic", "modular inverse", "Fermat's little theorem",
            "Euler's totient function", "linear Diophantine equation", "Chinese remainder theorem",
            "number of divisors", "perfect numbers", "infinitely many primes", "last digits of powers",
        ],
        "euclid": True,
    },
    "logic": {
        "label": "Logic",
        "books": ["07-logic.md", "https://forallx.openlogicproject.org/", "http://builds.openlogicproject.org/",
                  "godels-incompleteness-theorem.md", "proof-and-axiomatic-method.md", "flogic.pdf"],
        "topics": ["truth table exercise", "valid argument form", "translate into first-order logic", "quantifier negation",
                   "natural deduction proof", "conditional proof", "tautology or contradiction", "logical equivalence",
                   "counterexample to an argument", "predicate logic with relations"],
    },
    "discrete": {
        "label": "Discrete Maths",
        "books": ["08-combinatorics.md", "GraphTheory.pdf", "graph-theory.md", "set-theory.md", "set_theory.pdf",
                  "06_trees_graphs_bfs_dfs.md", "09_backtracking_subsets_permutations.md"],
        "topics": ["counting permutations and combinations", "pigeonhole principle", "inclusion exclusion", "graph degrees and edges",
                   "trees and spanning trees", "Euler paths and circuits", "recurrence relation", "proof by induction exercise",
                   "set operations and cardinality", "binomial coefficients", "graph colouring"],
    },
    "linear_algebra": {
        "label": "Linear Algebra",
        "books": ["01-linear-algebra.md", "eigenvalues-and-eigenvectors.md", "linear-algebra-advanced-toolkit.md",
                  "https://linear.axler.net/", "https://github.com/juanklopper/MIT_OCW_Linear_Algebra_18_06", "matrix-calculus.md"],
        "topics": ["matrix multiplication exercise", "determinant of a matrix", "inverse of a matrix", "solve a linear system",
                   "eigenvalues and eigenvectors", "dot product and angle", "cross product", "rank and null space",
                   "linear transformation of the plane", "projection of a vector", "basis and dimension"],
    },
    "complex": {
        "label": "Complex Numbers",
        "books": ["complex.pdf", "AshComplexVariablesWithHyperlinks.pdf", "complex-numbers-toolkit.md", "https://complex-analysis.com/"],
        "topics": ["complex multiplication and division", "modulus and argument", "polar form", "De Moivre's theorem",
                   "roots of unity", "complex conjugate", "Euler's formula", "solving a quadratic with complex roots",
                   "geometry of complex multiplication"],
    },
    # Undergraduate and graduate: written from the advanced texts in the library.
    "abstract_algebra": {
        "label": "Abstract Algebra", "level_floor": "college",
        "books": ["algebra.pdf", "06-symmetry-and-group-theory.md", "abstract-algebra-and-real-analysis.md",
                  "https://web.archive.org/web/20150528171650/extension.harvard.edu/open-learning-initiative/abstract-algebra"],
        "topics": ["order of an element in a group", "subgroups and Lagrange's theorem", "cyclic groups", "permutation groups",
                   "group homomorphism and kernel", "quotient groups", "rings and ideals", "units in a ring", "finite fields"],
    },
    "real_analysis": {
        "label": "Real Analysis", "level_floor": "college",
        "books": ["TRENCH_REAL_ANALYSIS.PDF", "Modern-real-analysis.pdf", "Real_Analysis.pdf", "intro_analysis.pdf",
                  "realanal.pdf", "Real_Variables.pdf", "Advanced_Calculus.pdf"],
        "topics": ["limit of a sequence epsilon", "convergence of a series test", "supremum and infimum", "continuity epsilon delta",
                   "uniform convergence", "Riemann integrability", "power series radius of convergence", "mean value theorem"],
    },
    "measure": {
        "label": "Measure Theory", "level_floor": "college",
        "books": ["gsm-126-tao5-measure-book.pdf", "measure.pdf", "measure_notes.pdf"],
        "topics": ["Lebesgue measure of a set", "outer measure", "measurable functions", "Lebesgue integral of a simple function",
                   "monotone convergence theorem", "dominated convergence theorem", "Borel sets", "null sets"],
    },
    "topology": {
        "label": "Topology", "level_floor": "college",
        "books": ["GeneralTopologyWillard.pdf", "TopNotes_Spring10.pdf", "09-topology.md", "http://mathonline.wikidot.com/topology"],
        "topics": ["open and closed sets", "compactness", "connectedness", "continuous maps between spaces", "product topology",
                   "metric topology", "Hausdorff spaces", "Euler characteristic"],
    },
    "stochastic": {
        "label": "Stochastic Processes", "level_floor": "college",
        "books": ["introduction_to_stochastic_processes.pdf", "markovmixing.pdf", "04-markov-chains-and-probability-trees.md"],
        "topics": ["Markov chain stationary distribution", "transition matrix", "random walk", "Poisson process", "hitting time",
                   "mixing time", "Brownian motion", "martingale"],
    },
    "pde": {
        "label": "Partial Differential Equations", "level_floor": "college",
        "books": ["pde_notes.pdf", "http://www.mathphysics.com/pde/"],
        "topics": ["heat equation separation of variables", "wave equation", "Laplace equation", "Fourier series solution",
                   "boundary value problem eigenvalues", "method of characteristics"],
    },
    "diffgeo": {
        "label": "Differential Geometry", "level_floor": "college",
        "books": ["semi_riemannian_geometry.pdf", "multivariable-and-vector-calculus.md"],
        "topics": ["curvature of a curve", "Gaussian curvature", "metric tensor", "geodesics", "tangent vectors", "Christoffel symbols"],
    },
    "functional": {
        "label": "Functional Analysis", "level_floor": "college",
        "books": ["https://archive.org/details/TB_Ward___Functional_analysis_lecture_notes", "http://spot.colorado.edu/~baggett/functional.html",
                  "linear-algebra-advanced-toolkit.md"],
        "topics": ["norm of a function in Lp", "inner product space", "orthonormal basis", "bounded linear operator norm",
                   "Banach space completeness", "dual space"],
    },
    "statistics": {
        "label": "Statistics",
        "books": ["MathStat.pdf", "stat.pdf", "stat-cookbook.pdf", "statistics-toolkit.md"],
        "topics": [
            "sample mean and standard deviation", "median and quartiles of data", "z-score standardization",
            "normal distribution probability", "confidence interval for a mean", "hypothesis test z test",
            "t test example", "chi-square test of independence", "linear regression least squares line",
            "correlation coefficient", "sampling distribution of the mean central limit theorem",
            "maximum likelihood estimate", "standard error", "binomial proportion confidence interval",
        ],
    },
}

WRITE_SYSTEM = (
    "You write practice problems for a maths learner. You are given a passage from a textbook. Write ONE new "
    "problem that practises the same skill as an exercise or worked example in the passage. Rules:\n"
    "- Do NOT copy the passage's problem: change the numbers, the setting and the wording.\n"
    "- Self-contained: every number needed is in the problem; no figures, tables to look up, or earlier parts.\n"
    "- One question with ONE final answer that is a number or a short exact expression (e.g. 3/8, 2*sqrt(5), "
    "e^2 - 1). No proofs, no multi-part questions, no answers in words.\n"
    "- Pitched for {level}.\n"
    "{extra}"
    'Return JSON only: {{"problem": "...", "answer": "...", "solution": "worked solution, step by step", '
    '"skill": "a few words naming the skill"{elements_field}}}. Use LaTeX in $...$ for maths.'
)
EUCLID_EXTRA = (
    "- Geometry is drawn in words: describe any figure fully in the text.\n"
    "- If the problem rests on a proposition of Euclid's Elements, name it in \"elements\" (e.g. [\"I.47\"], "
    "[\"I.32\"], [\"III.31\"], [\"VII.2\"], [\"IX.20\"]); otherwise [].\n"
)
SOLVE_SYSTEM = (
    "Solve the problem carefully, step by step, checking each step. Return JSON only: "
    '{"working": "...", "answer": "the final answer as a number or short exact expression"}'
)
LEVEL_WORDS = {"kids": "a confident 12-year-old", "teen": "a high-school student",
               "college": "a university student", "adult": "an adult learner"}

BANK_MAX = 2000
STOCK_LOW = 2


def _bank_path() -> Path:
    base = Path(__file__).resolve().parents[2] / "data"
    state = base / "state"
    return (state if state.is_dir() else base) / "library_problems.json"


class LibraryProblems:
    def __init__(self, engine=None) -> None:
        self._engine = engine
        self._lock = threading.Lock()
        self._filling: set = set()
        self._bank: List[Dict[str, Any]] = []
        try:
            self._bank = json.loads(_bank_path().read_text())
        except (OSError, ValueError):
            self._bank = []

    def _eng(self):
        if self._engine is None:
            from .engine import LocalLLMEngine

            self._engine = LocalLLMEngine()
        return self._engine

    # ------------------------------------------------------------------
    def next(self, subject: str, level: str, exclude: set) -> Optional[Dict[str, Any]]:
        """A library problem the learner hasn't seen: from the bank at once,
        else written now; the bank is topped up in the background."""
        if subject not in SUBJECTS:
            return None
        fresh = [p for p in self._bank if p["subject_key"] == subject and p["id"] not in exclude]
        if len(fresh) < STOCK_LOW + 1:
            self._top_up(subject, level)
        if fresh:
            return dict(random.choice(fresh))
        return self.write(subject, level)

    def get(self, problem_id: str) -> Optional[Dict[str, Any]]:
        return next((dict(p) for p in self._bank if p["id"] == problem_id), None)

    def count(self, subject: Optional[str] = None) -> int:
        return sum(1 for p in self._bank if subject is None or p["subject_key"] == subject)

    # ------------------------------------------------------------------
    def _top_up(self, subject: str, level: str) -> None:
        with self._lock:
            if subject in self._filling:
                return
            self._filling.add(subject)

        def run():
            try:
                for _ in range(3):
                    self.write(subject, level)
            finally:
                with self._lock:
                    self._filling.discard(subject)

        threading.Thread(target=run, daemon=True, name=f"library-problems-{subject}").start()

    def _passage(self, subject: str) -> Optional[Dict[str, Any]]:
        from .library import get_library

        spec = SUBJECTS[subject]
        lib = get_library()
        for _ in range(3):
            topic = random.choice(spec["topics"])
            hits = lib.search(f"{topic} exercise example problem", k=6, where={"source": {"$in": spec["books"]}})
            hits = [h for h in hits if len(h.get("text") or "") > 200 and (h.get("distance") is None or h["distance"] < 0.75)]
            if hits:
                return {**random.choice(hits), "topic": topic}
        return None

    def write(self, subject: str, level: str = "teen") -> Optional[Dict[str, Any]]:
        """Write, double-solve and bank one problem; None if it didn't survive."""
        from .practice import check_answer

        engine = self._eng()
        if not engine.is_available():
            return None
        passage = self._passage(subject)
        if not passage:
            return None
        try:
            made = engine.chat_json(
                [{"role": "system", "content": WRITE_SYSTEM.format(
                    level=LEVEL_WORDS.get(SUBJECTS[subject].get("level_floor") or level, LEVEL_WORDS["teen"]),
                    extra=EUCLID_EXTRA if SUBJECTS[subject].get("euclid") else "",
                    elements_field=', "elements": ["..."]' if SUBJECTS[subject].get("euclid") else "")},
                 {"role": "user", "content": f"Skill to practise: {passage['topic']}\n\nPASSAGE:\n{passage['text'][:2500]}"}],
                task="polya", timeout_seconds=120, num_predict=1200, num_ctx=6144, temperature=0.7,
            )
            if not (isinstance(made, dict) and made.get("problem") and made.get("answer")):
                return None
            # A proof has no single answer to check (both solves can "agree" on a
            # meaningless one); proofs belong in the step-by-step proof checker.
            if re.search(r"\b(show|prove|verify|demonstrate|justify) that\b", str(made["problem"]), re.I):
                logger.info("library problems: discarded a proof question")
                return None
            solved = engine.chat_json(
                [{"role": "system", "content": SOLVE_SYSTEM}, {"role": "user", "content": str(made["problem"])}],
                task="polya", timeout_seconds=120, num_predict=1500, num_ctx=4096, temperature=0.1,
            )
        except Exception as exc:  # noqa: BLE001 - a failed write is simply not banked
            logger.warning(f"library problems: write failed ({exc})")
            return None
        second = str((solved or {}).get("answer") or "") if isinstance(solved, dict) else ""
        if check_answer(second, str(made["answer"])) is not True:
            logger.info(f"library problems: discarded ({made['answer']!r} vs independent {second!r})")
            return None
        spec = SUBJECTS[subject]
        title = source_title(passage.get("source") or "")
        # Keep only references the chain knows, so a guessed "I.99" never shows.
        from .euclid_chain import _data as chain

        elements = [e for e in (made.get("elements") or []) if isinstance(e, str) and e in chain()["props"]][:3]
        page = passage.get("page") if (passage.get("page") or 0) > 1 else None
        problem = {
            "id": f"lib/{subject}/{uuid.uuid4().hex[:10]}",
            "subject_key": subject,
            "source": f"lib_{subject}",
            "source_label": f"Written from your library: {title}" + (f", p.{page}" if page else ""),
            "source_url": "",
            "subject": f"{spec['label']} · {str(made.get('skill') or passage['topic'])[:60]}",
            "difficulty": "",
            "text": str(made["problem"]).strip()[:1500],
            "answer": str(made["answer"]).strip()[:120],
            "solution": str(made.get("solution") or "").strip()[:4000],
            "based_on": [{"title": title, "page": page}],
            "elements": elements,
            "plan_hint": "Name the proposition, postulate or common notion that bridges Have to Want." if elements else "",
        }
        with self._lock:
            self._bank.append(problem)
            self._bank = self._bank[-BANK_MAX:]
            try:
                path = _bank_path()
                tmp = path.with_suffix(".tmp")
                tmp.write_text(json.dumps(self._bank, ensure_ascii=False))
                tmp.replace(path)
            except OSError as exc:
                logger.warning(f"library problems: could not save the bank ({exc})")
        return dict(problem)


_instance: Optional[LibraryProblems] = None


def get_library_problems() -> LibraryProblems:
    global _instance
    if _instance is None:
        _instance = LibraryProblems()
    return _instance
