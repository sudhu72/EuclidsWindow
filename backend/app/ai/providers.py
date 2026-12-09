"""Cloud model providers — optional paid alternatives to local Ollama.

The app is local-first: Ollama remains the default and the fallback. When a
cloud provider is selected in Settings (with an API key), every LLM task is
routed through it instead. Providers:

- "anthropic" — official ``anthropic`` SDK (Claude).
- "openai"    — official ``openai`` SDK.
- "xai"       — Grok via the ``openai`` SDK (officially supported,
                base_url https://api.x.ai/v1).
- "gemini"    — Gemini via the ``openai`` SDK (Google's officially supported
                OpenAI-compatible endpoint).

SDKs are imported lazily so the app still runs when they aren't installed.
"""
from typing import Dict, Iterator, List, Optional, Tuple

from ..logging_config import logger

CLOUD_PROVIDERS: Dict[str, Dict[str, str]] = {
    "anthropic": {
        "label": "Anthropic Claude",
        "default_model": "claude-opus-4-8",
        "key_setting": "anthropic_api_key",
    },
    "openai": {
        "label": "OpenAI",
        "default_model": "gpt-5-mini",
        "key_setting": "openai_api_key",
    },
    "xai": {
        "label": "xAI Grok",
        "default_model": "grok-4",
        "key_setting": "xai_api_key",
    },
    "gemini": {
        "label": "Google Gemini",
        "default_model": "gemini-2.5-flash",
        "key_setting": "gemini_api_key",
    },
}

_OPENAI_COMPAT_BASE_URLS = {
    "openai": None,  # SDK default
    "xai": "https://api.x.ai/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai/",
}


def resolve_cloud_model(provider: str, configured: Optional[str]) -> str:
    if configured and configured.strip():
        return configured.strip()
    return CLOUD_PROVIDERS[provider]["default_model"]


def cloud_chat(
    provider: str,
    model: str,
    api_key: str,
    messages: List[Dict[str, str]],
    *,
    json_mode: bool = False,
    temperature: Optional[float] = None,
    max_tokens: int = 2048,
    timeout_seconds: int = 120,
) -> Optional[str]:
    """One chat completion against a cloud provider. Returns text or None."""
    if provider not in CLOUD_PROVIDERS or not api_key:
        return None
    try:
        return _dispatch_chat(
            provider, model, api_key, messages, json_mode, temperature, max_tokens, timeout_seconds
        )
    except Exception as exc:  # provider errors must never crash callers
        logger.error(f"Cloud provider '{provider}' request failed: {exc}")
        return None


def cloud_stream(
    provider: str,
    model: str,
    api_key: str,
    messages: List[Dict[str, str]],
    *,
    max_tokens: int = 2048,
    timeout_seconds: int = 120,
) -> Iterator[str]:
    """Yield a cloud provider's reply as it is written (answer text only).

    Errors end the stream quietly, like the local stream: the caller falls
    back to the local model if nothing came, and keeps what did otherwise.
    """
    if provider not in CLOUD_PROVIDERS or not api_key:
        return
    try:
        if provider == "anthropic":
            yield from _anthropic_stream(model, api_key, messages, max_tokens, timeout_seconds)
        else:
            yield from _openai_compat_stream(provider, model, api_key, messages, max_tokens, timeout_seconds)
    except Exception as exc:  # provider errors must never crash callers
        logger.error(f"Cloud provider '{provider}' stream failed: {exc}")


def _count(provider: str, usage, model: Optional[str] = None) -> None:
    """Record a cloud call and the tokens the provider reports (input/prompt, output/completion)."""
    from .cloud_usage import record

    inp = getattr(usage, "input_tokens", None) or getattr(usage, "prompt_tokens", None) or 0
    out = getattr(usage, "output_tokens", None) or getattr(usage, "completion_tokens", None) or 0
    record(provider, inp, out, model=model)


def _anthropic_request(model: str, messages: List[Dict[str, str]], max_tokens: int, json_mode: bool = False) -> Dict:
    """The Messages API arguments: system prompt split out, token floor applied."""
    system = "\n\n".join(m["content"] for m in messages if m.get("role") == "system") or None
    chat_messages = [m for m in messages if m.get("role") != "system"]
    if not chat_messages:
        chat_messages = [{"role": "user", "content": "Go ahead."}]
    if json_mode and system:
        system += "\n\nRespond with a single valid JSON object and nothing else."
    kwargs: Dict = {"model": model, "max_tokens": max(max_tokens, ANTHROPIC_MIN_MAX_TOKENS), "messages": chat_messages}
    if system:
        kwargs["system"] = system
    return kwargs


def _anthropic_stream(model: str, api_key: str, messages: List[Dict[str, str]], max_tokens: int,
                      timeout_seconds: int) -> Iterator[str]:
    import anthropic

    client = anthropic.Anthropic(api_key=api_key, timeout=float(timeout_seconds), max_retries=1)
    # text_stream carries only the answer's text, not the model's thinking
    with client.messages.stream(**_anthropic_request(model, messages, max_tokens)) as stream:
        for text in stream.text_stream:
            if text:
                yield text
        final = stream.get_final_message()
        _count("anthropic", getattr(final, "usage", None), model)
        if final.stop_reason == "refusal":
            logger.warning("Anthropic stream was refused by safety classifiers")


def _openai_compat_stream(provider: str, model: str, api_key: str, messages: List[Dict[str, str]],
                          max_tokens: int, timeout_seconds: int) -> Iterator[str]:
    import openai

    client = openai.OpenAI(api_key=api_key, base_url=_OPENAI_COMPAT_BASE_URLS[provider],
                           timeout=float(timeout_seconds), max_retries=1)
    stream = client.chat.completions.create(model=model, messages=messages, stream=True, max_completion_tokens=max_tokens,
                                            stream_options={"include_usage": True})
    usage = None
    for chunk in stream:
        usage = getattr(chunk, "usage", None) or usage
        delta = chunk.choices[0].delta.content if chunk.choices else None
        if delta:
            yield delta
    _count(provider, usage, model)


def _dispatch_chat(
    provider: str,
    model: str,
    api_key: str,
    messages: List[Dict[str, str]],
    json_mode: bool,
    temperature: Optional[float],
    max_tokens: int,
    timeout_seconds: int,
) -> Optional[str]:
    """Route to a provider, letting its errors propagate.

    ``cloud_chat`` swallows those errors so a provider outage can't take the app
    down. The connectivity test calls this directly instead, so it can report
    what actually went wrong rather than guessing.
    """
    if provider == "anthropic":
        return _anthropic_chat(model, api_key, messages, json_mode, max_tokens, timeout_seconds)
    return _openai_compat_chat(
        provider, model, api_key, messages, json_mode, temperature, max_tokens, timeout_seconds
    )


ANTHROPIC_MIN_MAX_TOKENS = 8000


def _anthropic_chat(
    model: str,
    api_key: str,
    messages: List[Dict[str, str]],
    json_mode: bool,
    max_tokens: int,
    timeout_seconds: int,
) -> Optional[str]:
    import anthropic

    client = anthropic.Anthropic(api_key=api_key, timeout=float(timeout_seconds), max_retries=1)
    # No `temperature` (removed on current Claude models) and no `thinking`
    # config — omitting it is valid on every model the user might configure.
    # Current Claude models think by default and max_tokens caps thinking plus
    # reply together, so a budget sized for a small Ollama JSON reply (200-3000)
    # is spent before any text appears: _anthropic_request floors it. `system`
    # is omitted when empty (an explicit null is rejected by the API).
    response = client.messages.create(**_anthropic_request(model, messages, max_tokens, json_mode))
    _count("anthropic", getattr(response, "usage", None), model)
    if response.stop_reason == "refusal":
        logger.warning("Anthropic request was refused by safety classifiers")
        return None
    text = "".join(block.text for block in response.content if block.type == "text").strip()
    if not text and response.stop_reason == "max_tokens":
        # Current Claude models think by default, and max_tokens caps thinking
        # plus reply together — too small a budget spends it all before any
        # text block is produced.
        logger.warning(
            f"Anthropic model '{model}' hit max_tokens ({max_tokens}) before writing any "
            "text; raise the token budget for this task"
        )
    return text or None


def _openai_compat_chat(
    provider: str,
    model: str,
    api_key: str,
    messages: List[Dict[str, str]],
    json_mode: bool,
    temperature: Optional[float],
    max_tokens: int,
    timeout_seconds: int,
) -> Optional[str]:
    from openai import OpenAI

    client = OpenAI(
        api_key=api_key,
        base_url=_OPENAI_COMPAT_BASE_URLS[provider],
        timeout=float(timeout_seconds),
        max_retries=1,
    )
    kwargs: Dict = {
        "model": model,
        "messages": messages,
        "max_completion_tokens": max_tokens,
    }
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    if temperature is not None and provider != "openai":
        # Newer OpenAI reasoning models reject non-default temperature;
        # xAI and Gemini compat endpoints accept it.
        kwargs["temperature"] = temperature
    try:
        response = client.chat.completions.create(**kwargs)
    except Exception as exc:
        # Older models on OpenAI-compatible endpoints may not know
        # max_completion_tokens; retry once with the legacy parameter.
        if "max_completion_tokens" in str(exc):
            kwargs.pop("max_completion_tokens", None)
            kwargs["max_tokens"] = max_tokens
            response = client.chat.completions.create(**kwargs)
        else:
            raise
    _count(provider, getattr(response, "usage", None), model)
    if not response.choices:
        return None
    content = (response.choices[0].message.content or "").strip()
    return content or None


def _provider_error_message(exc: Exception) -> str:
    """The provider's own explanation, not the SDK's wrapper around it.

    An authentication failure, an unknown model and an exhausted credit balance
    are three very different problems, and only the provider's message tells
    them apart — so surface it verbatim rather than guessing on the user's
    behalf.
    """
    body = getattr(exc, "body", None)
    if isinstance(body, dict):
        error = body.get("error")
        if isinstance(error, dict) and error.get("message"):
            return str(error["message"])[:300]
    return str(exc)[:300]


def test_cloud_provider(provider: str, model: str, api_key: str) -> Tuple[bool, str]:
    """Cheap connectivity check for the Settings UI."""
    if provider not in CLOUD_PROVIDERS:
        return False, f"Unknown provider '{provider}'."
    if not api_key:
        return False, "No API key saved for this provider."
    try:
        # Bypasses cloud_chat's catch-all so the real failure reaches the user.
        # The budget is generous because models that think by default spend it
        # on thinking first; too small a budget fails a perfectly good key.
        text = _dispatch_chat(
            provider,
            model,
            api_key,
            [{"role": "user", "content": "Reply with the single word: ok"}],
            False,
            None,
            512,
            30,
        )
    except Exception as exc:
        logger.error(f"Cloud provider '{provider}' test failed: {exc}")
        return False, _provider_error_message(exc)
    if text:
        return True, f"Connected — {CLOUD_PROVIDERS[provider]['label']} ({model}) responded."
    return False, (
        f"{CLOUD_PROVIDERS[provider]['label']} accepted the request but returned no text. "
        "The model may have spent its whole token budget thinking — check the server log."
    )
