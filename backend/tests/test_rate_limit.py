"""The rate limits still refuse a client past the limit, per route."""
from fastapi.testclient import TestClient

from app.main import app
from app.middleware import RateLimitMiddleware


def test_ai_posts_are_refused_past_the_limit(monkeypatch):
    monkeypatch.setattr(RateLimitMiddleware, "LIMITS", {"/api/ai/": 0, "/api/translate": 10, "/api/voice/speak": 10})
    with TestClient(app) as client:
        r = client.post("/api/ai/speech-to-math", json={"text": "x squared"})
        assert r.status_code == 429 and r.headers["Retry-After"] == "60"
        assert client.get("/api/learning/today").status_code == 200  # reads are never limited


def test_translation_and_read_aloud_are_limited_too(monkeypatch):
    monkeypatch.setattr(RateLimitMiddleware, "LIMITS", {"/api/ai/": 10, "/api/translate": 0, "/api/voice/speak": 0})
    with TestClient(app) as client:
        assert client.post("/api/translate", json={"text": "a circle", "lang": "hi"}).status_code == 429
        assert client.post("/api/voice/speak", json={"text": "a circle"}).status_code == 429
        assert client.get("/api/languages").status_code == 200
        # a passage longer than one lesson is refused outright
        monkeypatch.setattr(RateLimitMiddleware, "LIMITS", {"/api/ai/": 10, "/api/translate": 10, "/api/voice/speak": 10})
        assert client.post("/api/translate", json={"text": "x" * 9000, "lang": "hi"}).status_code == 422
