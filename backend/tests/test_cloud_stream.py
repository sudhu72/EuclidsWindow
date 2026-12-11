"""Streamed answers come from the cloud provider when one is set, else the local model."""
from app.ai import engine as eng_mod
from app.ai import providers


def _engine(monkeypatch, route):
    e = eng_mod.LocalLLMEngine()
    monkeypatch.setattr(e, "_cloud_route", lambda route_=None: route)
    return e


def test_the_cloud_streams_when_configured(monkeypatch):
    seen = {}

    def fake_stream(provider, model, key, messages, **kw):
        seen.update(provider=provider, model=model, max_tokens=kw.get("max_tokens"))
        yield from ["The angle ", "is right."]

    monkeypatch.setattr(eng_mod, "cloud_stream", fake_stream)
    e = _engine(monkeypatch, ("anthropic", "claude-opus-5-5", "k"))
    monkeypatch.setattr(e, "base_url", None)  # the local model must not be asked
    assert "".join(e.chat_stream([{"role": "user", "content": "Why?"}], num_predict=1200)) == "The angle is right."
    assert seen == {"provider": "anthropic", "model": "claude-opus-5-5", "max_tokens": 1200}


def test_a_cloud_stream_that_fails_falls_back_to_the_local_model(monkeypatch):
    monkeypatch.setattr(eng_mod, "cloud_stream", lambda *a, **kw: iter(()))  # failed before any text
    e = _engine(monkeypatch, ("anthropic", "claude-opus-5-5", "k"))

    class Resp:  # Ollama's newline-delimited JSON stream
        def __iter__(self):
            yield b'{"message": {"content": "local "}, "done": false}\n'
            yield b'{"message": {"content": "answer"}, "done": true}\n'
        def __enter__(self): return self
        def __exit__(self, *a): return False

    import urllib.request

    monkeypatch.setattr(urllib.request, "urlopen", lambda *a, **kw: Resp())
    monkeypatch.setattr(e, "provider", "ollama")
    monkeypatch.setattr(e, "base_url", "http://ollama")
    assert "".join(e.chat_stream([{"role": "user", "content": "Why?"}])) == "local answer"


def test_provider_stream_errors_end_quietly(monkeypatch):
    def boom(*a, **kw):
        raise RuntimeError("400 credit balance too low")
        yield  # pragma: no cover

    monkeypatch.setattr(providers, "_anthropic_stream", boom)
    assert list(providers.cloud_stream("anthropic", "m", "k", [{"role": "user", "content": "x"}])) == []


def test_anthropic_request_splits_the_system_prompt_and_floors_tokens():
    req = providers._anthropic_request("m", [{"role": "system", "content": "Be brief."}, {"role": "user", "content": "Hi"}], 300)
    assert req["system"] == "Be brief." and req["messages"] == [{"role": "user", "content": "Hi"}]
    assert req["max_tokens"] == providers.ANTHROPIC_MIN_MAX_TOKENS
    assert "system" not in providers._anthropic_request("m", [{"role": "user", "content": "Hi"}], 300)
