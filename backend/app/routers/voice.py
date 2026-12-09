"""Voice routes. Speech input is transcribed inside the app (Whisper, see
ai/stt.py). Voicebox, if it happens to be running locally, is still used for
neural read-aloud voices; otherwise the browser speaks.
"""
from typing import Optional

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

import asyncio

from ..ai import narration
from ..ai.stt import get_recognizer
from ..ai.voice import VoiceConnector
from ..config import get_settings

router = APIRouter(tags=["voice"])


@router.get("/api/voice/status")
async def voice_status() -> dict:
    """Is Voicebox reachable? The frontend uses this to pick Voicebox vs the
    browser's built-in Web Speech API."""
    settings = get_settings()
    health = await VoiceConnector().health()
    tts = {"engine": "kokoro", "ready": narration._kokoro is not None, "voices": narration.VOICES}
    return {"voice_enabled": settings.voice_enabled, "voicebox": health, "stt": get_recognizer().status(), "tts": tts}


class SpeakRequest(BaseModel):
    text: str
    voice: Optional[str] = None
    speed: float = 1.0
    lang: str = "en"


@router.post("/api/voice/speak")
async def voice_speak(req: SpeakRequest) -> Response:
    """Read text aloud with the app's own voice (Kokoro, on the server)."""
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="Nothing to read.")
    if req.lang != "en" and req.lang not in narration.LANG_VOICES:
        raise HTTPException(status_code=422, detail="The app has no voice for this language; the browser's voice is used.")
    wav = await asyncio.to_thread(narration.speak_wav, req.text, req.voice or narration.VOICE, req.speed, req.lang)
    if not wav:
        raise HTTPException(status_code=503, detail="The app's voice isn't available.")
    return Response(content=wav, media_type="audio/wav", headers={"Cache-Control": "private, max-age=3600"})


MAX_AUDIO_BYTES = 8 * 1024 * 1024  # about two minutes of compressed speech


@router.post("/api/voice/transcribe")
async def voice_transcribe(audio: UploadFile = File(...)) -> dict:
    """Speech to text with the app's own recognizer (no Voicebox, no browser service)."""
    data = await audio.read()
    if not data:
        raise HTTPException(status_code=400, detail="No audio received.")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Recording too long; keep it under two minutes.")
    try:
        text = await asyncio.to_thread(get_recognizer().transcribe, data)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail=f"Speech recognition isn't ready: {exc}")
    return {"text": text, "engine": "whisper"}


class TTSRequest(BaseModel):
    text: str
    profile: Optional[str] = None


@router.post("/api/voice/tts")
async def voice_tts(req: TTSRequest) -> Response:
    """Speak text through Voicebox; returns audio bytes."""
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="text must not be empty")
    try:
        audio, content_type = await VoiceConnector().speak(req.text, req.profile)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"voicebox tts failed: {exc}")
    return Response(content=audio, media_type=content_type)


@router.post("/api/voice/stt")
async def voice_stt(audio: UploadFile = File(...)) -> dict:
    """Transcribe an uploaded audio clip via Voicebox (Whisper)."""
    data = await audio.read()
    try:
        text = await VoiceConnector().transcribe(data, filename=audio.filename or "audio.webm")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"voicebox stt failed: {exc}")
    return {"text": text}
