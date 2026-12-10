"""Render errors are summarised, matched to known fixes, and 2-D points are fixed before rendering."""
import ast

from app.ai.animation_pipeline import error_for_fix, fix_hints, pad_2d_points
from app.ai.executor import error_summary

RICH = """╭──────── Traceback (most recent call last) ────────╮
│ /tmp/tmpabc/generated_scene.py:81 in construct     │
│ ❱ 81 │   tri = Polygon([0, 0], [3, 0], [0, 4])        │
╰──────────────────────────────────────────────────╯
ValueError: could not broadcast input array from shape (1,2) into shape (1,3)"""


def test_the_summary_keeps_the_exception_and_the_line():
    s = error_summary(RICH)
    assert s.splitlines()[0] == "ValueError: could not broadcast input array from shape (1,2) into shape (1,3)"
    assert "generated_scene.py:81" in s and "│" not in s


def test_latex_errors_are_kept():
    s = error_summary("ValueError: latex error converting to dvi.\n! LaTeX Error: Unicode character θ (U+03B8)")
    assert "Unicode character θ" in s


def test_known_errors_get_their_fix():
    assert "3-D" in fix_hints(RICH)[0]
    assert "Axes" in fix_hints("TypeError: Mobject.__init__() got an unexpected keyword argument 'y_range'")[0]
    assert "\\theta" in fix_hints("! LaTeX Error: Unicode character θ")[0]
    assert fix_hints("something new went wrong") == []
    shown = error_for_fix("ValueError: boom\n\n" + "x" * 3000 + "\nlast line")
    assert shown.startswith("ValueError: boom") and shown.rstrip().endswith("last line") and len(shown) < 1500


def test_2d_points_are_padded_where_points_belong():
    code = ("tri = Polygon([0, 0], [3, 0], np.array([0, 4]))\n"
            "d = Dot([1, 2]); l = Line(start=[0, 0], end=[2, -1]); s = Square().move_to([1, 1])\n"
            "p = Dot(axes.c2p(1, 2)); pair = [1, 2]; ok = Dot([1, 2, 0])\n")
    out = pad_2d_points(code)
    ast.parse(out)
    assert "Polygon([0, 0, 0], [3, 0, 0], np.array([0, 4, 0]))" in out
    assert "Dot([1, 2, 0])" in out and "Line(start=[0, 0, 0], end=[2, -1, 0])" in out and "move_to([1, 1, 0])" in out
    assert "axes.c2p(1, 2)" in out and "pair = [1, 2]" in out  # graph coordinates and non-points untouched


def test_code_with_nothing_to_fix_is_returned_as_is():
    code = "class GeneratedScene(Scene):\n    def construct(self):\n        self.add(Dot(ORIGIN))  # a comment\n"
    assert pad_2d_points(code) == code
    assert pad_2d_points("def broken(:") == "def broken(:"


def test_an_option_the_class_doesnt_take_is_removed_from_its_line():
    from app.ai.animation_pipeline import drop_unknown_kwarg

    code = ("class GeneratedScene(Scene):\n"
            "    def construct(self):\n"
            "        a = Line(LEFT, RIGHT, color=BLUE, dash_length=0.1)\n"
            "        b = DashedLine(LEFT, RIGHT, dash_length=0.1)\n")
    err = "TypeError: Mobject.__init__() got an unexpected keyword argument 'dash_length'\n/tmp/x/generated_scene.py:3 in construct"
    out = drop_unknown_kwarg(code, err)
    assert "Line(LEFT, RIGHT, color=BLUE)" in out
    assert "DashedLine(LEFT, RIGHT, dash_length=0.1)" in out  # only the line the error names
    assert drop_unknown_kwarg(code, "ValueError: something else") == code
    assert "fill_opacity" in fix_hints("unexpected keyword argument 'opacity'")[0]


def test_hints_for_numpy_type_errors_and_axes_grid():
    assert "3-D arrays" in fix_hints("UFuncTypeError: ufunc 'add' did not contain a loop with signature matching types")[0]
    assert "NumberPlane" in fix_hints("AttributeError: Axes object has no attribute 'grid'")[0]


def test_a_keyword_given_twice_is_caught_before_rendering_and_fixed():
    from app.ai.animation_pipeline import AnimationPipeline, drop_unknown_kwarg

    code = ("from manim import *\n"
            "class GeneratedScene(Scene):\n"
            "    def construct(self):\n"
            "        ax = Axes(x_range=[0, 5], axis_config={'color': BLUE}, axis_config={'include_ticks': True})\n")
    err = AnimationPipeline._validate_code(code)
    assert err and "keyword argument repeated" in err and "generated_scene.py:4" in err
    out = drop_unknown_kwarg(code, err)
    assert out.count("axis_config") == 1 and "include_ticks" in out  # the last one kept
    assert AnimationPipeline._validate_code(out) is None
