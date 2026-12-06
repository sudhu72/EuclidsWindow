"""Speech-to-text inside the app: Whisper via faster-whisper, on the server.

Voice input used to depend on Voicebox (a desktop app that has to be running
on the same machine) or on the browser's recognizer (absent in Firefox,
sent to Google in Chrome). This runs in the app's own server, so every
browser gets the same recognizer and nothing else needs installing.

The model (default base.en, int8 on CPU, about 145 MB) downloads once into
data/state, which is a Docker volume, and loads in the background at
startup. A maths prompt nudges Whisper toward the words students say when
dictating maths ("squared", "square root", "over", "theta").
"""
from __future__ import annotations

import io
import os
import threading
from typing import Optional

from ..logging_config import logger

MODEL = os.environ.get("STT_MODEL", "base.en")
MATH_PROMPT = (
    "Maths dictation: x squared plus three x equals ten. The fraction a over b. "
    "Square root of two. Pi r squared. Sine theta, cosine, tangent. Two x is greater than or equal to six. "
    "x sub one. Point A at three four. Triangle ABC. New line. Read it."
)


class SpeechRecognizer:
    def __init__(self) -> None:
        self._model = None
        self._error: Optional[str] = None
        self._loading = False
        self._lock = threading.Lock()

    def status(self) -> dict:
        return {"engine": "whisper", "model": MODEL, "ready": self._model is not None,
                "loading": self._loading, "error": self._error}

    def load_in_background(self) -> None:
        if self._model is None and not self._loading:
            threading.Thread(target=self._load, daemon=True, name="stt-load").start()

    def _load(self) -> None:
        with self._lock:
            if self._model is not None:
                return
            self._loading = True
            try:
                from faster_whisper import WhisperModel

                root = os.environ.get("STT_MODEL_DIR") or os.path.join(
                    os.path.dirname(__file__), "..", "..", "data", "state", "whisper")
                self._model = WhisperModel(MODEL, device="cpu", compute_type="int8", download_root=root)
                self._error = None
                logger.info(f"Speech recognition ready ({MODEL})")
            except Exception as exc:  # noqa: BLE001 - reported through status(), never fatal
                self._error = str(exc)[:300]
                logger.warning(f"Speech recognition unavailable: {exc}")
            finally:
                self._loading = False

    def transcribe(self, audio: bytes) -> str:
        """Text for one short recording (any format ffmpeg/PyAV can decode)."""
        if self._model is None:
            self._load()
        if self._model is None:
            raise RuntimeError(self._error or "speech model not available")
        with self._lock:  # one decode at a time keeps CPU use bounded
            segments, _ = self._model.transcribe(
                io.BytesIO(audio), language="en", beam_size=3, vad_filter=True,
                initial_prompt=MATH_PROMPT, condition_on_previous_text=False,
            )
            return " ".join(s.text.strip() for s in segments).strip()


_recognizer: Optional[SpeechRecognizer] = None


def get_recognizer() -> SpeechRecognizer:
    global _recognizer
    if _recognizer is None:
        _recognizer = SpeechRecognizer()
    return _recognizer
