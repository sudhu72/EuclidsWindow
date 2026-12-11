"""Which app features may use the cloud model, and how much they use it.

Every LLM call is made on behalf of a feature (Ask, lessons, grading, ...).
The feature comes from the request's path, set for the whole request by
FeatureMiddleware (a contextvar, so asyncio.to_thread and streamed replies
keep it); work on a plain background thread is "background". The cloud
provider is used only for the features chosen in Settings (cloud_features);
the rest run on the local models. Calls and the tokens the provider reports
are counted per feature and day, so the cost can be seen and steered.
"""
import json
import threading
from contextvars import ContextVar
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

# id, label, what it covers, request path prefixes, on by default (the balanced profile)
FEATURES: List[Tuple[str, str, str, Tuple[str, ...], bool]] = [
    ("ask", "Ask the tutor", "Every question asked in Ask, and Chat. The most frequent use.",
     ("/api/ai/tutor", "/api/chat/"), False),
    ("translation", "Translation", "Translating answers, lessons and selected text (one call per answer when automatic).",
     ("/api/translate",), False),
    ("practice_help", "Practice help", "Prerequisite hints and the problem-solving coach, on every problem opened.",
     ("/api/practice/prereqs", "/api/ai/polya/"), False),
    ("notebook", "Notebook", "Distilling notes into claim cards.", ("/api/cards",), False),
    ("background", "Writing in the background", "Reading syllabi and writing practice problems in advance (many calls per run).",
     ("/api/practice/next", "/api/syllabi"), False),
    ("lessons", "Lessons and stories", "Building lessons, their scenes and quizzes, probes, and story explainers.",
     ("/api/ai/lesson", "/api/ai/probe", "/api/animations", "/api/ai/animate"), True),
    ("grading", "Grading practice", "Scoring a finished Want / Have / Plan / Execute grid.", ("/api/practice/review",), True),
    ("proofs", "Proof checking", "Checking step-by-step proofs.", ("/api/practice/proof-check",), True),
    ("discover", "Discover and visualise", "Discover, visualisations, and reading speech or handwriting as maths.",
     ("/api/ai/discover", "/api/ai/visualize", "/api/ai/viz-agent", "/api/matrix", "/api/ai/speech-to-math", "/api/ai/handwriting"), True),
    ("other", "Everything else", "Any other use of the model.", (), True),
]
FEATURE_IDS = [f[0] for f in FEATURES]
BALANCED = [f[0] for f in FEATURES if f[4]]

current_feature: ContextVar[str] = ContextVar("llm_feature", default="background")


def feature_for_path(path: str) -> str:
    for fid, _, _, prefixes, _ in FEATURES:
        if any(path.startswith(p) for p in prefixes):
            return fid
    return "other"


def enabled_features(settings: Dict[str, Any]) -> List[str]:
    chosen = settings.get("cloud_features")
    return [f for f in chosen if f in FEATURE_IDS] if isinstance(chosen, list) else list(BALANCED)


def cloud_allowed(settings: Dict[str, Any], feature: Optional[str] = None) -> bool:
    return (feature or current_feature.get()) in enabled_features(settings)


class FeatureMiddleware:
    """Pure ASGI (not BaseHTTPMiddleware), so the feature holds for the whole
    request, including a streamed body."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)
        token = current_feature.set(feature_for_path(scope.get("path", "")))
        try:
            await self.app(scope, receive, send)
        finally:
            current_feature.reset(token)


# ── usage: calls and tokens per day, feature and model ─────────────────────
# Stored as {day: {feature: {model: {calls, input_tokens, output_tokens}}}}.
# Local models are counted too (no API cost, but their load is real), and so
# are answers served from stored content with no model at all ("stored:").
_lock = threading.Lock()
LOCAL_PREFIX = "local:"
STORED_PREFIX = "stored:"
# Features that are counted but never routed to the cloud, so not in FEATURES.
EXTRA_LABELS = {"tutor_eval": "Model evaluation"}
_KEYS = ("calls", "input_tokens", "output_tokens")

# Default prices, US$ per million tokens (standard tier; no caching or batch
# discounts), looked up on 2026-12-09. Anthropic's are from its own pages; the
# others from third-party price lists, to be checked against the provider.
# All are editable in Usage & cost (model_prices in settings), since they
# change, and any model can be added; a model without a price is flagged,
# never counted as free.
_ANTHROPIC = "Anthropic pricing page (platform.claude.com/docs/en/about-claude/pricing)"
_THIRD = "third-party price list: check the provider's pricing page"
DEFAULT_PRICES: Dict[str, Dict[str, Any]] = {
    "claude-opus-5-5": {"input": 4.0, "output": 20.0, "provider": "anthropic", "source": _ANTHROPIC, "as_of": "2026-12-09"},
    "claude-sonnet-5-5": {"input": 2.0, "output": 10.0, "provider": "anthropic", "source": _ANTHROPIC, "as_of": "2026-12-09"},
    "claude-haiku-4-5": {"input": 1.0, "output": 5.0, "provider": "anthropic", "source": _ANTHROPIC, "as_of": "2026-12-09"},
    "gpt-6.2-astra": {"input": 8.0, "output": 40.0, "provider": "openai", "source": _THIRD, "as_of": "2026-12-09"},
    "gpt-5.4-mini": {"input": 0.75, "output": 4.5, "provider": "openai", "source": _THIRD, "as_of": "2026-12-09"},
    "gemini-3.1-pro-preview": {"input": 2.0, "output": 12.0, "provider": "gemini", "source": _THIRD + " (prompts up to 200k tokens)", "as_of": "2026-12-09"},
    "gemini-3.8-flash": {"input": 0.75, "output": 3.75, "provider": "gemini", "source": _THIRD + " (introductory to 2026-12-31; $1.50 / $7.50 from 2027-01-01)", "as_of": "2026-12-09"},
    "grok-4.7": {"input": 2.0, "output": 6.0, "provider": "xai", "source": _THIRD + " (prompts under 200k tokens)", "as_of": "2026-12-09"},
}


def _model_key(model: str, table: Dict[str, Dict[str, Any]]) -> Optional[str]:
    """The price-table entry for a model id as a provider reports it: exact,
    else with a date suffix dropped (claude-haiku-4-5-20251001 → claude-haiku-4-5)."""
    if model in table:
        return model
    import re

    base = re.sub(r"[-@]\d{8}$|-\d{4}-\d{2}-\d{2}$|-latest$", "", model)
    return base if base in table else None


def _path():
    from ..settings_store import SETTINGS_PATH

    return SETTINGS_PATH.with_name("cloud_usage.json")


def _read() -> Dict[str, Any]:
    try:
        data = json.loads(_path().read_text())
    except (OSError, ValueError):
        return {}
    # Rows from before models were recorded: {feature: {calls, ...}}
    for day in data.values():
        for f, v in list(day.items()):
            if isinstance(v, dict) and "calls" in v:
                day[f] = {"claude (model not recorded)": v}
    return data


def record(provider: str, input_tokens: int = 0, output_tokens: int = 0, feature: Optional[str] = None,
           model: Optional[str] = None) -> None:
    """Count one model call for the current feature. Never raises."""
    try:
        f = feature or current_feature.get()
        m = model or provider
        day = date.today().isoformat()
        with _lock:
            data = _read()
            row = data.setdefault(day, {}).setdefault(f, {}).setdefault(m, {k: 0 for k in _KEYS})
            row["calls"] += 1
            row["input_tokens"] += int(input_tokens or 0)
            row["output_tokens"] += int(output_tokens or 0)
            keep = (date.today() - timedelta(days=400)).isoformat()
            data = {d: v for d, v in data.items() if d >= keep}
            _path().parent.mkdir(parents=True, exist_ok=True)
            tmp = _path().with_suffix(".tmp")
            tmp.write_text(json.dumps(data))
            tmp.replace(_path())
    except Exception:  # noqa: BLE001 - counting must never break a call
        pass


def record_local(model: str, input_tokens: int = 0, output_tokens: int = 0) -> None:
    record("ollama", input_tokens, output_tokens, model=f"{LOCAL_PREFIX}{model}")


def record_stored(kind: str) -> None:
    """Count an answer served from stored content (a curated lesson, checked uses)."""
    record("stored", model=f"{STORED_PREFIX}{kind}")


def _sum(rows) -> Dict[str, int]:
    out = {k: 0 for k in _KEYS}
    for r in rows:
        for k in _KEYS:
            out[k] += int(r.get(k, 0))
    return out


def summary(days: int = 7) -> Dict[str, Any]:
    """Per feature: cloud calls and tokens today and over the last `days` days (local calls excluded)."""
    data = _read()
    today = date.today().isoformat()
    since = (date.today() - timedelta(days=days - 1)).isoformat()
    cloud = lambda d, fid: [v for m, v in d.get(fid, {}).items() if not m.startswith((LOCAL_PREFIX, STORED_PREFIX))]
    return {fid: {"today": _sum(cloud(data.get(today, {}), fid)),
                  "week": _sum(r for d, v in data.items() if d >= since for r in cloud(v, fid))}
            for fid in FEATURE_IDS}


# ── cost ───────────────────────────────────────────────────────────────────
def prices(settings: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    """US$ per million tokens per model: the defaults, overridden by Settings."""
    out = {k: dict(v) for k, v in DEFAULT_PRICES.items()}
    for m, p in (settings.get("model_prices") or {}).items():
        if isinstance(p, dict):
            out[m] = {**out.get(m, {}), **{k: p[k] for k in ("input", "output", "provider", "source", "as_of") if k in p}}
    return out


def cost_of(model: str, row: Dict[str, int], table: Dict[str, Dict[str, Any]]) -> Optional[float]:
    """US$ for a row of usage, 0 for a local model or a stored answer, None when the model has no price."""
    if model.startswith((LOCAL_PREFIX, STORED_PREFIX)):
        return 0.0
    key = _model_key(model, table)
    p = table.get(key) if key else None
    if not p or p.get("input") is None or p.get("output") is None:
        return None
    return row["input_tokens"] / 1e6 * float(p["input"]) + row["output_tokens"] / 1e6 * float(p["output"])


def report(settings: Dict[str, Any], days: int = 30, today: Optional[date] = None) -> Dict[str, Any]:
    """Usage and estimated cost: totals for today, 7 and 30 days, this month
    (and projected to its end), and breakdowns by day, feature and model. Each
    breakdown also has the same figures for the period before (``previous``),
    so the page can show which way local against paid use is moving."""
    today = today or date.today()
    data = _read()
    table = prices(settings)
    labels = {**EXTRA_LABELS, **{f[0]: f[1] for f in FEATURES}}

    def tally(rows):
        """rows: iterable of (day, feature, model, counters)."""
        out = {k: 0 for k in _KEYS}
        cost, unpriced, cloud_calls, local_calls, stored_calls = 0.0, set(), 0, 0, 0
        for _, _, m, r in rows:
            for k in _KEYS:
                out[k] += int(r.get(k, 0))
            c = cost_of(m, r, table)
            if c is None:
                unpriced.add(m)
            else:
                cost += c
            if m.startswith(LOCAL_PREFIX):
                local_calls += r.get("calls", 0)
            elif m.startswith(STORED_PREFIX):
                stored_calls += r.get("calls", 0)
            else:
                cloud_calls += r.get("calls", 0)
        return {**out, "cost": round(cost, 4), "unpriced": sorted(unpriced), "cloud_calls": cloud_calls,
                "local_calls": local_calls, "stored_calls": stored_calls}

    rows = [(d, f, m, r) for d, fs in data.items() for f, ms in fs.items() for m, r in ms.items()]
    since = lambda n: (today - timedelta(days=n - 1)).isoformat()
    month_start = today.replace(day=1).isoformat()
    in_range = [x for x in rows if x[0] >= since(days)]
    before = [x for x in rows if since(2 * days) <= x[0] < since(days)]
    month = tally(x for x in rows if x[0] >= month_start)
    import calendar

    month_days = calendar.monthrange(today.year, today.month)[1]
    return {
        "currency": "USD",
        "today": tally(x for x in rows if x[0] == today.isoformat()),
        "week": tally(x for x in rows if x[0] >= since(7)),
        "period": {**tally(in_range), "days": days},
        "previous": {**tally(before), "days": days},
        "month": {**month, "projected_cost": round(month["cost"] / today.day * month_days, 2), "days_so_far": today.day, "days_in_month": month_days},
        "daily": [{"day": (today - timedelta(days=k)).isoformat(),
                   **tally(x for x in rows if x[0] == (today - timedelta(days=k)).isoformat())} for k in range(days - 1, -1, -1)],
        "by_feature": sorted(({"id": f, "label": labels.get(f, f), **tally(x for x in in_range if x[1] == f),
                               "previous": tally(x for x in before if x[1] == f)}
                              for f in {x[1] for x in in_range}), key=lambda r: -r["cost"]),
        "by_model": sorted(({"model": m, "local": m.startswith(LOCAL_PREFIX), "stored": m.startswith(STORED_PREFIX),
                             "price": table.get(_model_key(m, table) or m),
                             **tally(x for x in in_range if x[2] == m)} for m in {x[2] for x in in_range}),
                           key=lambda r: (r["stored"], r["local"], -r["cost"])),
        "prices": table,
    }
