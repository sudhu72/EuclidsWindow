"""Translation keeps the mathematics, caches, and says which languages the app speaks."""
from fastapi.testclient import TestClient

from app.ai import translate as tr
from app.main import app


class FakeEngine:
    """Pretends to translate: prefixes each passage, keeping (or, when told, breaking) its formulas."""

    def __init__(self, break_maths=False):
        self.calls, self.break_maths = 0, break_maths

    def chat(self, messages, **kw):
        self.calls += 1
        assert kw.get("task") == "translate"
        body = messages[-1]["content"]
        return "[hi] " + (body.replace("$x^2$", "$x2$") if self.break_maths else body)


def _fresh(monkeypatch, tmp_path):
    monkeypatch.setattr(tr, "_store", lambda: tmp_path / "translations.json")
    tr._cache.clear()


def test_translates_by_paragraph_and_caches(monkeypatch, tmp_path):
    _fresh(monkeypatch, tmp_path)
    text = "First paragraph with $x^2$.\n\n" + "Second paragraph. " * 150
    e = FakeEngine()
    out = tr.translate(text, "hi", engine=e)
    assert e.calls == 2 and out.count("[hi]") == 2 and "$x^2$" in out and "\n\n" in out
    again = FakeEngine()
    assert tr.translate(text, "hi", engine=again) == out and again.calls == 0
    tr._cache.clear()  # the disk copy survives a restart
    assert tr.translate(text, "hi", engine=again) == out and again.calls == 0


def test_a_passage_whose_maths_changed_stays_in_english(monkeypatch, tmp_path):
    _fresh(monkeypatch, tmp_path)
    out = tr.translate("Square it: $x^2$.", "hi", engine=FakeEngine(break_maths=True))
    assert out == "Square it: $x^2$."


def test_english_is_untouched_and_unknown_languages_refused(monkeypatch, tmp_path):
    _fresh(monkeypatch, tmp_path)
    e = FakeEngine()
    assert tr.translate("Hello", "en", engine=e) == "Hello" and e.calls == 0
    try:
        tr.translate("Hello", "xx", engine=e)
        assert False
    except ValueError:
        pass


def test_languages_and_voices_api(monkeypatch, tmp_path):
    _fresh(monkeypatch, tmp_path)
    monkeypatch.setattr(tr, "translate", lambda text, lang, engine=None: f"<{lang}> {text}")
    from app.routers import translate as route

    monkeypatch.setattr(route, "translate", tr.translate)
    with TestClient(app) as c:
        langs = {x["code"]: x for x in c.get("/api/languages").json()["languages"]}
        assert langs["hi"]["voice"] == "app" and langs["ta"]["voice"] == "browser" and langs["de"]["native"] == "Deutsch"
        assert c.post("/api/translate", json={"text": "A circle", "lang": "ta"}).json()["text"] == "<ta> A circle"
        assert c.post("/api/translate", json={"text": "A circle", "lang": "xx"}).status_code == 400
        # Tamil has no Kokoro voice: the speak endpoint says so, and the browser speaks it
        assert c.post("/api/voice/speak", json={"text": "வட்டம்", "lang": "ta"}).status_code == 422

