"""Translate text into the learner's language, and say which languages the app can speak."""
import asyncio

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..ai import narration
from ..ai.translate import LANGUAGES, translate

router = APIRouter(tags=["translate"])


class TranslateIn(BaseModel):
    # A long lesson is about 6,000 characters; more than this is not one passage.
    text: str = Field(..., min_length=1, max_length=8000)
    lang: str = Field(..., min_length=2, max_length=5)


@router.get("/api/languages")
def languages() -> dict:
    """Each language, and whether the app's own voice speaks it ("app") or the browser's must ("browser")."""
    return {"languages": [
        {"code": c, "name": en, "native": native, "bcp47": tag, "voice": "app" if c == "en" or c in narration.LANG_VOICES else "browser"}
        for c, (en, native, tag) in LANGUAGES.items()
    ]}


@router.post("/api/translate")
async def translate_text(body: TranslateIn) -> dict:
    if body.lang not in LANGUAGES:
        raise HTTPException(status_code=400, detail=f"Unknown language {body.lang!r}")
    out = await asyncio.to_thread(translate, body.text, body.lang)
    if out is None:
        raise HTTPException(status_code=503, detail="Translation isn't available right now (the model didn't answer).")
    return {"text": out, "lang": body.lang}
