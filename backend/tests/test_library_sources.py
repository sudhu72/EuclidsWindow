"""Library grounding never hands the model a file name to repeat; the learner
sees readable source titles instead."""
from app.ai import library as lib
from app.ai.library import LibraryService, source_title
from app.ai.skills import COMPACT_SKILL


def test_source_titles_read_like_titles():
    assert source_title("geometry-toolkit.md") == "Geometry toolkit"
    assert source_title("Beginning_and_Intermediate_Algebra.pdf") == "Beginning and Intermediate Algebra"
    assert source_title("docs/complex-numbers-toolkit.md") == "Complex numbers toolkit"
    assert source_title("szprecalculus07042013.pdf") == "Szprecalculus"


def test_grounding_block_has_no_file_names(monkeypatch):
    hits = [
        {"source": "geometry-toolkit.md", "page": 3, "text": "Slice the circle into wedges.", "distance": 0.2},
        {"source": "Beginning_and_Intermediate_Algebra.pdf", "page": 37, "text": "Distribute first.", "distance": 0.3},
    ]
    svc = LibraryService.__new__(LibraryService)
    monkeypatch.setattr(svc, "search", lambda q, k=3, where=None: hits, raising=False)
    text, sources = svc.ground("area of a circle", k=2)
    assert "Slice the circle" in text and ".md" not in text and ".pdf" not in text
    assert "never mention" in text.lower()
    assert sources == [{"title": "Geometry toolkit", "page": 3}, {"title": "Beginning and Intermediate Algebra", "page": 37}]


def test_standing_orders_no_longer_ask_to_cite():
    assert "mention the source" not in COMPACT_SKILL
    assert lib  # module import sanity
