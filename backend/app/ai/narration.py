"""Offline voice-over for story animations (Kokoro-82M via kokoro-onnx).

The app's spoken output elsewhere uses the browser's Web Speech API, which
can't be baked into a video file, so story videos synthesize their narration
on the server. Kokoro is small (82M parameters), Apache-2.0 for code and
weights, runs on CPU through onnxruntime (already a dependency via Chroma),
and synthesizes roughly 8x faster than real time in the container.

Everything here is best-effort: if the package or model files are missing,
``available()`` is False and videos are rendered silent, exactly as before.
"""
import os
import re
import threading
from pathlib import Path
from typing import Optional

from ..logging_config import logger

MODEL_DIR = Path(os.environ.get("TTS_MODEL_DIR", "/app/models/kokoro"))
MODEL_FILE = MODEL_DIR / "kokoro-v1.0.onnx"
VOICES_FILE = MODEL_DIR / "voices-v1.0.bin"

# Voices are blends of Kokoro's voice styles: mixing the best-rated voices
# smooths the metallic edges a single voice can have and sounds warmer.
VOICE_PRESETS = {
    "warm": ("Warm (US)", [("af_heart", 0.6), ("af_bella", 0.4)]),
    "clear": ("Clear (US)", [("af_heart", 1.0)]),
    "calm": ("Calm (US, male)", [("am_michael", 0.55), ("am_fenrir", 0.45)]),
    "british": ("British", [("bf_emma", 0.5), ("bf_isabella", 0.5)]),
    "british_male": ("British (male)", [("bm_george", 0.5), ("bm_fable", 0.5)]),
}
VOICE = os.environ.get("TTS_VOICE", "warm")
# Natural pacing: a breath after sentences and a short one after commas;
# 0.95 is a teacher's pace rather than a newsreader's.
SENTENCE_PAUSE, CLAUSE_PAUSE, BASE_SPEED = 0.38, 0.14, 0.95
# Slower for younger learners; a touch quicker for adults.
SPEED = {"kids": 0.9, "teen": 1.0, "college": 1.0, "adult": 1.05}

_lock = threading.Lock()
_kokoro = None
_failed = False


def _engine():
    global _kokoro, _failed
    if _kokoro is not None or _failed:
        return _kokoro
    with _lock:
        if _kokoro is None and not _failed:
            try:
                from kokoro_onnx import Kokoro

                _kokoro = Kokoro(str(MODEL_FILE), str(VOICES_FILE))
                logger.info(f"Narration: Kokoro loaded from {MODEL_DIR}")
            except Exception as exc:  # noqa: BLE001 - narration is optional
                _failed = True
                logger.warning(f"Narration unavailable ({exc}); videos will be silent")
    return _kokoro


def available() -> bool:
    return _engine() is not None


_styles: dict = {}


def _style(preset: str):
    """The blended style vector for a preset (a Kokoro voice id also works)."""
    engine = _engine()
    if preset in _styles:
        return _styles[preset]
    mix = VOICE_PRESETS.get(preset, (None, [(preset, 1.0)]))[1]
    try:
        style = sum(engine.get_voice_style(v) * w for v, w in mix)
    except Exception:  # noqa: BLE001 - unknown voice: fall back to the default blend
        style = sum(engine.get_voice_style(v) * w for v, w in VOICE_PRESETS["warm"][1])
    _styles[preset] = style
    return style


_EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F]")

_SPOKEN = [
    (r"π", " pi "), (r"θ", " theta "), (r"Δ", " delta "), (r"√", " square root of "),
    (r"²", " squared"), (r"³", " cubed"), (r"\^2\b", " squared"), (r"\^3\b", " cubed"),
    (r"≈", " is about "), (r"≠", " is not equal to "), (r"≤", " is at most "), (r"≥", " is at least "),
    (r"×", " times "), (r"÷", " divided by "), (r"→", " to "), (r"∞", " infinity "),
    (r"\bdy/dx\b", "d y by d x"), (r"\be\.g\.", "for example"), (r"\bi\.e\.", "that is"),
    (r"[`*_#$\\{}]", " "),
]


def speakable(text: str) -> str:
    """Turn a caption into something the TTS reads naturally."""
    out = _EMOJI.sub(" ", text or "")
    out = re.sub(r"https?://\S+", " a link ", out)
    out = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s+", "", out, flags=re.M)  # list markers
    out = re.sub(r"\n{2,}|\n(?=[A-Z])", ". ", out)  # paragraph breaks are pauses
    out = re.sub(r"\.\s*\.", ".", out)
    out = re.sub(r"([:;,!?])\s*\.", r"\1", out)  # "Core idea:" + paragraph break
    for pattern, repl in _SPOKEN:
        out = re.sub(pattern, repl, out)
    return " ".join(out.split())


def synthesize(text: str, out_path: Path, learner_level: str = "teen", stretch: float = 1.0) -> Optional[float]:
    """Write a WAV of ``text`` to ``out_path``; return its duration in seconds.

    ``stretch`` < 1 speaks more slowly (e.g. 0.9 = 10% slower) to fill a scene.
    """
    text = speakable(text)
    engine = _engine()
    if not text or engine is None:
        return None
    try:
        import soundfile as sf

        with _lock:  # one synthesis at a time: acts are generated in parallel
            speed = SPEED.get(learner_level, 1.0) * stretch * BASE_SPEED
            audio, sr = engine.create(text, voice=_style(VOICE), speed=speed, lang="en-us",
                                      sentence_pause=SENTENCE_PAUSE, clause_pause=CLAUSE_PAUSE)
        sf.write(str(out_path), audio, sr)
        return len(audio) / sr
    except Exception as exc:  # noqa: BLE001
        logger.warning(f"Narration failed for {text[:60]!r}: {exc}")
        return None


# Languages Kokoro speaks with a voice trained on that language: code -> (Kokoro lang, voice).
# Others (Tamil, German, ...) are spoken by the browser's own voices, which have the right accent.
LANG_VOICES = {
    "hi": ("hi", "hf_alpha"),
    "fr": ("fr-fr", "ff_siwis"),
    "es": ("es", "ef_dora"),
    "it": ("it", "if_sara"),
    "pt": ("pt-br", "pf_dora"),
}

# Read-aloud voices offered to learners.
VOICES = {k: label for k, (label, _) in VOICE_PRESETS.items()}
_cache: "dict[tuple, bytes]" = {}
_CACHE_MAX = 96


def _speakable_other(text: str) -> str:
    """Read-aloud cleanup for a language other than English: drop markup and
    LaTeX syntax but keep the words (speakable() would say the maths in English)."""
    t = re.sub(r"\\(frac|dfrac)\{([^{}]*)\}\{([^{}]*)\}", r"\2 / \3", text)
    t = re.sub(r"\\[a-zA-Z]+", " ", t)
    t = re.sub(r"[$*_#`{}\\]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def speak_wav(text: str, voice: str = VOICE, speed: float = 1.0, lang: str = "en") -> Optional[bytes]:
    """WAV bytes for read-aloud (a sentence or two at a time), cached by text."""
    import io

    text = re.sub(r"<[^>]*>", " ", text)  # never read markup aloud
    if lang != "en" and lang not in LANG_VOICES:
        return None  # no Kokoro voice for this language: the browser speaks it
    text = (speakable(text) if lang == "en" else _speakable_other(text))[:900]
    engine = _engine()
    if not text or engine is None:
        return None
    kokoro_lang, style = ("en-us", None) if lang == "en" else LANG_VOICES[lang]
    voice = voice if voice in VOICES else VOICE
    speed = max(0.6, min(1.5, speed)) * BASE_SPEED
    key = (text, voice if lang == "en" else style, round(speed, 2))
    if key in _cache:
        return _cache[key]
    import soundfile as sf

    with _lock:
        audio, sr = engine.create(text, voice=_style(voice) if style is None else style, speed=speed, lang=kokoro_lang,
                                  sentence_pause=SENTENCE_PAUSE, clause_pause=CLAUSE_PAUSE)
    buf = io.BytesIO()
    sf.write(buf, audio, sr, format="WAV", subtype="PCM_16")
    data = buf.getvalue()
    if len(_cache) >= _CACHE_MAX:
        _cache.pop(next(iter(_cache)))
    _cache[key] = data
    return data
