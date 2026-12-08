"""The lesson streams: outline first, then each scene as it finishes, then done."""
import json

from fastapi.testclient import TestClient

from app.main import app
from app.routers import ai_media


def test_outline_then_scenes_then_done(monkeypatch):
    svc = ai_media.lesson_service
    monkeypatch.setattr(svc, "is_available", lambda: True)
    outline = {"title": "Circles", "topic": "area of a circle", "level": "teen",
               "sections": [{"title": f"S{i}", "type": "explain", "summary": ""} for i in range(3)]}
    monkeypatch.setattr(svc, "outline", lambda topic, level, prior="": outline)

    def scene(topic, level, title, stype, summary, prior=""):
        if title == "S1":
            raise RuntimeError("model hiccup")
        return {"type": stype, "narration": f"About {title}", "sources": []}

    monkeypatch.setattr(svc, "scene", scene)
    with TestClient(app) as client:
        with client.stream("POST", "/api/ai/lesson/stream", json={"topic": "area of a circle", "level": "teen"}) as r:
            frames = [json.loads(line[5:]) for line in r.iter_lines() if line.startswith("data:")]
    assert frames[0]["outline"]["title"] == "Circles"
    got = {f["scene"]: f["data"] for f in frames if "scene" in f}
    assert set(got) == {0, 1, 2} and got[1] is None and got[2]["narration"] == "About S2"
    assert frames[-1]["done"] and frames[-1]["conversation_id"]
