"""The generation rate limit still refuses a client past the limit."""
from fastapi.testclient import TestClient

from app.main import app
from app.middleware import RateLimitMiddleware


def test_ai_posts_are_refused_past_the_limit(monkeypatch):
    monkeypatch.setattr(RateLimitMiddleware, "MAX_REQUESTS", 0)
    with TestClient(app) as client:
        r = client.post("/api/ai/speech-to-math", json={"text": "x squared"})
        assert r.status_code == 429 and r.headers["Retry-After"] == "60"
        assert client.get("/api/learning/today").status_code == 200  # reads are never limited
