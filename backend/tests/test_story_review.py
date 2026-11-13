"""The audience-reviewer pass can only improve a storyboard, never lose one."""

import json

from app.ai.animation_story import parse_story
from app.ai.story_review import review_story


def _story(n=4, words=40):
    return parse_story(json.dumps({
        "title": "T", "question": "Why?", "hook": "h", "question_type": "proof", "method": "derivation",
        "acts": [{"title": f"a{i}", "visual": "v", "narration": " ".join(["w"] * words), "seconds": 9} for i in range(n)],
        "key_equation": "", "recap": "r",
    }))


class _LLM:
    def __init__(self, reply=None, fail=False):
        self.reply, self.fail = reply, fail
        self.calls = 0

    def chat(self, *a, **k):
        self.calls += 1
        if self.fail:
            raise RuntimeError("down")
        return self.reply


def test_pass_keeps_the_story():
    story = _story()
    out, problems = review_story(_LLM(json.dumps({"verdict": "pass", "notes": "fine"})), story, "", parse_story)
    assert out is story and problems == []


def test_failure_and_babble_keep_the_story():
    story = _story()
    assert review_story(_LLM(fail=True), story, "", parse_story) == (story, [])
    assert review_story(_LLM("not json"), story, "", parse_story) == (story, [])


def test_valid_revision_is_adopted_and_keeps_method():
    story = _story()
    revised = dict(story, hook="better hook")
    revised["acts"] = [dict(a, title="fixed") for a in story["acts"]]
    reply = {"verdict": "revise", "problems": ["act 1 gave the answer"], "story": revised}
    out, problems = review_story(_LLM(json.dumps(reply)), story, "", parse_story)
    assert out["hook"] == "better hook" and out["acts"][0]["title"] == "fixed"
    assert (out["question_type"], out["method"], out["question"]) == ("proof", "derivation", "Why?")
    assert problems == ["act 1 gave the answer"]


def test_thin_or_truncated_revision_is_rejected():
    story = _story(n=5)
    too_short = dict(story, acts=story["acts"][:2])
    reply = {"verdict": "revise", "problems": ["x"], "story": too_short}
    out, problems = review_story(_LLM(json.dumps(reply)), story, "", parse_story)
    assert out is story and problems == ["x"]
    thin = dict(story, acts=[dict(a, narration="too short") for a in story["acts"]])
    out, _ = review_story(_LLM(json.dumps({"verdict": "revise", "story": thin})), story, "", parse_story)
    assert out is story


def test_review_prompt_carries_the_method_rules():
    llm = _LLM(json.dumps({"verdict": "pass"}))
    captured = {}

    def chat(messages, **k):
        captured["user"] = messages[1]["content"]
        return llm.reply
    llm.chat = chat
    review_story(llm, _story(), "LEVEL. ", parse_story)
    assert "STEP-BY-STEP DERIVATION" in captured["user"] and captured["user"].startswith("LEVEL. ")
