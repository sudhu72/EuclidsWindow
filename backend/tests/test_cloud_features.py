"""The cloud model is used only for the features chosen in Settings, and its use is counted."""
import asyncio

from fastapi.testclient import TestClient

from app.ai import cloud_usage as cu
from app.ai import engine as eng_mod
from app.main import app


def test_requests_are_named_by_feature():
    assert cu.feature_for_path("/api/ai/tutor/stream") == "ask"
    assert cu.feature_for_path("/api/translate") == "translation"
    assert cu.feature_for_path("/api/practice/proof-check") == "proofs"
    assert cu.feature_for_path("/api/practice/review") == "grading"
    assert cu.feature_for_path("/api/practice/prereqs") == "practice_help"
    assert cu.feature_for_path("/api/ai/lesson/stream") == "lessons"
    assert cu.feature_for_path("/api/something/new") == "other"


def test_the_balanced_default_keeps_frequent_features_local():
    assert cu.enabled_features({}) == cu.BALANCED
    for local in ("ask", "translation", "practice_help", "background", "notebook"):
        assert not cu.cloud_allowed({}, local)
    for cloud in ("lessons", "grading", "proofs", "other"):
        assert cu.cloud_allowed({}, cloud)
    assert cu.cloud_allowed({"cloud_features": ["ask"]}, "ask")
    assert not cu.cloud_allowed({"cloud_features": []}, "proofs")  # nothing: all local


def test_the_engine_asks_before_using_the_cloud(monkeypatch):
    e = eng_mod.LocalLLMEngine()
    base = {"llm_provider": "anthropic", "anthropic_api_key": "k", "cloud_llm_model": "claude-opus-5-5"}
    monkeypatch.setattr(e._store, "get_effective_settings", lambda: {**base, "cloud_features": ["proofs"]})
    token = cu.current_feature.set("proofs")
    try:
        assert e._cloud_route() is not None
    finally:
        cu.current_feature.reset(token)
    token = cu.current_feature.set("ask")
    try:
        assert e._cloud_route() is None  # Ask stays local
    finally:
        cu.current_feature.reset(token)


def test_the_feature_holds_through_a_request_and_its_threads(monkeypatch):
    seen = []
    from app.routers import translate as route

    def fake(text, lang, engine=None):
        seen.append(cu.current_feature.get())  # runs in asyncio.to_thread
        return text

    monkeypatch.setattr(route, "translate", fake)
    with TestClient(app) as c:
        c.post("/api/translate", json={"text": "hi", "lang": "hi"})
    assert seen == ["translation"]


def test_usage_is_counted_per_feature(monkeypatch, tmp_path):
    monkeypatch.setattr(cu, "_path", lambda: tmp_path / "cloud_usage.json")
    token = cu.current_feature.set("lessons")
    try:
        cu.record("anthropic", 1200, 300)
        cu.record("anthropic", 800, 200)
    finally:
        cu.current_feature.reset(token)
    s = cu.summary()
    assert s["lessons"]["today"] == {"calls": 2, "input_tokens": 2000, "output_tokens": 500}
    assert s["ask"]["week"]["calls"] == 0


def test_cost_is_estimated_per_model_across_providers(monkeypatch, tmp_path):
    from datetime import date

    monkeypatch.setattr(cu, "_path", lambda: tmp_path / "cloud_usage.json")
    for feature, model, inp, out in [("lessons", "claude-opus-5-5", 1_000_000, 100_000),   # $4 + $2
                                     ("grading", "gpt-5.4-mini", 2_000_000, 0),              # $1.50
                                     ("ask", "claude-haiku-4-5-20251001", 1_000_000, 0),     # dated id → $1
                                     ("ask", "local:euclid-tutor:raft1-ck200", 500_000, 200_000),  # local: free
                                     ("other", "some-new-model", 10, 10)]:                   # no price: flagged
        cu.record("x", inp, out, feature=feature, model=model)
    r = cu.report({}, days=30)
    assert r["today"]["cost"] == 8.5
    assert r["today"]["unpriced"] == ["some-new-model"]
    assert r["today"]["local_calls"] == 1 and r["today"]["cloud_calls"] == 4
    assert r["by_feature"][0]["id"] == "lessons" and r["by_feature"][0]["cost"] == 6.0
    local = next(m for m in r["by_model"] if m["local"])
    assert local["cost"] == 0 and local["input_tokens"] == 500_000
    assert r["month"]["projected_cost"] == round(8.5 / date.today().day * r["month"]["days_in_month"], 2)
    # a price set in the app overrides the default
    r2 = cu.report({"model_prices": {"some-new-model": {"input": 1_000_000, "output": 0}}}, days=30)
    assert r2["today"]["unpriced"] == [] and r2["today"]["cost"] == 18.5


def test_usage_rows_from_before_models_were_recorded_still_count(monkeypatch, tmp_path):
    import json
    from datetime import date

    path = tmp_path / "cloud_usage.json"
    path.write_text(json.dumps({date.today().isoformat(): {"proofs": {"calls": 1, "input_tokens": 1281, "output_tokens": 449}}}))
    monkeypatch.setattr(cu, "_path", lambda: path)
    assert cu.summary()["proofs"]["today"]["calls"] == 1
    r = cu.report({}, days=7)
    assert r["today"]["cloud_calls"] == 1 and r["today"]["unpriced"] == ["claude (model not recorded)"]
