"""Question-type classification and teaching-method selection for story mode."""

import json

from app.ai import teaching_method as tm
from app.ai.animation_story import STORY_PLAN_PROMPT_TEMPLATE, parse_story


def test_heuristic_picks_the_obvious_type():
    assert tm.classify_heuristic("Prove that the angles of a triangle sum to 180") == "proof"
    assert tm.classify_heuristic("How do I complete the square?") == "procedure"
    assert tm.classify_heuristic("Why does 0.999... equal 1? It can't, surely") == "conceptual_change"
    assert tm.classify_heuristic("How did the Babylonians find square roots?") == "narrative"
    assert tm.classify_heuristic("Why does compound interest grow so fast?") == "mechanism"
    assert tm.classify_heuristic("What is a derivative?") == "concept"
    assert tm.classify_heuristic("Pythagoras") == "concept"


def test_every_type_maps_to_a_known_method_with_rules():
    for qtype in tm.QUESTION_TYPES:
        method = tm.method_for(qtype)
        assert method in tm.METHODS
        assert "Teaching method:" in tm.METHODS[method]["rules"]


def test_normalize_clamps_unknown_names_and_unfit_methods():
    assert tm.normalize("Conceptual Change", None) == ("conceptual_change", "case")
    assert tm.normalize("nonsense", "nonsense") == ("concept", "simulation")
    assert tm.normalize("proof", "story") == ("proof", "derivation")      # a proof is never a story
    assert tm.normalize("concept", "story") == ("concept", "simulation")  # the small-model favourite
    assert tm.normalize("concept", "case") == ("concept", "case")
    assert tm.normalize("narrative", "simulation") == ("narrative", "story")


class _LLM:
    def __init__(self, reply=None, fail=False):
        self.reply, self.fail = reply, fail

    def is_available(self):
        return True

    def chat(self, *a, **k):
        if self.fail:
            raise RuntimeError("down")
        return self.reply


def test_classify_uses_llm_answer_and_adds_question_mark():
    llm = _LLM(json.dumps({"question": "Why must the squares add up", "question_type": "proof", "method": "derivation"}))
    out = tm.classify(llm, "Pythagoras")
    assert out == {"question": "Why must the squares add up?", "question_type": "proof", "method": "derivation"}


def test_classify_falls_back_to_heuristic_when_llm_fails_or_babbles():
    assert tm.classify(_LLM(fail=True), "Prove that root 2 is irrational")["method"] == "derivation"
    assert tm.classify(_LLM("no json here"), "How do I factor a quadratic?")["method"] == "procedure"
    assert tm.classify(None, "What is a prime?") == {"question": "", "question_type": "concept", "method": "simulation"}


def test_parse_story_carries_question_and_method():
    raw = {
        "title": "T", "question": "Why does it work", "hook": "h", "question_type": "proof", "method": "derivation",
        "acts": [{"title": f"a{i}", "visual": "v", "narration": " ".join(["w"] * 40), "seconds": 9} for i in range(4)],
        "key_equation": "", "recap": "r",
    }
    story = parse_story(json.dumps(raw))
    assert story["question"] == "Why does it work"
    assert (story["question_type"], story["method"]) == ("proof", "derivation")
    assert "question_block" in STORY_PLAN_PROMPT_TEMPLATE


def test_plan_prompt_carries_prior_knowledge(monkeypatch):
    from app.ai.animation_story import StoryAnimator
    import app.ai.animation_story as st

    captured = {}

    class _LLM:
        def is_available(self):
            return True

        def chat(self, messages, **k):
            captured["user"] = messages[1]["content"]
            return "{}"

    monkeypatch.setattr("app.ai.concept_graph.get_concept_graph", lambda: type("G", (), {"context_for": lambda self, q: ""})())
    a = StoryAnimator.__new__(StoryAnimator)
    a._llm = _LLM()
    a._plan("t", "", "teen", {"question": "", "question_type": "concept", "method": "simulation"},
            prior_knowledge="Already solid: hops on a number line.")
    assert "What this learner already knows" in captured["user"] and "number line" in captured["user"]
    assert st  # module imported
