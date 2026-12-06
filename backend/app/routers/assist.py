"""Writing maths without a pen: turn spoken maths the in-browser parser
couldn't read into LaTeX with the tutor model."""
import asyncio
import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..ai.engine import LocalLLMEngine

router = APIRouter(tags=["assist"])
_engine = LocalLLMEngine()

SYSTEM = (
    "You turn spoken mathematics into LaTeX. Output ONLY a JSON object {\"latex\": \"...\"}. "
    "Write exactly what was said, never solve or simplify it. Use \\frac{}{}, ^{}, \\sqrt{}, \\sin, \\theta, "
    "\\le, \\ge, \\ne, \\pi. Words that are not mathematics are dropped. "
    "Example: 'two thirds of x minus five is at most twelve' -> {\"latex\": \"\\\\frac{2}{3}x-5\\\\le 12\"}."
)


class SpeechIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=400)


@router.post("/api/ai/speech-to-math")
async def speech_to_math(payload: SpeechIn) -> dict:
    """LaTeX for spoken maths (the browser's own parser handles the common phrases)."""
    if not _engine.is_available():
        raise HTTPException(status_code=503, detail="The tutor model is offline.")
    raw = await asyncio.to_thread(
        _engine.chat_json,
        [{"role": "system", "content": SYSTEM}, {"role": "user", "content": payload.text}],
        task="fast", timeout_seconds=30, num_predict=200, temperature=0.0,
    )
    latex = str((raw or {}).get("latex") or "").strip().strip("$").strip()
    if not latex or len(latex) > 300 or re.search(r"[a-z]{6,}", re.sub(r"\\[a-zA-Z]+", "", latex)):
        # Empty, too long, or still prose: better to say so than insert junk.
        raise HTTPException(status_code=422, detail="Couldn't turn that into maths. Try saying it another way.")
    return {"latex": latex}
