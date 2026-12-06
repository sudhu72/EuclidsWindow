"""A follow-up keeps the earlier topic: "this equation" after a lesson on
Euler's identity must not be grounded in Algebra."""
from app.ai.service import GenerativeTutorService
from app.routers.tutor_stream import _focus, _merge_history

LESSON = {"role": "assistant", "content": 'In the lesson "Euler\'s Identity" (on: Why does e^(iπ) + 1 = 0?), scene "Core Idea"'}
FOLLOW = "But how did anyone arrive at this equation? Explained step by step."


def test_lesson_framing_survives_the_session_memory():
    session = [{"role": "user", "content": FOLLOW}]
    merged = _merge_history([LESSON], session)
    assert merged[0] == LESSON and merged[-1]["content"] == FOLLOW
    assert "e^(iπ)" in _focus(FOLLOW, merged)


def test_just_ask_follow_up_uses_the_earlier_question():
    hist = [{"role": "user", "content": "Why does e^(iπ) + 1 = 0?"}, {"role": "assistant", "content": "Because..."}, {"role": "user", "content": FOLLOW}]
    assert _focus(FOLLOW, hist).startswith("Why does e^(iπ)")
    assert _focus("What is a prime?", [{"role": "user", "content": "What is a prime?"}]) == ""


def test_grounding_follows_the_topic_not_the_word_equation():
    svc = GenerativeTutorService()
    focus = _focus(FOLLOW, [LESSON])
    msgs = svc.build_reasoning_messages(FOLLOW, [LESSON], None, "teen", focus)
    system, user = msgs[0]["content"], msgs[1]["content"]
    assert "Focus concept: Algebra" not in system and "Focus concept: Linear Equations" not in system
    assert "Euler" in system
    assert "We were discussing" in user and "e^(iπ)" in user
