"""Dynamic Manim animation pipeline.

Generates 3Blue1Brown-style animations from natural-language prompts using:
1. Heuristic template matching for known math topics (fast, reliable)
2. A lightweight scene-planning pass for novel topics — ask the LLM to
   sequence a handful of "beats" (what appears, how long) *before* asking it
   to also write correct Python, so a small local model isn't doing
   pedagogy and code generation in the same breath
3. LLM-driven code generation for novel topics, guided by that plan, a
   level-appropriate framing, and a known-good worked example
4. Static validation — including a LaTeX brace-balance check — before
   paying for an expensive render
5. Sandboxed rendering via the existing VisualizationExecutor
6. Iterative error recovery (feed render errors back to LLM for fix)

The plan step and few-shot example are adapted from two references: the
staged "reasoning-first" pipeline in HarleyCoops/Math-To-Manim (parse intent
-> sequence curriculum -> plan visuals -> compose -> validate -> repair), and
the "Manimator" paper's scene-description-then-codegen split and role-played
few-shot prompting (arXiv:2507.14306). Both assume a strong model can afford
several large LLM calls; this app also has to work well on a 1.5B CPU model,
so the plan step is a single short, optional, best-effort call — if it
fails or the model is too weak to produce usable JSON, generation proceeds
without a plan exactly as it did before, and the caller never blocks on it.

Originally inspired by the Hermes Agent manim-video skill:
https://github.com/NousResearch/hermes-agent/tree/main/skills/creative/manim-video
"""

import ast
import json
import re
import textwrap
from typing import Optional, Tuple

from ..logging_config import logger
from ..models import VisualizationPayload
from .engine import LocalLLMEngine
from .executor import VisualizationExecutor
from .manim_templates import (
    SCENE_PREAMBLE,
    TOPIC_TEMPLATE_MAP,
    build_generic_scene,
    fill_template,
)
from .prompts import LEVEL_INSTRUCTIONS

_TOPIC_KEYWORDS: list[Tuple[list[str], str]] = [
    (["derivative", "tangent", "slope", "differentiat"], "derivative"),
    (["integral", "area under", "antiderivative", "riemann"], "integral"),
    (["pythagor", "right triangle", "hypotenuse"], "pythagorean"),
    (["euler identity", "euler's identity", "e^i", "e^(i"], "euler_identity"),
    (["taylor", "maclaurin", "series expansion", "power series"], "taylor"),
    (["fibonacci", "fib sequence"], "fibonacci"),
    (["golden ratio", "phi", "golden spiral"], "golden_ratio"),
    (["linear transform", "matrix transform", "eigenvect", "eigenval"], "linear_transform"),
    (["fourier", "harmonic", "square wave"], "fourier"),
    (["normal distribut", "gaussian", "bell curve", "standard deviation"], "normal_dist"),
    (["complex number", "imaginary", "argand", "complex plane"], "complex"),
    (["unit circle", "trigonometr", "sin(", "cos(", "sine", "cosine"], "trig"),
    (["vector", "dot product", "cross product"], "vector"),
    (["limit", "lim ", "approach", "epsilon delta"], "limit"),
]

MAX_RETRIES = 3

# Modules LLM-generated scenes may import; anything else is rejected
# before we pay for a Manim render.
ALLOWED_IMPORT_ROOTS = {"manim", "numpy", "math", "random"}

# Shared between _validate_matrix_overlap and the matrix branch of
# _validate_text_anchor — a LaTeX matrix environment, however it's used.
MATRIX_ENV_RE = re.compile(r"\\begin\{[bpvB]?matrix\}")


CODEGEN_SYSTEM_PROMPT = textwrap.dedent("""\
You are an expert Manim CE (Community Edition) developer who creates
3Blue1Brown-style mathematical animations.  You write clean, working
Python code that uses the `manim` library.

RULES — follow every one:
1. Output ONLY valid Python. No markdown fences, no commentary.
2. The scene class MUST be named `GeneratedScene` and inherit from `Scene`.
3. Always set `self.camera.background_color = "#1C1C1C"`.
4. Use `Text(…, font=MONO)` for all text (define MONO="DejaVu Sans Mono" at top).
5. Use `MathTex(r"…")` (raw strings) for all LaTeX.
6. Add `self.wait()` after every major animation.
7. End the scene with `self.play(FadeOut(Group(*self.mobjects)))`.
8. Keep the animation under 15 seconds total.
9. Do NOT import anything except `from manim import *` and `import numpy as np`.
10. Use these color constants: PRIMARY="#58C4DD", SECONDARY="#83C167",
    ACCENT="#FFFF00", HIGHLIGHT="#FF6B6B", DIM="#888888".
11. Keep every title/label under ~35 characters so it fits an 854px frame at
    default font size. For a longer title, split it into two shorter Text()
    lines stacked with `.arrange(DOWN)`, or call `.scale_to_fit_width(12.5)`
    on the title mobject right after creating it — never leave a long title
    unscaled to run off the left/right edges.
12. NEVER use `SVGMobject`, `ImageMobject`, or any other class that loads a
    file from disk — there are no asset files in this sandbox and the render
    will fail. Build every shape from Manim's built-in primitives (Circle,
    Square, Line, Arrow, Dot, Polygon, Text, MathTex, NumberLine, Axes, …).
13. Never place a new title or heading at the same position as one already
    on screen (e.g. a second `.to_edge(UP)` text while the first is still
    showing) — that stacks them into unreadable overlapping text. Before
    introducing a new heading, either `self.play(FadeOut(old_title))` or
    `self.play(Transform(old_title, new_title))` first. The same rule
    applies to any other mobject a later beat replaces: fade or remove it,
    don't just add the new one on top.
14. Before finishing, re-check that every opening parenthesis and bracket
    you wrote has a matching close — a `VGroup` built from a list
    comprehension or a long chain of `.to_edge()`/`.next_to()` calls is the
    most common place a closing bracket gets silently dropped.
15. Keep any sentence-length text (more than a few words) horizontally
    centered or anchored to a fixed screen position (e.g. `.to_edge(DOWN)`)
    — never `.next_to()` a specific shape/label for a long sentence, since
    if that shape sits near an edge the text will run off-frame with it.
    `.next_to()` is fine for short labels (a number, a single word).
16. Show at most ONE representation of a matrix at a time — a `Matrix(...)`
    mobject or a bracket-notation `MathTex` is a self-contained visual;
    never draw a second matrix (bracket notation, a grid of labeled
    entries, anything else) in the same region while the first is still on
    screen. Fade out or remove the first before showing the second, or
    `Transform` one into the other — the same rule as headings above,
    applied to matrices specifically since they're dense enough that two
    overlapping ones become unreadable immediately. Also never position a
    matrix with `.next_to(some_label, DOWN)` — if that label is already
    near an edge (e.g. placed with `.to_edge(DOWN)`), the matrix inherits
    that position and runs off-frame. Anchor a matrix directly instead:
    `.move_to(ORIGIN)`, or `.to_edge(DOWN)` on the matrix itself, never
    relative to another mobject's position.
17. Every point is 3-D in Manim: write `[x, y, 0]` or `np.array([x, y, 0])`,
    never `[x, y]` — in Polygon, Line, Arrow, Dot, move_to, everywhere. For a
    point on a graph use `axes.c2p(x, y)`, which returns a 3-D point.
18. `x_range`, `y_range`, `x_length` and `y_length` are options of `Axes`,
    `NumberPlane` and `NumberLine` (and `axes.plot(f, x_range=[a, b])`) only.
    Don't pass them to any other mobject.
17. NEVER build a mobject list from a nested loop or a comprehension with
    two or more `for` clauses (e.g. `[Dot(...) for i in A for j in B]`, or a
    `for` loop containing another `for` loop that creates mobjects). This
    creates an uncontrolled, often huge, number of on-screen elements —
    directly violating the 5-6-elements-visible rule above — and the extra
    generated code to lay all of them out is a common reason a scene runs
    out of its writing budget mid-file. If a topic tempts you toward "solve
    it for real with live computed data" (e.g. actual support vectors from
    actual coordinates), don't — pick a small, fixed, hand-picked set of
    points (5-8 is plenty) and hard-code their positions instead of
    computing/looping over a larger synthetic dataset.

CREATIVE STANDARDS (from 3Blue1Brown):
- Geometry before algebra: show the shape first, the equation second.
- Opacity layering: primary elements at 1.0, context at 0.4, grid/axes at 0.15.
- Breathing room: self.wait(1.5) minimum after showing something new.
- One new idea per scene. Progressive disclosure.
- buff >= 0.5 for edge text positioning.
- No more than 5-6 elements visible at once.
- The geometry must be invented fresh for THIS topic. A number line, a grid
  of remainders, a clock face, points on a circle, or arrows between two sets
  are all fair game — reach for whatever shape actually represents the idea,
  even if it takes some invention for an abstract topic.

TWO WORKED EXAMPLES — the Pythagorean theorem (static polygon geometry) and
a derivative (an animated coordinate-plane curve). They are shown ONLY so
you can see the STYLE conventions to follow: code structure, self.camera
setup, color constants, opacity layering, pacing (self.wait after each
beat), and geometry-before-equation ordering. Notice they draw completely
different kinds of shapes for completely different topics — that's the
point: NEITHER is a template for what to draw. Do not reuse this triangle,
these squares, the labels a/b/c, this coordinate axes, or this curve —
draw whatever shape actually represents YOUR topic instead, even if that
means inventing a new kind of diagram neither example shows.

Example 1 — Pythagorean theorem:
```python
{fewshot_example}
```

Example 2 — a derivative:
```python
{fewshot_example_2}
```
""")

CODEGEN_PROMPT_TEMPLATE = textwrap.dedent("""\
{level_instruction}Write a Manim CE scene that animates the following mathematical concept:

TOPIC: {topic}

CONTEXT (from the tutor):
{context}
{plan_block}
Requirements:
- Show geometry/visuals BEFORE equations
- Use smooth animations (Write, Create, FadeIn, Transform)
- Label important elements clearly
- Animate at least one moving/transforming element
- Draw geometry specific to TOPIC above — not the worked example's triangle
- Keep the title under ~35 characters or split/scale it to fit the frame
- Build shapes from Manim primitives only — never SVGMobject/ImageMobject
- Fade or remove any heading/element before a later beat replaces it — never
  stack a new title on top of one still on screen
- Double-check every bracket you open is closed before finishing
- Anchor sentence-length text to a fixed position, not .next_to() a shape
- Only one matrix representation on screen at a time — fade/remove or
  Transform the first before showing a second
- Anchor a matrix to a fixed position directly, not .next_to() a label
- Use a small, fixed, hand-picked set of points (5-8) for any data/example —
  never a loop or comprehension with 2+ for-clauses generating mobjects

Output the complete Python script (class GeneratedScene(Scene)).
""")

# ---------------------------------------------------------------------------
# Scene planning — a short, optional reasoning pass before code generation.
#
# Asking a small local model to sequence a lesson AND write correct Python in
# one completion tends to produce code that either has the pedagogy right or
# the syntax right, rarely both. Splitting "what happens, in what order" into
# its own short JSON call gives the model a much narrower job to do at each
# step, matching Math-To-Manim's separation of curriculum/visual planning
# from Manim composition — kept to one cheap call, not that project's full
# multi-agent pipeline, since this also has to run on CPU-only local models.
# ---------------------------------------------------------------------------

PLAN_SYSTEM_PROMPT = textwrap.dedent("""\
You are a math teacher storyboarding a short animation, not writing code yet.
Output ONLY a JSON object, no markdown fences, no commentary, shaped exactly like:
{
  "beats": [
    {"shows": "short description of what appears or happens", "seconds": 2.5},
    {"shows": "...", "seconds": 2.5}
  ],
  "key_equation": "the single most important equation, in LaTeX, or empty string",
  "metaphor": "one concrete, everyday comparison for this concept, or empty string"
}
Rules: 3 to 6 beats. Beats must build in teaching order — the thing the
learner needs to understand FIRST comes first (usually a picture/shape
before any equation). Total seconds should be 10-14. Keep each "shows"
under 15 words.
""")

PLAN_PROMPT_TEMPLATE = textwrap.dedent("""\
{level_instruction}Storyboard a short animation for this topic: {topic}

Context from the tutor: {context}

Output the JSON plan now.
""")

# Render errors that recur, and the fix each needs. A repair attempt that is
# only shown the traceback tends to make the same mistake again (2-D points
# and misplaced y_range each failed three attempts in a row in one story),
# so the matching hint goes into the fix prompt with the error.
KNOWN_ERRORS = [
    (r"could not broadcast input array from shape \(\d*,?\s*2\) into shape \(\d*,?\s*3\)|shape \(2,\)",
     "Manim points are 3-D. Write every point as [x, y, 0] or np.array([x, y, 0]) — in Polygon, Line, Arrow, Dot, "
     "move_to and everywhere else; for a point on a graph use axes.c2p(x, y)."),
    (r"unexpected keyword argument '(x_range|y_range|x_length|y_length)'",
     "x_range / y_range / x_length / y_length belong only to Axes, NumberPlane, NumberLine and axes.plot(f, x_range=[a, b]); "
     "remove them from every other mobject (VGroup, Dot, Line, Graph, ...)."),
    (r"unexpected keyword argument 'opacity'",
     "There is no `opacity=` argument: use fill_opacity= / stroke_opacity=, or call .set_opacity(x) afterwards."),
    (r"unexpected keyword argument 'dash_length'",
     "dash_length belongs to DashedLine / DashedVMobject only: use DashedLine(start, end, dash_length=...) instead of Line."),
    (r"unexpected keyword argument '(\w+)'",
     "A keyword argument doesn't exist on that class in Manim Community v0.19: remove it, or use the documented argument."),
    (r"latex error|LaTeX Error|Undefined control sequence|Missing \$ inserted|Unicode character",
     "A MathTex/Tex string failed to compile: use plain LaTeX only (amsmath), no Unicode symbols (\\theta not θ, "
     "\\cdot not ·, \\le not ≤), words inside MathTex in \\text{...}, balanced braces, and no $ inside MathTex."),
    (r"UFuncTypeError|did not contain a loop with signature",
     "NumPy was asked to add or multiply mismatched things (a string, a Mobject, or a list of a different length) "
     "with a point: positions are numpy 3-D arrays — get them with .get_center() / axes.c2p(x, y) and add only "
     "arrays like RIGHT * 0.5 or np.array([dx, dy, 0])."),
    (r"Axes.*has no attribute 'grid'|has no attribute 'add_grid'",
     "Axes has no grid: for a grid use NumberPlane(x_range=..., y_range=...) instead of Axes."),
    (r"has no attribute '(\w+)'",
     "That attribute or method doesn't exist in Manim Community v0.19: use the documented API, or build it from primitives."),
    (r"NameError: name '(\w+)' is not defined",
     "Only names from `from manim import *`, numpy as np and what the file itself defines exist: define the name, or use a Manim built-in."),
    (r"IndexError|index \d+ is out of bounds",
     "An index is past the end of a list or VGroup (submobjects are counted from 0): check the lengths before indexing."),
]


def fix_hints(error: str) -> list:
    """The fixes known to apply to this render error (at most three)."""
    out = []
    for pattern, hint in KNOWN_ERRORS:
        if re.search(pattern, error or "", re.I) and hint not in out:
            out.append(hint)
    return out[:3]


def error_for_fix(error: str) -> str:
    """The error as the fix prompt shows it: the summary at the head (the
    exception, LaTeX's complaint, the line) and the traceback's tail, plus
    the fix for any known pattern."""
    e = (error or "").strip()
    shown = e if len(e) <= 1400 else f"{e[:700]}\n...\n{e[-600:]}"
    hints = fix_hints(e)
    return shown + ("\n\nKNOWN FIX FOR THIS ERROR:\n" + "\n".join(f"- {h}" for h in hints) if hints else "")


# Constructors whose positional arguments are points: a literal [x, y] there
# is the commonest render error, so it is padded to [x, y, 0] before rendering.
POINT_CLASSES = {"Polygon", "Polyline", "Line", "DashedLine", "Arrow", "DoubleArrow", "Vector", "Dot", "Dot3D",
                 "LabeledDot", "Elbow", "CubicBezier", "ArcBetweenPoints", "CurvedArrow", "Cross"}
POINT_KEYWORDS = {"start", "end", "point", "points", "arc_center"}


def pad_2d_points(code: str) -> str:
    """Turn literal 2-D points ([x, y] or np.array([x, y])) passed to point-
    taking constructors into 3-D ones. Returns the code unchanged when there is
    nothing to fix (or it doesn't parse)."""
    import ast as _ast

    def is_scalar(n):
        return isinstance(n, (_ast.Constant, _ast.Name, _ast.BinOp, _ast.UnaryOp, _ast.Attribute, _ast.Call)) and not (
            isinstance(n, _ast.Constant) and not isinstance(n.value, (int, float)))

    def pad(n):
        """n padded if it is a literal 2-D point, else None."""
        if isinstance(n, (_ast.List, _ast.Tuple)) and len(n.elts) == 2 and all(is_scalar(e) for e in n.elts) \
                and not any(isinstance(e, _ast.Call) and getattr(e.func, "attr", getattr(e.func, "id", "")) in ("c2p", "coords_to_point", "array") for e in n.elts):
            return type(n)(elts=[*n.elts, _ast.Constant(0)], ctx=n.ctx)
        if isinstance(n, _ast.Call) and getattr(n.func, "attr", "") == "array" and n.args:
            inner = pad(n.args[0])
            if inner is not None:
                n.args[0] = inner
                return n
        return None

    class Fix(_ast.NodeTransformer):
        changed = False

        def visit_Call(self, node):
            self.generic_visit(node)
            name = getattr(node.func, "id", getattr(node.func, "attr", ""))
            if name in POINT_CLASSES:
                for i, a in enumerate(node.args):
                    p = pad(a)
                    if p is not None:
                        node.args[i], self.changed = p, True
                for kw in node.keywords:
                    if kw.arg in POINT_KEYWORDS:
                        p = pad(kw.value)
                        if p is not None:
                            kw.value, self.changed = p, True
            elif name == "move_to" and node.args:
                p = pad(node.args[0])
                if p is not None:
                    node.args[0], self.changed = p, True
            return node

    try:
        tree = _ast.parse(code)
    except SyntaxError:
        return code
    f = Fix()
    tree = f.visit(tree)
    return _ast.unparse(tree) if f.changed else code


def drop_unknown_kwarg(code: str, error: str) -> str:
    """When a render failed on "unexpected keyword argument 'k'" at a line of
    the generated script, remove `k=` from the calls on that line. The option
    didn't exist anywhere in that class's chain, so dropping it keeps the
    scene's meaning, and it costs nothing (no model call). Returns the code
    unchanged when the error isn't that, or nothing matched."""
    import ast as _ast

    unknown = re.search(r"unexpected keyword argument '(\w+)'", error or "")
    repeated = re.search(r"keyword argument repeated: (\w+)", error or "")
    line = re.search(r"generated_scene\.py:(\d+)", error or "")
    if not (unknown or repeated) or not line:
        return code
    kw, at = (unknown or repeated).group(1), int(line.group(1))
    try:
        tree = _ast.parse(code)
    except SyntaxError:
        return code
    changed = False
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Call) and node.lineno <= at <= (node.end_lineno or node.lineno):
            if unknown:  # the class doesn't take it: drop it
                keep = [k for k in node.keywords if k.arg != kw]
            else:  # given twice: keep the last
                last = max((i for i, k in enumerate(node.keywords) if k.arg == kw), default=-1)
                keep = [k for i, k in enumerate(node.keywords) if k.arg != kw or i == last]
            if len(keep) != len(node.keywords):
                node.keywords, changed = keep, True
    return _ast.unparse(tree) if changed else code


FIX_PROMPT_TEMPLATE = textwrap.dedent("""\
The following Manim code failed to render.  Fix it.

The ERROR below often names ONE specific line as an example, but the rule
it describes applies to the WHOLE file. If the error describes a pattern
(for example, "a second matrix/title/heading appearing while an earlier
one is still on screen"), search the ENTIRE file for every other place
that same pattern occurs -- not just the named line -- and fix all of
them the same way (fade or remove the earlier mobject before the next one
appears). Fixing only the named line while an identical violation remains
later in the file will just fail again on the next pass with a new line
number.

Before returning, re-check every opening ``(``, ``[``, and ``{{`` in the
whole file has a matching close — nested calls (a VGroup built from a list
comprehension, a chain of .to_edge()/.next_to() calls) are the most common
place a closing bracket gets dropped. Return the COMPLETE corrected file,
not just the changed lines.

CODE:
```python
{code}
```

ERROR:
{error}

Output ONLY the corrected Python code.  No commentary.
""")

# Two real, already-verified scenes (fully filled templates) used as concrete
# style anchors in the codegen prompt rather than hand-authored prompt-only
# prose — few-shot grounding in the Manimator sense, but the examples are
# exactly the production code this app already renders, so there's nothing
# new to keep correct.
#
# Deliberately TWO, structurally unrelated examples (static polygon geometry
# vs. an animated coordinate-plane curve), not one: a single example was
# observed being copied wholesale onto unrelated topics with no obvious
# shape of their own (a right triangle with a/b/c labels, rendered for a
# question about the Jacobian matrix) — no amount of "this is style, not
# content" prose reliably stopped that on a small model. Two contrasting
# examples make the style/content distinction something the model can see
# rather than just be told, since neither one's literal shapes could
# possibly be "the" answer for a third, different topic.
_FEWSHOT_TEMPLATE_NAME, _FEWSHOT_PARAMS = TOPIC_TEMPLATE_MAP["pythagorean"]
FEWSHOT_EXAMPLE = fill_template(_FEWSHOT_TEMPLATE_NAME, _FEWSHOT_PARAMS).strip()

_FEWSHOT_TEMPLATE_NAME_2, _FEWSHOT_PARAMS_2 = TOPIC_TEMPLATE_MAP["derivative"]
FEWSHOT_EXAMPLE_2 = fill_template(_FEWSHOT_TEMPLATE_NAME_2, _FEWSHOT_PARAMS_2).strip()


class AnimationPipeline:
    """Orchestrates dynamic Manim animation generation."""

    def __init__(self) -> None:
        self._llm = LocalLLMEngine()
        self._executor = VisualizationExecutor()

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def generate(
        self,
        topic: str,
        context: str = "",
        *,
        learner_level: str = "teen",
        quality: str = "low",
        output_format: str = "gif",
    ) -> Optional[VisualizationPayload]:
        """Full pipeline: plan → code → render → (retry on error) → payload.

        Returns a VisualizationPayload with viz_type=manim on success, None on failure.
        """
        logger.info(f"AnimationPipeline.generate: topic={topic!r} level={learner_level!r}")

        # Phase 1: a curated template for this topic — fast and always correct.
        # These are hand-written for a general audience already, so the level
        # only shapes the LLM path below, not the template fast path.
        code = self._heuristic_code(topic, context)
        if code is not None:
            payload = self._render_with_retry(code, topic, "template", output_format=output_format)
            if payload is not None:
                return payload

        # Phase 2: LLM codegen for novel topics (creative but unreliable on
        # small local models). Try it, but never depend on it.
        if self._llm.is_available():
            # Concept-graph disambiguation only for the LLM path — the same
            # collision risk the graph exists to prevent elsewhere (e.g.
            # "Euler's Identity" vs. planar-graph "Euler's Formula"). Kept out
            # of Phase 1's heuristic keyword match above so it can't skew
            # template routing with stray related-concept words.
            from .concept_graph import get_concept_graph

            graph_context = get_concept_graph().context_for(topic)
            llm_context = f"{context}\n\n{graph_context}".strip() if graph_context else context
            plan = self._plan_scene(topic, llm_context, learner_level)
            llm_code = self._llm_generate(topic, llm_context, learner_level, plan)
            if llm_code is not None:
                payload = self._render_with_retry(llm_code, topic, "llm", output_format=output_format)
                if payload is not None:
                    return payload

        # Phase 3: guaranteed generic fallback — a hand-written scene that always
        # renders, so the learner gets a clean visual instead of a broken one.
        logger.info("AnimationPipeline: using guaranteed generic fallback")
        generic = build_generic_scene(topic, context)
        return self._render_with_retry(generic, topic, "generic", output_format=output_format)

    # ------------------------------------------------------------------
    # Phase 1: heuristic template selection
    # ------------------------------------------------------------------

    def _heuristic_code(self, topic: str, context: str) -> Optional[str]:
        """Match topic to a known template and fill it.

        Matches the topic only: callers now pass the tutor's full answer as
        context, and a paragraph of prose trips generic keywords ("limit",
        "approach", "sine", "vector") on almost any topic.
        """
        q = topic.lower()

        matched_key: Optional[str] = None
        for keywords, key in _TOPIC_KEYWORDS:
            if any(kw in q for kw in keywords):
                matched_key = key
                break

        if matched_key is None:
            return None

        entry = TOPIC_TEMPLATE_MAP.get(matched_key)
        if entry is None:
            return None

        template_name, params = entry
        if not params:
            # Some templates (e.g. EULER_CIRCLE) need no params
            from .manim_templates import get_template_code
            return get_template_code(template_name)

        try:
            code = fill_template(template_name, params)
            logger.info(f"AnimationPipeline: using template '{matched_key}'")
            return code
        except Exception as exc:
            logger.error(f"Template fill failed for '{matched_key}': {exc}")
            return None

    # ------------------------------------------------------------------
    # Phase 1.5: optional scene planning (see module docstring)
    # ------------------------------------------------------------------

    def _plan_scene(self, topic: str, context: str, learner_level: str) -> Optional[dict]:
        """Ask the LLM to storyboard the scene before writing any code.

        Best-effort and cheap: short timeout, short output, and any failure
        (timeout, malformed JSON, an obviously broken shape) just means
        codegen proceeds without a plan — exactly the old behavior. Never
        raises, never blocks the pipeline on a slow/weak model.

        num_predict=800 (was 400): the same max_tokens-caps-thinking issue
        fixed in _llm_generate applies here too — an abstract topic can burn
        this smaller budget on Claude's default thinking with nothing left
        for the actual JSON, silently discarding the plan more often than
        intended on exactly the topics it would help most. Kept well below
        codegen's budget on purpose — this stays the cheap, best-effort call
        it's designed to be, not a second full generation.
        """
        level_instruction = LEVEL_INSTRUCTIONS.get(learner_level, LEVEL_INSTRUCTIONS["teen"])
        try:
            raw = self._llm.chat(
                [
                    {"role": "system", "content": PLAN_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": PLAN_PROMPT_TEMPLATE.format(
                            level_instruction=level_instruction, topic=topic, context=context[:500]
                        ),
                    },
                ],
                task="codegen",
                timeout_seconds=45,
                num_predict=800,
                temperature=0.4,
                json_format=True,
            )
        except Exception as exc:  # noqa: BLE001 - planning is always optional
            logger.warning(f"AnimationPipeline: scene planning call failed: {exc}")
            return None
        if not raw:
            return None

        plan = self._parse_plan(raw)
        if plan is None:
            logger.warning("AnimationPipeline: scene plan was unusable, proceeding without one")
        else:
            logger.info(f"AnimationPipeline: planned {len(plan['beats'])} beats")
        return plan

    @staticmethod
    def _parse_plan(raw: str) -> Optional[dict]:
        """Validate the plan's shape; return None (not a partial plan) if it's off."""
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if not match:
            return None
        try:
            data = json.loads(match.group(0))
        except json.JSONDecodeError:
            return None
        beats = data.get("beats")
        if not isinstance(beats, list) or not (3 <= len(beats) <= 6):
            return None
        clean_beats = []
        total_seconds = 0.0
        for b in beats:
            if not isinstance(b, dict) or "shows" not in b:
                return None
            shows = str(b["shows"]).strip()[:120]
            try:
                seconds = float(b.get("seconds", 2.0))
            except (TypeError, ValueError):
                seconds = 2.0
            seconds = max(0.5, min(seconds, 6.0))
            total_seconds += seconds
            clean_beats.append({"shows": shows, "seconds": round(seconds, 1)})
        if total_seconds > 20:
            return None
        return {
            "beats": clean_beats,
            "key_equation": str(data.get("key_equation", ""))[:80],
            "metaphor": str(data.get("metaphor", ""))[:160],
        }

    @staticmethod
    def _format_plan(plan: Optional[dict]) -> str:
        if not plan:
            return ""
        lines = [f"{i+1}. {b['shows']} (~{b['seconds']}s)" for i, b in enumerate(plan["beats"])]
        block = "\nFollow this scene plan, beat by beat:\n" + "\n".join(lines)
        if plan.get("key_equation"):
            block += f"\nKey equation to end on: {plan['key_equation']}"
        if plan.get("metaphor"):
            block += f"\nMetaphor to anchor it: {plan['metaphor']}"
        return block + "\n"

    # ------------------------------------------------------------------
    # Phase 2: LLM code generation
    # ------------------------------------------------------------------

    def _llm_generate(
        self, topic: str, context: str, learner_level: str = "teen", plan: Optional[dict] = None
    ) -> Optional[str]:
        """Ask the local LLM (codegen model) to write a full Manim scene.

        One malformed response (prose instead of code, a truncated class)
        used to end the whole LLM phase immediately — the render-error retry
        loop only ever runs once code already exists, so a bad first response
        here fell straight through to the generic fallback with no second
        try. Retries once at a lower temperature before giving up, the same
        pattern used elsewhere in the pipeline (lesson.py, discovery.py).

        num_predict=4500 (was 2000, then 3500): current Claude models think
        by default, and num_predict caps that thinking on this app's
        Anthropic path (see providers.py's _anthropic_chat) — for a topic
        with no obvious simple shape (e.g. the Jacobian matrix, or Support
        Vector Machines), Claude has been observed spending the *entire*
        budget thinking and returning zero text, which silently falls back
        to local Ollama. Same fix as discovery.py's reasoning-model budget
        bump, applied here for the same reason.

        Raised again after the SVM case: Ollama's own fallback response was
        measured at 13,267 characters and still got cut off mid-statement at
        3500 tokens — the primary fix for *that* specific cause (a runaway
        cartesian-product mobject loop) is the new
        _validate_no_nested_element_loops check below, but a well-behaved,
        genuinely long scene can still need more room than 3500 tokens
        allows, so this is raised as a safety net alongside that check, not
        instead of it.
        """
        level_instruction = LEVEL_INSTRUCTIONS.get(learner_level, LEVEL_INSTRUCTIONS["teen"])
        messages = [
            {
                "role": "system",
                "content": CODEGEN_SYSTEM_PROMPT.format(
                    fewshot_example=FEWSHOT_EXAMPLE, fewshot_example_2=FEWSHOT_EXAMPLE_2
                ),
            },
            {
                "role": "user",
                "content": CODEGEN_PROMPT_TEMPLATE.format(
                    level_instruction=level_instruction,
                    topic=topic,
                    context=context[:800],
                    plan_block=self._format_plan(plan),
                ),
            },
        ]
        for attempt in range(2):
            raw = self._llm.chat(
                messages,
                task="codegen",
                timeout_seconds=150,
                num_predict=4500,
                num_ctx=12000,  # two fewshot examples + instructions need headroom
                temperature=0.3 if attempt == 0 else 0.15,
            )
            if not raw:
                logger.warning(f"AnimationPipeline: LLM returned no output (attempt {attempt + 1})")
                continue
            code = self._extract_python(raw)
            if code and "GeneratedScene" in code and "construct" in code:
                logger.info(f"AnimationPipeline: LLM generated valid-looking code (attempt {attempt + 1})")
                return code
            logger.warning(f"AnimationPipeline: LLM output did not contain GeneratedScene (attempt {attempt + 1})")

        return None

    def _llm_fix(self, code: str, error: str) -> Optional[str]:
        """Ask the LLM (codegen model) to fix broken Manim code.

        ``code[:2000]`` characters used to be shown here, but codegen's
        num_predict=2000 budget is in *tokens* — realistically 6000-8000+
        characters of Python — so a multi-beat scene routinely got truncated
        to roughly its first third before the model ever saw the error.
        Asking it to "fix and return the corrected code" from a prefix
        missing its own closing statements explains a repeat failure mode:
        each fix attempt reported a new unclosed-paren error at a *later*
        line than the last (68 -> 100 -> 121 in one observed run) — the
        model was reconstructing the unseen tail from scratch each time,
        introducing a fresh mistake in it, rather than actually fixing one.

        Raised again (8000 -> 14000 visible chars, num_predict 2500 -> 4000):
        a genuinely long generated scene (13,267 chars, from an SVM topic
        that tempted the model into a runaway cartesian-product mobject
        loop — see _validate_no_nested_element_loops) was still bigger than
        the old 8000-char window, so this call was hitting the exact same
        can't-see-the-whole-file problem the window was originally sized to
        avoid, just at a larger scale.
        """
        raw = self._llm.chat(
            [
                {
                    "role": "user",
                    "content": FIX_PROMPT_TEMPLATE.format(code=code[:14000], error=error_for_fix(error)),
                }
            ],
            task="codegen",
            timeout_seconds=180,
            # 12000 (was 4000): Claude spent all 4000 thinking on a story act
            # and wrote no code; local models stop on their own well before this.
            num_predict=12000,
            num_ctx=12000,  # up to 14000 chars of visible code needs headroom
            temperature=0.2,
        )
        if not raw:
            return None
        fixed = self._extract_python(raw)
        if fixed and "GeneratedScene" in fixed and "construct" in fixed:
            return fixed
        return None

    # ------------------------------------------------------------------
    # Phase 3: render with retry
    # ------------------------------------------------------------------

    def _render_with_retry(
        self,
        code: str,
        topic: str,
        source: str,
        output_format: str = "gif",
        max_retries: int = MAX_RETRIES,
        frame_rate: Optional[int] = None,
    ) -> Optional[VisualizationPayload]:
        """Render Manim code; on failure, try LLM fix up to max_retries times."""
        for attempt in range(1 + max_retries):
            logger.info(f"AnimationPipeline: render attempt {attempt + 1} (source={source})")
            padded = pad_2d_points(code)
            if padded != code:
                logger.info("AnimationPipeline: padded 2-D points to 3-D before rendering")
                code = padded

            # Fail fast on invalid/unsafe code before paying for a render
            validation_error = self._validate_code(code)
            if validation_error:
                logger.warning(f"AnimationPipeline: validation failed: {validation_error}")
                payload, error = None, validation_error
            else:
                payload, error = self._executor.execute_manim_detailed(
                    code, title=topic, output_format=output_format, frame_rate=frame_rate
                )
            if payload is not None:
                payload.data["pipeline_source"] = source
                payload.data["attempt"] = attempt + 1
                return payload

            # A misplaced keyword is fixed mechanically first: no model call needed.
            if attempt < max_retries:
                dropped = drop_unknown_kwarg(code, error or "")
                if dropped != code:
                    logger.info("AnimationPipeline: removed an option the class doesn't take, rendering again")
                    code, source = dropped, f"{source}+kwfix"
                    continue
            # On failure, feed the real render error back to the LLM
            if attempt < max_retries and self._llm.is_available():
                error_msg = error or f"Manim render failed on attempt {attempt + 1}"
                fixed = self._llm_fix(code, error_msg)
                if fixed:
                    code = fixed
                    source = f"llm_fix_{attempt + 1}"
                    continue
            break

        logger.error("AnimationPipeline: all render attempts failed")
        return None

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _validate_code(code: str) -> Optional[str]:
        """Static checks on generated code. Returns an error message or None.

        Catches syntax errors, disallowed imports (os, subprocess, …), and a
        missing GeneratedScene.construct before the expensive Manim render.
        """
        if not code or not code.strip():
            return "Empty code"
        try:
            tree = ast.parse(code)
            # compile() also catches what parsing lets through (a keyword
            # given twice in one call), which otherwise costs a full render.
            compile(tree, "generated_scene.py", "exec")
        except SyntaxError as exc:
            return f"SyntaxError: {exc.msg} (line {exc.lineno})\ngenerated_scene.py:{exc.lineno}"

        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    root = alias.name.split(".")[0]
                    if root not in ALLOWED_IMPORT_ROOTS:
                        return f"Forbidden import: {alias.name}. Only manim and numpy are allowed."
            elif isinstance(node, ast.ImportFrom):
                root = (node.module or "").split(".")[0]
                if root not in ALLOWED_IMPORT_ROOTS:
                    return f"Forbidden import: from {node.module}. Only manim and numpy are allowed."

        if "GeneratedScene" not in code:
            return "Missing class GeneratedScene(Scene)"
        if "def construct" not in code:
            return "GeneratedScene has no construct() method"

        latex_error = AnimationPipeline._validate_latex(tree)
        if latex_error:
            return latex_error
        title_error = AnimationPipeline._validate_title_width(tree)
        if title_error:
            return title_error
        asset_error = AnimationPipeline._validate_no_file_assets(tree)
        if asset_error:
            return asset_error
        overlap_error = AnimationPipeline._validate_title_overlap(tree)
        if overlap_error:
            return overlap_error
        anchor_error = AnimationPipeline._validate_text_anchor(tree)
        if anchor_error:
            return anchor_error
        matrix_error = AnimationPipeline._validate_matrix_overlap(tree)
        if matrix_error:
            return matrix_error
        nested_loop_error = AnimationPipeline._validate_no_nested_element_loops(tree)
        if nested_loop_error:
            return nested_loop_error
        duration_error = AnimationPipeline._validate_duration(tree)
        if duration_error:
            return duration_error
        return None

    @staticmethod
    def _validate_no_nested_element_loops(tree: ast.AST) -> Optional[str]:
        """Reject a mobject list built from a cartesian-product loop.

        Observed failure: asked to animate Support Vector Machines "live-
        solved", the model wrote
        ``[Dot(...) for i in range(len(class_1)) for j in range(len(class_2))]``
        — an O(n*m) cartesian product of two datasets, each Dot() call
        adding more code to lay out and animate. The resulting file (13k+
        characters for this one topic alone) blew straight through the
        codegen token budget and got cut off mid-statement, producing a
        SyntaxError that every subsequent LLM-fix attempt also failed to
        resolve (each fix has to rewrite the same oversized file and hits
        the same ceiling). Catching the pattern that *causes* the runaway
        length, rather than only raising the token budget to cover it, is
        the fix that generalizes — this exact failure could recur on any
        topic that tempts the model toward "compute it for real" instead of
        a small hand-picked example.

        A nested for-loop is only flagged within the SAME function scope —
        the FOURIER_SERIES template legitimately nests a nested-``def``'s
        summation loop (a scalar math helper called by ``axes.plot``, not a
        mobject-construction loop) inside an outer loop over approximation
        levels; that's a different function scope and must not be flagged.
        """
        for node in ast.walk(tree):
            if isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp)) and len(node.generators) >= 2:
                return (
                    "A list/set/generator comprehension has 2+ 'for' clauses (a "
                    "cartesian product) — this generates an uncontrolled, often huge, "
                    "number of mobjects. Use a small, fixed, hand-picked set of points "
                    "(5-8) instead of looping over two datasets."
                )
            if isinstance(node, ast.For):
                # Check each direct child statement for a nested For, without
                # descending into a nested function/lambda's own scope.
                stack = [stmt for stmt in node.body]
                while stack:
                    stmt = stack.pop()
                    if isinstance(stmt, ast.For):
                        return (
                            "A for-loop is nested inside another for-loop in the same "
                            "scope — this pattern generates an uncontrolled, often huge, "
                            "number of mobjects. Use a small, fixed, hand-picked set of "
                            "points (5-8) instead of looping over two datasets."
                        )
                    if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                        continue  # different scope — don't look inside
                    stack.extend(ast.iter_child_nodes(stmt))
        return None

    @staticmethod
    def _validate_duration(tree: ast.AST) -> Optional[str]:
        """Reject a scene whose estimated total runtime badly exceeds the
        15-second budget (rule 8 in CODEGEN_SYSTEM_PROMPT).

        Observed failure: a Nash-equilibrium scene rendered mathematically
        correct content but ran ~51s -- over 3x the stated budget -- because
        nothing ever checked duration; only content-correctness and layout
        were validated. Approximate, not exact: sums every ``self.wait(...)``
        / ``self.play(...)`` call inside ``construct()``, using a literal
        argument (``wait(2)``) or literal ``run_time=`` kwarg where given,
        else Manim's own default of 1 second for whichever call omits one. A
        run_time expressed as a variable or computed expression can't be
        resolved statically and is counted at that 1-second default, so this
        heuristic can only under-count a genuinely dynamic scene, never
        over-count -- same "miss an edge case rather than block legitimate
        code" spirit as the other heuristics in this file.
        """
        construct = None
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name == "construct":
                construct = node
                break
        if construct is None:
            return None

        def literal_seconds(node: Optional[ast.AST]) -> Optional[float]:
            if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
                return float(node.value)
            return None

        total = 0.0
        for stmt in construct.body:
            for sub in ast.walk(stmt):
                if not isinstance(sub, ast.Call):
                    continue
                func = sub.func
                if not (
                    isinstance(func, ast.Attribute)
                    and isinstance(func.value, ast.Name)
                    and func.value.id == "self"
                ):
                    continue
                if func.attr == "wait":
                    secs = literal_seconds(sub.args[0]) if sub.args else 1.0
                    total += secs if secs is not None else 1.0
                elif func.attr == "play":
                    run_time_kw = next((kw.value for kw in sub.keywords if kw.arg == "run_time"), None)
                    secs = literal_seconds(run_time_kw)
                    total += secs if secs is not None else 1.0

        BUDGET_SECONDS = 20.0  # rule says 15s; slack for this heuristic's approximation
        if total > BUDGET_SECONDS:
            return (
                f"Estimated total runtime is ~{total:.0f}s (summing self.wait()/"
                "self.play() durations), well over the 15-second budget. Cut a "
                "beat, shorten self.wait() calls, or lower run_time= on "
                "self.play() calls to bring the total under 15s."
            )
        return None

    @staticmethod
    def _validate_text_anchor(tree: ast.AST) -> Optional[str]:
        """Catch a long sentence or a matrix tethered via .next_to().

        Observed failure (text): a short-ish explanatory sentence positioned
        via ``.next_to(some_shape, ...)`` where ``some_shape`` sits near the
        edge of frame — the text isn't long enough to trip the title-width
        check, but inherits the shape's edge-adjacent position and runs
        off-frame with it. A short label (a number, a single word) via
        ``.next_to()`` is completely normal and not flagged — only a longer,
        sentence-like string chained with a ``.next_to(`` call is.

        Observed failure (matrix): the same thing happens to a
        ``Matrix(...)``/bracket-notation matrix positioned via
        ``.next_to(caption, DOWN)`` where ``caption`` was itself already
        near the bottom edge (e.g. a label placed with ``.to_edge(DOWN)``)
        — the matrix inherits that position and runs off the bottom of the
        frame. Matrices are always flagged when chained with ``.next_to()``
        regardless of size, since even a small one is too dense to safely
        guess a position for relative to an arbitrary other mobject.
        """
        LIMIT = 25
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            base = node
            has_next_to, has_long_text, has_matrix = False, False, False
            while isinstance(base, ast.Call):
                func = base.func
                if isinstance(func, ast.Attribute) and func.attr == "next_to":
                    has_next_to = True
                if isinstance(func, ast.Name) and func.id == "Matrix":
                    has_matrix = True
                if isinstance(func, ast.Name) and func.id in ("Text", "Tex", "MathTex"):
                    for arg in base.args:
                        if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                            if len(arg.value) > LIMIT:
                                has_long_text = True
                            if MATRIX_ENV_RE.search(arg.value):
                                has_matrix = True
                base = func.value if isinstance(func, ast.Attribute) else None
            if has_next_to and has_matrix:
                return (
                    "A matrix (Matrix(...) or bracket-notation MathTex) is positioned "
                    "with .next_to(...) on another mobject — if that mobject sits near "
                    "an edge, the matrix inherits that position and runs off-frame. "
                    "Anchor matrices to a fixed position instead (e.g. .move_to(ORIGIN) "
                    "or .to_edge(DOWN) directly, not relative to another mobject)."
                )
            if has_next_to and has_long_text:
                return (
                    "A sentence-length Text/MathTex is positioned with .next_to(...) "
                    "on another mobject — if that mobject sits near an edge, the text "
                    "runs off-frame with it. Anchor long text to a fixed position "
                    "instead (e.g. .to_edge(DOWN)), reserving .next_to() for short labels."
                )
        return None

    @staticmethod
    def _validate_no_file_assets(tree: ast.AST) -> Optional[str]:
        """Reject SVGMobject/ImageMobject — there are no asset files to load.

        No image or SVG assets exist in this sandbox, so any use of these
        classes fails at render time with an opaque path-resolution error
        (``seek_full_path_from_defaults``) well after the cheap checks above
        already ran. Unlike the title-width check this needs no heuristic —
        any use of these classes is guaranteed to fail here, always.
        """
        FILE_MOBJECTS = {"SVGMobject", "ImageMobject", "SVGPathMobject"}
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                if node.func.id in FILE_MOBJECTS:
                    return (
                        f"{node.func.id}(...) loads a file from disk — no asset files exist "
                        f"in this sandbox, so this will always fail. Build the shape from "
                        f"Manim primitives instead (Circle, Square, Line, Polygon, Arrow, …)."
                    )
        return None

    @staticmethod
    def _validate_title_overlap(tree: ast.AST) -> Optional[str]:
        """Catch a second top-anchored heading stacking on an uncleared first.

        A common failure: the scene assigns a Text()/Tex()/MathTex() mobject
        positioned at the top of frame (``.to_edge(UP)``), then later assigns
        another one the same way without fading or removing the first — the
        two render on top of each other as unreadable overlapping text.
        Walks ``construct()``'s top-level statements in source order (nested
        control flow isn't tracked — a cheap heuristic, not full data-flow
        analysis, same spirit as the checks above).
        """
        construct = None
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name == "construct":
                construct = node
                break
        if construct is None:
            return None

        def is_top_anchored_text(call: ast.AST) -> bool:
            has_text_base, has_top_edge = False, False
            node = call
            while isinstance(node, ast.Call):
                func = node.func
                if isinstance(func, ast.Name) and func.id in ("Text", "Tex", "MathTex"):
                    has_text_base = True
                if isinstance(func, ast.Attribute) and func.attr == "to_edge":
                    if any(isinstance(a, ast.Name) and a.id == "UP" for a in node.args):
                        has_top_edge = True
                node = func.value if isinstance(func, ast.Attribute) else None
            return has_text_base and has_top_edge

        def referenced_names(node: ast.AST) -> set:
            return {n.id for n in ast.walk(node) if isinstance(n, ast.Name)}

        on_screen: dict = {}  # var name -> line assigned
        for stmt in construct.body:
            for sub in ast.walk(stmt):
                if not isinstance(sub, ast.Call):
                    continue
                func = sub.func
                is_fadeout = isinstance(func, ast.Name) and func.id == "FadeOut"
                is_remove = isinstance(func, ast.Attribute) and func.attr == "remove"
                if is_fadeout or is_remove:
                    for name in referenced_names(sub):
                        on_screen.pop(name, None)

            if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Call):
                if is_top_anchored_text(stmt.value):
                    if on_screen:
                        uncleared = ", ".join(on_screen)
                        new_name = next(
                            (t.id for t in stmt.targets if isinstance(t, ast.Name)), "it"
                        )
                        return (
                            f"'{new_name}' (line {stmt.lineno}) is a second top-anchored "
                            f"heading while '{uncleared}' is still on screen — they'll "
                            f"overlap. FadeOut or remove the old one first."
                        )
                    for target in stmt.targets:
                        if isinstance(target, ast.Name):
                            on_screen[target.id] = stmt.lineno
        return None

    @staticmethod
    def _validate_matrix_overlap(tree: ast.AST) -> Optional[str]:
        """Catch a second matrix rendering while an earlier one is uncleared.

        Observed failure: a scene shows a matrix as a labeled entry grid,
        then later a *second* representation of the same matrix — a bracket-
        notation ``Matrix(...)`` or a ``MathTex`` with a
        ``\\begin{bmatrix}``/``\\begin{pmatrix}`` environment — without fading
        the first, and the two dense, overlapping renderings become
        unreadable together. Same walk-construct()-in-source-order pattern
        as ``_validate_title_overlap``, applied to matrix-shaped mobjects
        instead of top-anchored headings.
        """
        construct = None
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name == "construct":
                construct = node
                break
        if construct is None:
            return None

        def is_matrix_call(call: ast.AST) -> bool:
            node = call
            while isinstance(node, ast.Call):
                func = node.func
                if isinstance(func, ast.Name):
                    if func.id == "Matrix":
                        return True
                    if func.id in ("MathTex", "Tex"):
                        for arg in node.args:
                            if (
                                isinstance(arg, ast.Constant)
                                and isinstance(arg.value, str)
                                and MATRIX_ENV_RE.search(arg.value)
                            ):
                                return True
                node = func.value if isinstance(func, ast.Attribute) else None
            return False

        def referenced_names(node: ast.AST) -> set:
            return {n.id for n in ast.walk(node) if isinstance(n, ast.Name)}

        def is_deliberate_split(new_name: str, source_names: set, later_stmts: list) -> bool:
            """True if ``new_name`` is later built via
            ``TransformFromCopy(source, new_name)`` where ``source`` is one of
            the mobjects currently on screen.

            Observed false positive: a Cholesky/LU-style scene legitimately
            shows ``A`` "splitting" into ``L``/``L^T`` via
            ``TransformFromCopy(matA, matL)`` — A stays visible for that one
            beat by design (a copy morphs into the new matrix; the original
            is untouched), then gets faded once the split reads clearly. That
            deliberate, labeled overlap looks identical to the sloppy "forgot
            to fade the old matrix" mistake this check exists to catch. A
            TransformFromCopy sourced from an on-screen mobject is the
            structural signal that distinguishes the two.
            """
            for later in later_stmts:
                for sub in ast.walk(later):
                    if (
                        isinstance(sub, ast.Call)
                        and isinstance(sub.func, ast.Name)
                        and sub.func.id == "TransformFromCopy"
                        and len(sub.args) >= 2
                    ):
                        src, dst = sub.args[0], sub.args[1]
                        if (
                            isinstance(src, ast.Name)
                            and src.id in source_names
                            and isinstance(dst, ast.Name)
                            and dst.id == new_name
                        ):
                            return True
            return False

        on_screen: dict = {}
        for i, stmt in enumerate(construct.body):
            for sub in ast.walk(stmt):
                if not isinstance(sub, ast.Call):
                    continue
                func = sub.func
                is_fadeout = isinstance(func, ast.Name) and func.id == "FadeOut"
                is_remove = isinstance(func, ast.Attribute) and func.attr == "remove"
                if is_fadeout or is_remove:
                    for name in referenced_names(sub):
                        on_screen.pop(name, None)

            if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Call):
                if is_matrix_call(stmt.value):
                    new_name = next(
                        (t.id for t in stmt.targets if isinstance(t, ast.Name)), None
                    )
                    exempt = new_name and on_screen and is_deliberate_split(
                        new_name, set(on_screen), construct.body[i + 1 :]
                    )
                    if on_screen and not exempt:
                        uncleared = ", ".join(on_screen)
                        return (
                            f"'{new_name or 'it'}' (line {stmt.lineno}) is a second matrix "
                            f"representation while '{uncleared}' is still on screen — "
                            f"they'll overlap into an unreadable mess. FadeOut or remove "
                            f"the first matrix before showing the second."
                        )
                    for target in stmt.targets:
                        if isinstance(target, ast.Name):
                            on_screen[target.id] = stmt.lineno
        return None

    @staticmethod
    def _validate_title_width(tree: ast.AST) -> Optional[str]:
        """Catch a long, unscaled Text() literal before it overflows the frame.

        An 854px-wide frame at the default font size fits roughly 35
        characters; a title longer than that with no ``font_size`` override
        runs off both edges, which is exactly the failure this exists to
        catch cheaply, the same spirit as the LaTeX brace check above.
        A ``font_size`` kwarg is treated as "the author already sized this
        down on purpose" and skipped, so this only flags the common
        inadvertent case, not every long label.
        """
        LIMIT = 40
        for node in ast.walk(tree):
            if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)):
                continue
            if node.func.id != "Text":
                continue
            if any(kw.arg == "font_size" for kw in node.keywords):
                continue
            for arg in node.args:
                if isinstance(arg, ast.Constant) and isinstance(arg.value, str) and len(arg.value) > LIMIT:
                    snippet = arg.value[:40]
                    return (
                        f"Text(\"{snippet}…\") is {len(arg.value)} chars with no font_size "
                        f"override — it will overflow the frame. Shorten it, split it across "
                        f"two Text() lines, or add font_size=28."
                    )
        return None

    @staticmethod
    def _validate_latex(tree: ast.AST) -> Optional[str]:
        """Brace-balance check on every MathTex(...)/Tex(...) string literal.

        A small model asked to write LaTeX by hand very commonly drops a
        closing brace (e.g. `r"\\frac{a}{b"`), which Manim/LaTeX only
        reports as an opaque compile failure well into an expensive render.
        Catching the unbalanced case here — cheaply, with no external LaTeX
        toolchain — is the one piece of Math-To-Manim's static LaTeX check
        this pipeline can do without shipping a LaTeX compiler.
        """
        for node in ast.walk(tree):
            if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)):
                continue
            if node.func.id not in ("MathTex", "Tex"):
                continue
            for arg in node.args:
                if not (isinstance(arg, ast.Constant) and isinstance(arg.value, str)):
                    continue
                depth = 0
                for ch in arg.value:
                    if ch == "{":
                        depth += 1
                    elif ch == "}":
                        depth -= 1
                        if depth < 0:
                            break
                if depth != 0:
                    snippet = arg.value[:40]
                    return f"Unbalanced braces in {node.func.id}(r\"{snippet}…\")"
        return None

    @staticmethod
    def _extract_python(text: str) -> Optional[str]:
        """Extract Python code from LLM output, stripping markdown fences."""
        if not text:
            return None

        # Try to find fenced code block
        fence_match = re.search(
            r"```(?:python)?\s*\n(.*?)```", text, re.DOTALL
        )
        if fence_match:
            return fence_match.group(1).strip()

        # If the text already looks like Python, use it directly
        if "from manim import" in text or "class GeneratedScene" in text:
            lines = text.strip().splitlines()
            code_lines = []
            in_code = False
            for line in lines:
                if line.startswith("from manim") or line.startswith("import ") or line.startswith("class "):
                    in_code = True
                if in_code:
                    code_lines.append(line)
            if code_lines:
                return "\n".join(code_lines)

        return text.strip() if text.strip() else None
