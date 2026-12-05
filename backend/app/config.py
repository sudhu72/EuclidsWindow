"""Application configuration management."""
from functools import lru_cache
from typing import List, Optional

from pydantic import ConfigDict
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    model_config = ConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
    )

    # App
    app_name: str = "Euclid's Window"
    app_version: str = "0.2.0"
    debug: bool = False

    # CORS
    cors_origins: List[str] = ["*"]

    # Database
    database_url: str = "sqlite:///./euclids_window.db"

    # Model provider routing: "ollama" (local, default) or a paid cloud
    # provider — "anthropic", "openai", "xai", "gemini". Cloud providers
    # need an API key (set here via env, or in the Settings tab).
    llm_provider: str = "ollama"
    cloud_llm_model: Optional[str] = None  # empty = provider default
    anthropic_api_key: Optional[str] = None
    openai_api_key: Optional[str] = None
    xai_api_key: Optional[str] = None
    gemini_api_key: Optional[str] = None

    # Local generative tutor
    local_ai_enabled: bool = True
    local_llm_provider: str = "ollama"
    local_llm_model: str = "qwen3:4b-instruct"
    local_llm_timeout_seconds: int = 120
    local_ai_execution_timeout_seconds: int = 60
    local_llm_base_url: Optional[str] = None
    # Per-task model routing (None = fall back to local_llm_model)
    local_codegen_model: Optional[str] = None
    local_fast_model: Optional[str] = None
    local_polya_model: Optional[str] = None  # Socratic problem-solving coach
    # Olympiad-difficulty coaching needs stronger math judging; falls back
    # to local_polya_model, then local_llm_model.
    local_polya_olympiad_model: Optional[str] = None
    # Feynman discovery paths benefit from a stronger reasoner than the tiny
    # default; falls back to local_llm_model when unset.
    local_discover_model: Optional[str] = None
    local_multi_agent_enabled: bool = True
    local_web_rag_enabled: bool = True
    fast_mode_enabled: bool = False
    local_music_timeout_seconds: int = 180
    local_music_fast_mode: bool = True
    local_diffusion_timeout_seconds: int = 60

    # Local diffusion + music generation
    local_media_enabled: bool = False
    local_diffusion_model: str = "stabilityai/sdxl-turbo"
    local_music_model: str = "facebook/musicgen-small"
    local_media_device: str = "cpu"  # cpu, cuda, or mps

    # Voice (Voicebox sidecar; https://github.com/jamiepine/voicebox).
    # Best-effort: when unreachable the React UI falls back to the browser's
    # built-in Web Speech API, so voice works with or without Voicebox running.
    voicebox_url: str = "http://127.0.0.1:17493"
    voicebox_client_id: str = "euclids-window"
    voice_enabled: bool = True

    # Paths
    static_viz_dir: str = "static/visualizations"

    # Auth
    jwt_secret: str = "change-this-secret-in-production"
    # The administrator's email. Unset: the first account registered while
    # no administrator exists becomes it.
    admin_email: Optional[str] = None
    jwt_expire_hours: int = 24


@lru_cache
def get_settings() -> Settings:
    return Settings()
