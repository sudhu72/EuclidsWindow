"""The tutor model eval: questions, judging, scoring, advice, and the background job."""
import json
import time

import pytest
from fastapi.testclient import TestClient

from app.ai import tutor_eval
from app.ai.tutor_eval import advise, combine, load_questions, loops, summarise
from app.main import app


def test_the_question_set_covers_every_area_at_every_level():
    qs = load_questions()
    assert len(qs) == 32 and len({q["id"] for q in qs}) == 32
    areas = {q["area"] for q in qs}
    assert len(areas) == 8
    for a in areas:
        assert sorted(q["level"] for q in qs if q["area"] == a) == ["adult", "college", "kids", "teen"], a
    quick = load_questions("quick")
    assert len(quick) == 8 and {q["area"] for q in quick} == areas
    assert all(q["reference"].strip() and q["question"].strip() for q in qs)


def test_loops():
    s = "The derivative measures the slope of the curve. "
    assert loops(s * 3) and not loops(s * 2 + "Something else entirely here, longer than thirty.")


def test_the_stricter_judge_decides_correctness():
    yes = dict(correct="yes", answers=True, level_fit=5, clarity=4, error="")
    no = dict(correct="no", answers=True, level_fit=3, clarity=4, error="wrong root")
    v = combine({"claude": yes, "local": no})
    assert v["correct"] == 0.0 and v["disagree"] and v["level_fit"] == 4.0
    assert combine({"claude": yes, "local": None})["correct"] == 1.0, "a judge with no verdict is left out"
    assert combine({"claude": yes, "local": {**yes, "correct": "minor"}}) == dict(
        correct=0.5, level_fit=5.0, clarity=4.0, answers=True, disagree=False)
    assert combine({})["correct"] is None


def test_grade_parses_and_rejects():
    g = tutor_eval._grade('Sure: {"correct": "Minor", "answers": true, "level_fit": 9, "clarity": "x", "error": ""}')
    assert g == dict(correct="minor", answers=True, level_fit=5, clarity=3, error="")
    assert tutor_eval._grade('{"correct": "maybe"}') is None and tutor_eval._grade(None) is None


def row(area="Algebra", level="teen", correct=1.0, total=10.0, timed_out=False, error=None, loop=False, disagree=False):
    return dict(id=f"{area}-{level}", area=area, level=level, question="q", text="" if timed_out or error else "a",
                ttft_s=1.0, total_s=total, timed_out=timed_out, error=error, loops=loop,
                verdict=dict(correct=None if timed_out or error else correct, level_fit=4.0, clarity=4.0,
                             answers=True, disagree=disagree))


def test_a_timed_out_answer_counts_as_wrong_and_is_not_rated():
    s = summarise([row(correct=1.0), row(timed_out=True, total=180.0)])
    assert s["correct"] == 0.5 and s["timeouts"] == 1 and s["failed"] == 1
    assert s["total_median_s"] == 10.0, "timing is of finished answers"
    assert s["by_area"]["Algebra"]["n"] == 2


def report(rows, model="qwen3:4b-instruct"):
    return dict(model=model, limit_s=180, summary=summarise(rows))


def test_advice_when_all_is_well():
    adv = advise(report([row(area=a, correct=1.0) for a in "ABCDEFGH"]))
    assert [a["kind"] for a in adv] == ["ok"]


def test_advice_on_timeouts_points_at_speed_not_tuning():
    adv = advise(report([row(timed_out=True, total=180.0) for _ in range(6)] + [row(), row()]))
    assert adv[0]["kind"] == "speed" and "6 of 8" in adv[0]["finding"]
    assert "tuning" not in {a["kind"] for a in adv}


def test_advice_suggests_tuning_only_for_a_weak_area():
    rows = [row(area=a, level=lv, correct=1.0) for a in "ABCDEF" for lv in ("teen", "adult")]
    rows += [row(area="Geometry", level=lv, correct=0.0) for lv in ("teen", "adult")]
    adv = advise(report(rows))
    tuning = [a for a in adv if a["kind"] == "tuning"]
    assert len(tuning) == 1 and tuning[0]["finding"].startswith("Geometry: 0% correct") and tuning[0]["link"] == "tuning"


def test_advice_on_general_weakness_is_a_model_change_not_tuning():
    adv = advise(report([row(area=a, correct=0.0) for a in "ABCDEFGH"]))
    kinds = [a["kind"] for a in adv]
    assert "model" in kinds and "tuning" not in kinds


def test_advice_on_loops_in_a_tuned_model_says_switch_back():
    adv = advise(report([row(loop=True), row()], model="euclid-tutor:v3"))
    assert any(a["kind"] == "loops" and "back to the base model" in a["action"] for a in adv)


def test_advice_flags_a_regression_against_the_last_run():
    before = report([row(correct=1.0) for _ in range(4)])
    after = report([row(correct=1.0), row(correct=0.0), row(correct=0.0), row(correct=1.0)])
    assert any(a["kind"] == "regression" for a in advise(after, before))


@pytest.fixture
def runs_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(tutor_eval, "RUNS", tmp_path / "runs")
    return tmp_path / "runs"


def wait_for_end(client, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        st = client.get("/api/eval/tutor/status").json()
        if not st["running"]:
            return st
        time.sleep(0.05)
    raise AssertionError("the run did not finish")


def test_a_run_answers_judges_saves_and_advises(runs_dir, monkeypatch):
    def fake_answer(q, limit_s, routing=False):
        slow = q.get("id") == "geo-college"
        return dict(text="" if slow else "an answer", ttft_s=0.5, total_s=200.0 if slow else 5.0,
                    timed_out=slow, error=None, loops=False)
    seen = []
    monkeypatch.setattr(tutor_eval, "answer", fake_answer)
    monkeypatch.setattr(tutor_eval, "claude_judge", lambda: lambda p: seen.append(p) or '{"correct": "yes", "answers": true, "level_fit": 5, "clarity": 5, "error": ""}')
    monkeypatch.setattr(tutor_eval, "local_judge", lambda: lambda p: '{"correct": "minor", "answers": true, "level_fit": 4, "clarity": 4, "error": "slip"}')
    monkeypatch.setattr("app.ai.engine.LocalLLMEngine._model_for_task", lambda self, task: "qwen3:4b-instruct")

    client = TestClient(app)
    assert client.post("/api/eval/tutor", json={"size": "quick", "limit_s": 60}).status_code == 200
    st = wait_for_end(client)
    assert st["phase"] == "done", st
    rep = client.get(f"/api/eval/tutor/runs/{st['report_id']}").json()
    assert rep["model"] == "qwen3:4b-instruct" and rep["judges_used"] == ["claude", "local"]
    assert len(rep["results"]) == 8 and len(seen) == 7, "the timed-out answer is not judged"
    assert "Reference answer" in seen[0]
    s = rep["summary"]
    assert s["timeouts"] == 1 and s["correct"] == round(7 * 0.5 / 8, 3)
    assert rep["advice"]
    runs = client.get("/api/eval/tutor/runs").json()["runs"]
    assert runs[0]["id"] == rep["id"] and runs[0]["n"] == 8
    assert json.loads((runs_dir / f"{rep['id']}.json").read_text())["id"] == rep["id"]


def test_one_run_at_a_time_and_cancel(runs_dir, monkeypatch):
    monkeypatch.setattr(tutor_eval, "answer", lambda q, limit_s, routing=False: time.sleep(0.2) or dict(
        text="a", ttft_s=0.1, total_s=0.2, timed_out=False, error=None, loops=False))
    monkeypatch.setattr("app.ai.engine.LocalLLMEngine._model_for_task", lambda self, task: "m")
    client = TestClient(app)
    assert client.post("/api/eval/tutor", json={"size": "full"}).status_code == 200
    assert client.post("/api/eval/tutor", json={"size": "quick"}).status_code == 409
    assert client.post("/api/eval/tutor/cancel").json() == {"cancelled": True}
    assert wait_for_end(client)["phase"] == "cancelled"
    assert client.get("/api/eval/tutor/runs").json()["runs"] == []


def test_bad_requests(runs_dir):
    client = TestClient(app)
    assert client.post("/api/eval/tutor", json={"judges": ["gpt"]}).status_code == 422
    assert client.post("/api/eval/tutor", json={"size": "huge"}).status_code == 422
    assert client.get("/api/eval/tutor/runs/../../etc").status_code == 404
    assert client.get("/api/eval/tutor/runs/nope").status_code == 404


def test_advice_on_scattered_mistakes_asks_for_the_full_set_first():
    # the live quick run of Dec 11: 62% correct, one question per area
    rows = [row(area=a, correct=c) for a, c in zip("ABCDEFGH", (0.5, 1, 0, 0.5, 1, 1, 0.5, 0.5))]
    adv = advise(report(rows))
    assert [a["kind"] for a in adv] == ["mistakes"] and "Run the full set" in adv[0]["action"]
    # the same 62% with the mistakes rotating through areas and levels, so none clusters
    pattern = (1, 0.5, 1, 0)
    full = [row(area=a, level=lv, correct=pattern[(i + j) % 4])
            for i, a in enumerate("ABCDEFGH") for j, lv in enumerate(("kids", "teen", "college", "adult"))]
    adv = advise(report(full))
    assert [a["kind"] for a in adv] == ["mistakes"] and "spread across areas" in adv[0]["action"]


def test_advice_names_a_tuned_model_in_use():
    adv = advise(report([row(area=a, correct=1.0) for a in "ABCDEFGH"], model="euclid-tutor:raft1-ck200"))
    assert [a["kind"] for a in adv] == ["tuned"] and "qwen3:4b-instruct" in adv[0]["action"]


def test_advice_on_answers_cut_off_at_the_length_cap():
    rows = [row(area=a, correct=1.0) for a in "ABCDEFGH"]
    for r in rows[:3]:
        r["truncated"] = True
    adv = advise(report(rows))
    assert adv[0]["kind"] == "length" and adv[0]["finding"].startswith("3 answers stopped mid-sentence")


def test_an_answer_reports_its_route_model_and_truncation(monkeypatch):
    """answer() streams through the engine with Ask's settings and the route chosen."""
    seen = {}

    class Engine:
        def chat_stream(self, messages, route=None, stats=None, timeout_seconds=None, **opts):
            seen.update(route=route, opts=opts)
            stats.update(model="qwen3:4b-instruct", done_reason="length")
            yield "Part one. "
            yield "Part two"

    monkeypatch.setattr("app.ai.engine.LocalLLMEngine", Engine)
    monkeypatch.setattr(tutor_eval, "_service", lambda: type("S", (), {"build_reasoning_messages": lambda self, *a: []})())
    q = {"question": "Prove that there are infinitely many primes.", "level": "college"}
    plain = tutor_eval.answer(q, 60)
    assert seen["route"] == "local" and seen["opts"]["num_predict"] == 2000
    assert plain["truncated"] and plain["answered_by"] == "qwen3:4b-instruct" and plain["text"] == "Part one. Part two"
    routed = tutor_eval.answer(q, 60, routing=True)
    assert seen["route"] == "cloud" and routed["route"] == "cloud" and "proof" in routed["route_reason"]


def test_one_wrong_answer_and_two_slips_is_not_a_weak_area():
    # the routed qwen3 run of Dec 11: Calculus 50% (one wrong, two slips, one right) against 78%
    rows = [row(area=a, level=lv, correct=1.0) for a in "ABCDEF" for lv in ("kids", "teen", "college", "adult")]
    rows += [row(area="Calculus", level=lv, correct=c) for lv, c in zip(("kids", "teen", "college", "adult"), (0, 0.5, 1, 0.5))]
    assert "tuning" not in {a["kind"] for a in advise(report(rows))}
    rows[-1]["verdict"]["correct"] = 0.0  # a second clearly wrong answer makes it a pattern
    assert any(a["kind"] == "tuning" and a["finding"].startswith("Calculus") for a in advise(report(rows)))


def test_one_level_only():
    kids = load_questions("kids")
    assert len(kids) == 8 and {q["level"] for q in kids} == {"kids"} and len({q["area"] for q in kids}) == 8
    rows = [row(area=a, level="kids", correct=c) for a, c in zip("ABCDEFGH", (1, 1, 0.5, 1, 0, 1, 1, 0.5))]
    adv = advise({**report(rows), "size": "kids"})
    assert adv[0]["kind"] == "mistakes" and "one level only" in adv[0]["action"]
