"""Practice written for a syllabus topic: checked, banked, served topic by topic, credited to the topic."""
from fastapi.testclient import TestClient

from app.ai import syllabus as sy
from app.ai import syllabus_practice as sp
from app.main import app


class FakeEngine:
    """Writes a problem for the topic; the independent solve agrees unless told not to."""

    def __init__(self, agree=True, start=0):
        self.agree, self.writes, self.briefs = agree, start, []

    def is_available(self):
        return True

    def chat_json(self, messages, **kw):
        if messages[0]["content"] == sp.WRITE_SYSTEM:
            self.writes += 1
            self.briefs.append(messages[1]["content"])
            # genuinely different problems each time (the bank refuses repeats)
            shapes = ["x^2 + {n}", "\\frac{{x^3 - 8}}{{x - 2}} + {n}", "\\sqrt{{x + 7}} \\cdot {n}", "(2x + 1)^{n}", "\\sin(\\pi x) + {n}x"]
            expr = shapes[(self.writes - 1) % len(shapes)].format(n=self.writes)
            return {"problem": f"Find $\\lim_{{x\\to 2}} {expr}$.", "answer": str(4 + self.writes),
                    "solution": "Substitute.", "objective": "Determine limits using algebraic properties."}
        return {"working": "...", "answer": str(4 + self.writes) if self.agree else "0"}


def _setup(monkeypatch, tmp_path, agree=True):
    monkeypatch.setattr(sy, "_store_path", lambda: tmp_path / "syllabi.json")
    monkeypatch.setattr(sp.SyllabusProblems, "_grounding", lambda self, s, t: "")
    units = sy.merge([
        {"unit_number": "1", "unit_title": "Limits", "topic_number": "1.1", "topic_title": "Defining limits",
         "objectives": ["Represent limits analytically."]},
        {"unit_number": "1", "unit_title": "Limits", "topic_number": "1.2", "topic_title": "Limit laws",
         "objectives": ["Determine limits using algebraic properties."]},
    ])
    for t in units[0]["topics"]:
        t["concept"] = "limit"
    s = {"id": "abc", "title": "Calc", "source": "ced.pdf", "units": units, "tags": [], "exclude_tags": [], "published": True}
    sy.save(s)
    engine = FakeEngine(agree)
    bank = sp.SyllabusProblems(engine=engine)
    monkeypatch.setattr(sp, "_instance", bank)
    return s, units[0]["topics"], bank, engine


def test_written_for_the_topic_checked_and_banked(monkeypatch, tmp_path):
    s, topics, bank, engine = _setup(monkeypatch, tmp_path)
    p = bank.write("abc", topics[1]["id"])
    assert p and p["id"].startswith(f"syl/abc/{topics[1]['id']}/") and p["syllabus_ref"] == f"abc/{topics[1]['id']}"
    assert "Determine limits using algebraic properties." in engine.briefs[0] and "TOPIC: 1.2 Limit laws" in engine.briefs[0]
    assert p["note"].startswith("This assesses:") and p["concept"] == "limit"
    assert sp.SyllabusProblems(engine=engine).get(p["id"]) == p  # survives a restart
    # served from the bank, unseen first; written anew when all are seen
    assert bank.next("abc", topics[1]["id"], set(), top_up=False)["id"] == p["id"]
    again = bank.next("abc", topics[1]["id"], {p["id"]}, top_up=False)
    assert again and again["id"] != p["id"]


def test_a_problem_the_second_solve_disagrees_with_is_dropped(monkeypatch, tmp_path):
    s, topics, bank, engine = _setup(monkeypatch, tmp_path, agree=False)
    assert bank.write("abc", topics[0]["id"]) is None and bank.for_topic("abc", topics[0]["id"]) == []


def test_next_topic_stays_until_solid_then_moves_on():
    s = {"id": "abc", "units": [{"number": "1", "title": "L", "topics": [
        {"id": "u1t1", "number": "1.1", "title": "a", "include": True, "tags": []},
        {"id": "u1t2", "number": "1.2", "title": "b", "include": True, "tags": []},
        {"id": "u1t3", "number": "1.3", "title": "c", "include": True, "tags": []}]}], "exclude_tags": []}
    assert sp.next_topic(s, {}, []) == "u1t1"
    assert sp.next_topic(s, {"u1t1": "shaky"}, ["syl/abc/u1t2/x1"]) == "u1t2"   # stays on the topic being practised
    assert sp.next_topic(s, {"u1t1": "solid", "u1t2": "solid"}, ["syl/abc/u1t2/x1"]) == "u1t3"  # solid: next one


def test_practice_api_serves_a_topic_and_grading_credits_it(monkeypatch, tmp_path):
    s, topics, bank, engine = _setup(monkeypatch, tmp_path)
    monkeypatch.setattr(sp.SyllabusProblems, "_top_up", lambda self, sid, tid, n=2: None)
    with TestClient(app) as c:
        p = c.get("/api/practice/next", params={"source": "syllabus", "pick": f"syllabus-topic:abc/{topics[1]['id']}"}).json()
        assert p["id"].startswith(f"syl/abc/{topics[1]['id']}/") and p["source"] == "syllabus"
        assert p["note"].startswith("This assesses:")
        # the stream with no topic picks the first topic that isn't solid
        q = c.get("/api/practice/next", params={"source": "syllabus"}).json()
        assert q["id"].startswith(f"syl/abc/{topics[0]['id']}/")
        assert c.get("/api/syllabi/abc/practice").json() == {topics[0]["id"]: 1, topics[1]["id"]: 1}

    from app.routers import practice as route

    added = []

    class DB:
        def add(self, ev): added.append(ev)

    route._record_mastery(DB(), None, bank.get(p["id"]), "teen", {"want": 3, "have": 3, "plan": 3, "execute": 3}, True)
    assert added and all(ev.source_ref.startswith(f"syllabus:abc/{topics[1]['id']}|practice:") for ev in added)
    assert {ev.concept_key for ev in added} == {"limit"}


def test_two_writers_to_the_bank_lose_nothing(monkeypatch, tmp_path):
    s, topics, bank, engine = _setup(monkeypatch, tmp_path)
    other = sp.SyllabusProblems(engine=FakeEngine(start=2))  # e.g. a preparation run in another process
    a = bank.write("abc", topics[0]["id"])
    b = other.write("abc", topics[0]["id"])
    c = bank.write("abc", topics[1]["id"])
    ids = {p["id"] for p in sp.SyllabusProblems(engine=engine)._bank}
    assert {a["id"], b["id"], c["id"]} <= ids


def test_a_repeat_in_other_words_is_spotted():
    a = r"Find \(\displaystyle \lim_{x\to 3} \frac{x^2-9}{\sqrt{x+1}-2}\)."
    b = "Evaluate the limit using limit theorems and algebraic manipulation:\n\\[ \\lim_{x\\to 3}\\frac{x^{2}-9}{\\sqrt{x+1}\; -\; 2}\\]"
    assert sp.is_repeat(b, [a])
    assert not sp.is_repeat(r"Find \(\lim_{x\to 0} \frac{\sin 5x}{x}\).", [a])
    assert not sp.is_repeat(r"Find \(\lim_{x\to 4} \frac{x^2-16}{\sqrt{x}-2}\).", [a])
