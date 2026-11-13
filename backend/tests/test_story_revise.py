"""Press-M revision of one act: manifest, act lookup, rewrite parsing, routes."""
import json

from fastapi.testclient import TestClient

import app.main as main_module
from app.ai import animation_story as st
from app.ai.animation_story import StoryAnimator, parse_act_revision
from app.main import app


def _story(n=4):
    return {"title": "T", "question": "Why?", "hook": "h", "question_type": "proof", "method": "derivation",
            "acts": [{"title": f"a{i}", "visual": "v", "narration": " ".join(["w"] * 40), "seconds": 9} for i in range(n)],
            "key_equation": "", "recap": "r"}


def test_parse_act_revision_keeps_old_when_thin_or_broken():
    old = {"title": "old", "visual": "v", "narration": "n", "seconds": 9}
    assert parse_act_revision("junk", old) is None
    assert parse_act_revision(json.dumps({"visual": "x", "narration": "too short"}), old) is None
    good = parse_act_revision(json.dumps({"visual": "a bigger square", "narration": " ".join(["w"] * 36)}), old)
    assert good["title"] == "old" and good["seconds"] == 9 and good["visual"] == "a bigger square"


def test_manifest_roundtrip_and_act_lookup(tmp_path, monkeypatch):
    monkeypatch.setattr(st, "ANIMATIONS_DIR", tmp_path)
    durations = {"job.part0.mp4": 5.0, "job.part1.mp4": 10.0, "job.part2.mp4": 12.0, "job.part5.mp4": 6.0}
    monkeypatch.setattr(StoryAnimator, "_duration", staticmethod(lambda p: durations[p.name]))
    for name in durations:
        (tmp_path / name).write_bytes(b"x")
    animator = StoryAnimator.__new__(StoryAnimator)
    story = _story()
    parts = [(int(n.split("part")[1].split(".")[0]), tmp_path / n) for n in durations]
    m = animator._write_manifest("job", "topic", "teen", story, parts)
    assert [p["kind"] for p in m["parts"]] == ["opening", "act", "act", "recap"]  # acts 3-4 failed, no parts
    assert m["total"] == 33.0
    loaded = StoryAnimator.load_manifest("job")
    assert loaded["story"]["acts"][0]["title"] == "a0"
    assert StoryAnimator.act_at(loaded, 2.0) == 0      # before the first act -> first act
    assert StoryAnimator.act_at(loaded, 7.0) == 0
    assert StoryAnimator.act_at(loaded, 20.0) == 1
    assert StoryAnimator.act_at(loaded, 30.0) == 1     # in the recap -> last act
    assert StoryAnimator.load_manifest("nope") is None


def test_routes_404_without_manifest_and_start_a_job(monkeypatch, tmp_path):
    monkeypatch.setattr(st, "ANIMATIONS_DIR", tmp_path)
    client = TestClient(app)
    assert client.get("/api/animations/zzz/story").status_code == 404
    assert client.post("/api/animations/zzz/revise", json={"feedback": "lost"}).status_code == 404

    (tmp_path / "job.story.json").write_text(json.dumps({
        "job_id": "job", "topic": "t", "level": "teen", "story": _story(),
        "parts": [{"k": 1, "kind": "act", "act_index": 0, "file": "job.part1.mp4", "start": 5.0, "duration": 10.0},
                  {"k": 2, "kind": "act", "act_index": 1, "file": "job.part2.mp4", "start": 15.0, "duration": 10.0}],
        "total": 25.0, "revisions": []}))
    assert client.get("/api/animations/job/story").json()["story"]["title"] == "T"

    started = {}

    def fake_start_task(title, work):
        started["title"] = title
        return {"id": "story-new", "status": "queued", "progress": 2, "scene_name": title,
                "stage": "Queued", "url": None, "format": None, "error": None}
    monkeypatch.setattr(main_module.manim_service, "start_task", fake_start_task)
    r = client.post("/api/animations/job/revise", json={"feedback": "too fast", "time": 17.0}).json()
    assert r["id"] == "story-new" and "act 2" in started["title"] and r["stage"].startswith("Revising act 2")
    assert client.post("/api/animations/job/revise", json={"feedback": "x", "act_index": 9}).status_code == 400
