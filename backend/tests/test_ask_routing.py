"""Ask's routing by difficulty: which questions go to the cloud model, and that Ask honours it."""
import pytest
from fastapi.testclient import TestClient

from app.ai import engine as engine_mod
from app.ai.ask_routing import ASK_STREAM_OPTS, decide
from app.main import app


@pytest.mark.parametrize("question,level,route", [
    ("Prove that the square root of 2 is irrational.", "teen", "cloud"),
    ("Can you show that the angles of a triangle sum to 180?", "kids", "cloud"),
    ("Derive the quadratic formula", "adult", "cloud"),
    ("Why does a polynomial of degree n have at most n real roots?", "teen", "cloud"),
    ("Find the eigenvalues of [[2,1],[1,2]]", "college", "cloud"),
    ("What is the derivative of x^3?", "teen", "local"),
    ("How does compound interest work?", "adult", "local"),
    ("Why is 7 x 8 the same as 8 x 7?", "kids", "local"),
])
def test_hard_questions_go_to_the_cloud(question, level, route):
    assert decide(question, level, "difficulty")[0] == route


def test_routing_off_follows_the_feature_setting():
    assert decide("Prove it", "college", "off") == (None, "")
    assert decide("Prove it", "college", None) == (None, "")


def test_a_route_overrides_the_feature_choice(monkeypatch):
    eng = engine_mod.LocalLLMEngine()
    monkeypatch.setattr(eng._store, "get_effective_settings", lambda: {
        "llm_provider": "anthropic", "anthropic_api_key": "k", "cloud_features": []})
    assert eng._cloud_route() is None, "Ask is not ticked for the cloud"
    assert eng._cloud_route("cloud")[0] == "anthropic"
    assert eng._cloud_route("local") is None
    monkeypatch.setattr(eng._store, "get_effective_settings", lambda: {"llm_provider": "ollama"})
    assert eng._cloud_route("cloud") is None, "no cloud provider: stays local"


def test_ask_routes_a_hard_question_and_says_so(monkeypatch):
    from app.routers import tutor_stream

    calls = []

    def fake_stream(self, messages, route=None, stats=None, **opts):
        calls.append((route, opts))
        yield "An answer."

    monkeypatch.setattr(engine_mod.LocalLLMEngine, "chat_stream", fake_stream)
    monkeypatch.setattr("app.settings_store.SettingsStore.get_effective_settings", lambda self: {"ask_routing": "difficulty"})
    monkeypatch.setattr(tutor_stream._service, "build_reasoning_messages", lambda *a: [])
    body = {"question": "Prove that there are infinitely many primes", "learner_level": "teen", "skip_curated": True}
    r = TestClient(app).post("/api/ai/tutor/stream", json=body)
    assert '"route": "cloud"' in r.text and "asks for a proof" in r.text
    assert calls[-1][0] == "cloud" and calls[-1][1] == ASK_STREAM_OPTS
    r = TestClient(app).post("/api/ai/tutor/stream", json={**body, "question": "What is a derivative?"})
    assert '"route": "local"' in r.text and calls[-1][0] == "local"
