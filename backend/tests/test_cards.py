"""Notebook cards: distilling, CRUD scoping, and the concept board."""
import json

from fastapi.testclient import TestClient

import app.routers.cards as cards_module
from app.ai.cards import _first_sentence, distill
from app.main import app


class _Engine:
    def __init__(self, reply=None, up=True):
        self.reply, self.up = reply, up

    def is_available(self):
        return self.up

    def chat_json(self, *a, **k):
        return self.reply


def test_distill_falls_back_to_first_sentence():
    out = distill(_Engine(up=False), "why?", "**Because** the areas match. Then more.", "Pythagoras")
    assert out["claim"] == "Because the areas match."
    out = distill(_Engine({"claim": "Is it so?"}), "q", "First sentence here. Second.", "t")
    assert out["claim"] == "First sentence here."  # a question is not a claim


def test_distill_uses_model_card():
    out = distill(_Engine({"claim": "  A negative times a negative is positive.  ", "evidence": "e", "concept": "integers"}),
                  "q", "answer text.", "t")
    assert out == {"claim": "A negative times a negative is positive.", "evidence": "e", "concept": "integers"}
    assert _first_sentence("") == ""


def test_card_crud_and_board_are_scoped(monkeypatch):
    monkeypatch.setattr(cards_module, "_engine", _Engine(up=False))
    with TestClient(app) as client:
        _crud_and_board(client)


def _crud_and_board(client):
    created = client.post("/api/cards", json={
        "claim": "The angles of a triangle sum to 180 degrees.", "evidence": "Draw a parallel line.",
        "topic": "triangle angle sum", "source": "chat"}).json()
    assert created["kind"] == "claim" and created["id"]
    q = client.post("/api/cards", json={"kind": "question", "claim": "Does this hold on a sphere?", "topic": "geometry"}).json()

    board = client.get("/api/cards/board").json()
    assert board["total"] >= 2
    assert any(x["id"] == q["id"] for x in board["questions"])
    assert any(any(c["id"] == created["id"] for c in s["cards"]) for s in board["sections"])

    patched = client.patch(f"/api/cards/{q['id']}", json={"status": "answered"}).json()
    assert patched["status"] == "answered"
    board = client.get("/api/cards/board").json()
    assert not any(x["id"] == q["id"] for x in board["questions"])

    assert client.get("/api/cards", params={"q": "sphere"}).json()[0]["id"] == q["id"]

    # A logged-in user does not see anonymous cards.
    import uuid
    email = f"cards_{uuid.uuid4().hex[:8]}@example.com"
    client.post("/api/auth/register", json={"email": email, "password": "secret123", "name": "C"})
    token = client.post("/api/auth/login", json={"email": email, "password": "secret123"}).json().get("access_token")
    if token:
        mine = client.get("/api/cards", headers={"Authorization": f"Bearer {token}"}).json()
        assert all(c["id"] not in (created["id"], q["id"]) for c in mine)

    for cid in (created["id"], q["id"]):
        assert client.delete(f"/api/cards/{cid}").json() == {"ok": True}
    assert client.delete(f"/api/cards/{q['id']}").status_code == 404


def test_distill_endpoint_resolves_concept(monkeypatch):
    monkeypatch.setattr(cards_module, "_engine", _Engine({"claim": "A prime has exactly two divisors.", "evidence": "2, 3, 5", "concept": "prime numbers"}))
    client = TestClient(app)
    out = client.post("/api/cards/distill", json={"question": "what is a prime", "answer": "A prime...", "topic": "prime numbers"}).json()
    assert out["claim"].startswith("A prime")
    assert out["concept_id"]  # 'prime numbers' resolves in the concept graph
