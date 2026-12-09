"""Translation for learners who read or listen in another language.

The app writes in English; this turns any text (a lesson, an answer, a
construction's explanation) into the learner's language with the strongest
local model, keeping the mathematics intact: formulas, anything in $...$,
point names and numbers pass through unchanged. Results are cached in memory
and on disk, so the same explanation is translated once.
"""
import hashlib
import json
import re
import threading
from pathlib import Path
from typing import Dict, List, Optional

from ..logging_config import logger

# code -> (English name, name in the language itself, BCP-47 tag for speech)
LANGUAGES: Dict[str, tuple] = {
    "en": ("English", "English", "en-US"),
    "hi": ("Hindi", "हिन्दी", "hi-IN"),
    "ta": ("Tamil", "தமிழ்", "ta-IN"),
    "te": ("Telugu", "తెలుగు", "te-IN"),
    "kn": ("Kannada", "ಕನ್ನಡ", "kn-IN"),
    "ml": ("Malayalam", "മലയാളം", "ml-IN"),
    "bn": ("Bengali", "বাংলা", "bn-IN"),
    "mr": ("Marathi", "मराठी", "mr-IN"),
    "gu": ("Gujarati", "ગુજરાતી", "gu-IN"),
    "ur": ("Urdu", "اردو", "ur-PK"),
    "fr": ("French", "Français", "fr-FR"),
    "de": ("German", "Deutsch", "de-DE"),
    "es": ("Spanish", "Español", "es-ES"),
    "it": ("Italian", "Italiano", "it-IT"),
    "pt": ("Portuguese", "Português", "pt-BR"),
    "ar": ("Arabic", "العربية", "ar-SA"),
    "zh": ("Chinese (Simplified)", "中文", "zh-CN"),
    "ja": ("Japanese", "日本語", "ja-JP"),
}

SYSTEM = (
    "You translate maths teaching material from English into {lang}. Rules:\n"
    "- Keep every mathematical expression exactly as it is: anything inside $...$ or $$...$$, LaTeX commands, "
    "formulas, equations, numbers, and point or variable names (A, B, x, f).\n"
    "- Keep the Markdown structure: headings, lists, bold, code and line breaks.\n"
    "- Translate all the words, including phrases in brackets such as (definition of a circle). Only formulas, "
    "names and references like I.47 or Def. 15 stay as written.\n"
    "- Use the words a school mathematics textbook in {lang} uses for mathematical terms.\n"
    "- Translate the meaning naturally; don't add, drop or explain anything.\n"
    "Output only the translation."
)

CHUNK = 1800  # characters per call: long text goes paragraph by paragraph
_lock = threading.Lock()
_cache: Dict[str, str] = {}
_CACHE_MAX = 4000


def _store() -> Path:
    from ..config import get_settings

    try:
        base = Path(get_settings().database_url.split("///", 1)[1]).parent
    except Exception:  # noqa: BLE001 - not a file database
        base = Path("data/state")
    return base / "translations.json"


def _load() -> None:
    if _cache:
        return
    try:
        _cache.update(json.loads(_store().read_text()))
    except (OSError, ValueError):
        pass


def _save() -> None:
    try:
        path = _store()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(dict(list(_cache.items())[-_CACHE_MAX:]), ensure_ascii=False))
    except OSError as exc:
        logger.warning(f"translate: cache not saved ({exc})")


# Bump when the instructions change, so earlier translations are redone.
VERSION = 2


def _key(text: str, lang: str) -> str:
    return f"v{VERSION}:{lang}:{hashlib.sha1(text.encode()).hexdigest()}"


def chunks(text: str, size: int = CHUNK) -> List[str]:
    """Split at blank lines (then lines) so no call cuts a paragraph or formula in half."""
    out: List[str] = []
    cur = ""
    for para in re.split(r"(\n\s*\n)", text):
        if len(cur) + len(para) > size and cur.strip():
            out.append(cur)
            cur = ""
        if len(para) > size:  # one very long paragraph: by lines
            for line in para.splitlines(keepends=True):
                if len(cur) + len(line) > size and cur.strip():
                    out.append(cur)
                    cur = ""
                cur += line
        else:
            cur += para
    if cur.strip():
        out.append(cur)
    return out


def _protected(text: str) -> List[str]:
    """The maths a translation must keep: $...$ / $$...$$ spans."""
    return re.findall(r"\$\$.+?\$\$|\$[^$\n]+?\$", text, flags=re.S)


def translate(text: str, lang: str, engine=None) -> Optional[str]:
    """`text` in language `lang`, or None if the model is unavailable."""
    if lang == "en" or not text.strip():
        return text
    if lang not in LANGUAGES:
        raise ValueError(f"unknown language {lang!r}")
    with _lock:
        _load()
        hit = _cache.get(_key(text, lang))
    if hit is not None:
        return hit
    if engine is None:
        from .engine import LocalLLMEngine

        engine = LocalLLMEngine()
    name = LANGUAGES[lang][0]
    parts: List[str] = []
    for chunk in chunks(text):
        lead = chunk[: len(chunk) - len(chunk.lstrip())]
        trail = chunk[len(chunk.rstrip()):]
        body = chunk.strip()
        out = engine.chat(
            [{"role": "system", "content": SYSTEM.format(lang=name)}, {"role": "user", "content": body}],
            task="translate", temperature=0.2, num_predict=max(800, len(body) * 3), num_ctx=8192, timeout_seconds=180,
        )
        if not out or not out.strip():
            return None
        out = out.strip()
        # Maths that went missing in translation is put back by keeping the English chunk.
        if any(m not in out for m in _protected(body)):
            logger.info("translate: a formula was altered; keeping that passage in English")
            out = body
        parts.append(lead + out + trail)
    result = "".join(parts)
    with _lock:
        _cache[_key(text, lang)] = result
        _save()
    return result
