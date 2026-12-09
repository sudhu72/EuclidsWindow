"""Speech-to-maths fallback and the in-app speech recognizer route."""
from fastapi.testclient import TestClient

import app.routers.assist as assist
import app.routers.voice as voice
from app.main import app


class _Engine:
    def __init__(self, reply):
        self.reply = reply

    def is_available(self):
        return True

    def chat_json(self, *a, **k):
        return self.reply


def test_speech_to_math_returns_latex_and_refuses_prose(monkeypatch):
    with TestClient(app) as client:
        monkeypatch.setattr(assist, "_engine", _Engine({"latex": "$\\frac{2}{3}x-5\\le 12$"}))
        r = client.post("/api/ai/speech-to-math", json={"text": "two thirds of x minus five is at most twelve"})
        assert r.status_code == 200 and r.json()["latex"] == "\\frac{2}{3}x-5\\le 12"
        monkeypatch.setattr(assist, "_engine", _Engine({"latex": "I could not understand the request"}))
        assert client.post("/api/ai/speech-to-math", json={"text": "hmm"}).status_code == 422


def test_transcribe_uses_the_app_recognizer(monkeypatch):
    class _Rec:
        def transcribe(self, data):
            assert data == b"fake-audio"
            return "x squared plus one"

        def status(self):
            return {"engine": "whisper", "ready": True}

    monkeypatch.setattr(voice, "get_recognizer", lambda: _Rec())
    with TestClient(app) as client:
        r = client.post("/api/voice/transcribe", files={"audio": ("speech.webm", b"fake-audio", "audio/webm")})
        assert r.json() == {"text": "x squared plus one", "engine": "whisper"}
        assert client.post("/api/voice/transcribe", files={"audio": ("e.webm", b"", "audio/webm")}).status_code == 400


def test_speak_returns_wav_from_the_app_voice(monkeypatch):
    import app.ai.narration as narration

    monkeypatch.setattr(narration, "speak_wav", lambda text, voice, speed, lang="en": b"RIFF....WAVE" if text.strip() else None)
    with TestClient(app) as client:
        r = client.post("/api/voice/speak", json={"text": "x squared plus one", "speed": 0.9})
        assert r.status_code == 200 and r.headers["content-type"] == "audio/wav" and r.content.startswith(b"RIFF")
        assert client.post("/api/voice/speak", json={"text": "  "}).status_code == 400
        monkeypatch.setattr(narration, "speak_wav", lambda *a: None)
        assert client.post("/api/voice/speak", json={"text": "hello"}).status_code == 503
