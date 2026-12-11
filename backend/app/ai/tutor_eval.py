"""Evaluate the local tutor model the way learners meet it, and say what to do.

Each question in data/eval_questions.json (8 areas x 4 learner levels, each
with a teacher's reference answer) is put to the local model with the same
grounded prompt and settings as Ask's streaming tutor (the model answers
itself: no curated text, no cloud route, no cached answer). Time to first
text and total time are recorded; an answer still running at the time limit
is stopped and counts as a failure, never scored on other text.

Two judges from different model families then grade every answer against its
reference: Claude Haiku and a local llama3.1:8b (a judge from the tutor's own
family is biased towards it). An answer counts as correct only as far as the
stricter judge allows, and answers the judges disagree on are flagged so a
person can read them. ``advise`` turns the scores into what to do next:
speed settings, routing, comparing a model, or a tuning run on a weak area.

The run is a background job (one at a time) and each report is saved under
data/state/tutor_evals/.
"""
import json
import re
import statistics
import threading
import time
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from ..logging_config import logger
from ..settings_store import SETTINGS_PATH, SettingsStore
from . import cloud_usage
from .ask_routing import ASK_STREAM_OPTS, decide

QUESTIONS = Path(__file__).resolve().parent.parent.parent / "data" / "eval_questions.json"
RUNS = SETTINGS_PATH.with_name("tutor_evals")

CLAUDE_JUDGE = "claude-haiku-4-5-20251001"
LOCAL_JUDGE = "llama3.1:8b"
# Not a feature anyone can route to the cloud, so the tutor answers on the local model.
LOCAL_ONLY = "tutor_eval"
CORRECT = {"yes": 1.0, "minor": 0.5, "no": 0.0}

JUDGE_PROMPT = """You are grading one answer from a maths tutor to a {level}-level learner ({level_about}).

Question: {question}

Reference answer (written by a teacher; treat it as correct):
<<<
{reference}
>>>

Tutor's answer:
<<<
{answer}
>>>

Grade the tutor's answer. Work any calculation yourself before deciding.
- "correct": "yes" if everything mathematical in it is right; "minor" for a small slip that does not change the main result; "no" for a wrong result, a wrong method, or an invented fact.
- "answers": true if it actually answers what was asked.
- "level_fit": 1-5, how well the language and depth suit a {level}-level learner.
- "clarity": 1-5, how clearly it explains.
- "error": the most serious mistake in a short sentence, or "" if none.
A longer answer is not a better one.
Reply with ONLY a JSON object: {{"correct": "yes"|"minor"|"no", "answers": true|false, "level_fit": 1-5, "clarity": 1-5, "error": "..."}}"""

LEVEL_ABOUT = {
    "kids": "about age 8-11",
    "teen": "secondary school",
    "college": "university",
    "adult": "an adult returning to maths",
}


def load_questions(size: str = "full") -> List[Dict[str, Any]]:
    """"full" (32), "quick" (8, one per area), or a level name: that level's 8."""
    qs = json.loads(QUESTIONS.read_text())["questions"]
    if size == "quick":
        return [q for q in qs if q.get("quick")]
    if size in LEVEL_ABOUT:
        return [q for q in qs if q["level"] == size]
    return qs


def loops(text: str) -> bool:
    """True if some sentence of 30+ characters appears 3 or more times."""
    sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if len(s.strip()) > 30]
    return any(sents.count(s) >= 3 for s in set(sents))


def _json(text: Optional[str]) -> Optional[Dict[str, Any]]:
    m = re.search(r"\{.*\}", text or "", re.S)
    try:
        return json.loads(m.group(0)) if m else None
    except json.JSONDecodeError:
        return None


# ---------------------------------------------------------------- answering

_tutor = None


def _service():
    global _tutor
    if _tutor is None:
        from .service import GenerativeTutorService
        _tutor = GenerativeTutorService()
    return _tutor


def answer(q: Dict[str, Any], limit_s: float, routing: bool = False) -> Dict[str, Any]:
    """The tutor's answer to one question, timed, stopped at the limit: from
    the local model, or with ``routing`` as Ask's routing by difficulty sends it."""
    from .engine import LocalLLMEngine

    token = cloud_usage.current_feature.set(LOCAL_ONLY)
    route, why = decide(q["question"], q["level"], "difficulty") if routing else ("local", "")
    stats: Dict[str, Any] = {}
    try:
        messages = _service().build_reasoning_messages(q["question"], [], None, q["level"], "", [])
        t0, ttft, parts, timed_out = time.monotonic(), None, [], False
        stream = LocalLLMEngine().chat_stream(messages, timeout_seconds=int(limit_s) + 5, route=route, stats=stats,
                                              **ASK_STREAM_OPTS)
        try:
            for chunk in stream:
                ttft = ttft if ttft is not None else time.monotonic() - t0
                parts.append(chunk)
                if time.monotonic() - t0 > limit_s:
                    timed_out = True
                    break
        finally:
            stream.close()  # closes the HTTP response, so Ollama stops generating
        total = time.monotonic() - t0
        text = "".join(parts)
        if not timed_out and total > limit_s:
            timed_out = True
        error = None if text.strip() or timed_out else "no answer from the model"
        return dict(text=text, ttft_s=round(ttft, 2) if ttft is not None else None, total_s=round(total, 1),
                    timed_out=timed_out, error=error, loops=loops(text), route=route, route_reason=why,
                    answered_by=stats.get("model", ""), truncated=stats.get("done_reason") == "length")
    except Exception as exc:  # noqa: BLE001 - one failed question must not end the run
        return dict(text="", ttft_s=None, total_s=0.0, timed_out=False, error=str(exc)[:200], loops=False,
                    route=route, route_reason=why, answered_by="", truncated=False)
    finally:
        cloud_usage.current_feature.reset(token)


# ---------------------------------------------------------------- judging

def _grade(raw: Optional[str]) -> Optional[Dict[str, Any]]:
    g = _json(raw)
    if not g or str(g.get("correct", "")).lower() not in CORRECT:
        return None

    def score(v: Any) -> int:
        try:
            return min(5, max(1, int(v)))
        except (TypeError, ValueError):
            return 3
    return dict(correct=str(g["correct"]).lower(), answers=bool(g.get("answers", True)),
                level_fit=score(g.get("level_fit")), clarity=score(g.get("clarity")),
                error=str(g.get("error") or "")[:300])


def _judge_prompt(q: Dict[str, Any], text: str) -> str:
    return JUDGE_PROMPT.format(level=q["level"], level_about=LEVEL_ABOUT.get(q["level"], ""), question=q["question"],
                               reference=q["reference"], answer=text[:6000])


def claude_judge() -> Optional[Callable[[str], Optional[str]]]:
    from .providers import CLOUD_PROVIDERS, cloud_chat

    key = SettingsStore().get_effective_settings().get(CLOUD_PROVIDERS["anthropic"]["key_setting"])
    if not key:
        return None

    def ask(prompt: str) -> Optional[str]:
        cloud_usage.current_feature.set("other")
        return cloud_chat("anthropic", CLAUDE_JUDGE, key, [{"role": "user", "content": prompt}],
                          json_mode=True, temperature=0, max_tokens=400, timeout_seconds=120)
    return ask


def local_judge() -> Callable[[str], Optional[str]]:
    from ..config import get_settings

    base = (get_settings().local_llm_base_url or "http://localhost:11434").rstrip("/")

    def ask(prompt: str) -> Optional[str]:
        body = {"model": LOCAL_JUDGE, "messages": [{"role": "user", "content": prompt}], "stream": False,
                "format": "json", "keep_alive": "5m", "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 300}}
        req = urllib.request.Request(f"{base}/api/chat", data=json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.loads(r.read())["message"]["content"]
        except Exception as exc:  # noqa: BLE001
            logger.warning("Tutor eval: local judge failed: %s", exc)
            return None
    return ask


def combine(grades: Dict[str, Optional[Dict[str, Any]]]) -> Dict[str, Any]:
    """One verdict from the judges: the stricter correctness, mean ratings,
    and whether they disagree by a whole grade (yes against no)."""
    got = {k: g for k, g in grades.items() if g}
    if not got:
        return dict(correct=None, level_fit=None, clarity=None, answers=None, disagree=False)
    scores = [CORRECT[g["correct"]] for g in got.values()]
    return dict(correct=min(scores),
                level_fit=round(statistics.mean(g["level_fit"] for g in got.values()), 1),
                clarity=round(statistics.mean(g["clarity"] for g in got.values()), 1),
                answers=all(g["answers"] for g in got.values()),
                disagree=max(scores) - min(scores) >= 1)


# ---------------------------------------------------------------- report

def _mean(xs: List[float]) -> Optional[float]:
    return round(statistics.mean(xs), 3) if xs else None


def summarise(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Overall and per-area / per-level figures. A failed answer (timeout,
    error, empty) scores 0 for correctness; ratings count judged answers only."""
    def block(rs: List[Dict[str, Any]]) -> Dict[str, Any]:
        failed = [r for r in rs if r["timed_out"] or r["error"]]
        judged = [r for r in rs if r["verdict"]["correct"] is not None and r not in failed]
        corr = [0.0 for _ in failed] + [r["verdict"]["correct"] for r in judged]
        return dict(n=len(rs), correct=_mean(corr), level_fit=_mean([r["verdict"]["level_fit"] for r in judged]),
                    clarity=_mean([r["verdict"]["clarity"] for r in judged]), failed=len(failed),
                    wrong=sum(c < 0.5 for c in corr))

    done = [r for r in rows if not r["timed_out"] and not r["error"]]
    totals = [r["total_s"] for r in done]
    ttfts = [r["ttft_s"] for r in done if r["ttft_s"] is not None]
    return dict(
        **block(rows),
        timeouts=sum(r["timed_out"] for r in rows),
        truncated=sum(bool(r.get("truncated")) for r in rows),
        cloud_answers=sum(r.get("route") == "cloud" for r in rows),
        errors=sum(bool(r["error"]) for r in rows),
        loops=sum(r["loops"] for r in rows),
        disagreements=sum(r["verdict"]["disagree"] for r in rows),
        ttft_median_s=round(statistics.median(ttfts), 1) if ttfts else None,
        total_median_s=round(statistics.median(totals), 1) if totals else None,
        total_max_s=round(max(totals), 1) if totals else None,
        by_area={a: block([r for r in rows if r["area"] == a]) for a in dict.fromkeys(r["area"] for r in rows)},
        by_level={lv: block([r for r in rows if r["level"] == lv]) for lv in dict.fromkeys(r["level"] for r in rows)},
    )


def _pct(x: float) -> int:
    """Half rounds up, as the page's Math.round does (round() would make 62.5 -> 62)."""
    return int(x * 100 + 0.5)


def advise(report: Dict[str, Any], previous: Optional[Dict[str, Any]] = None) -> List[Dict[str, str]]:
    """What to do about the scores, most pressing first. Each item:
    {kind, finding, action, link} where link is a settings section or ""."""
    s, model, out = report["summary"], report["model"], []
    n = s["n"] or 1
    tuned = model.startswith("euclid-tutor")

    if s["timeouts"] + s["errors"] >= max(2, n // 4):
        out.append(dict(kind="speed", link="local-model",
                        finding=f"{s['timeouts']} of {n} answers hit the {report['limit_s']} s limit"
                                f"{' and ' + str(s['errors']) + ' failed' if s['errors'] else ''}.",
                        action="Check the model is on the GPU (host Ollama), keep it loaded between questions, or choose a smaller "
                               "local model. If Ask must stay quick, send Ask to the cloud model."))
    elif s["total_median_s"] and s["total_median_s"] > 30:
        out.append(dict(kind="speed", link="routing",
                        finding=f"A typical answer takes {s['total_median_s']} s (first text after {s['ttft_median_s']} s).",
                        action="Learners wait a long time. A smaller local model or a shorter answer budget would help; "
                               "or send Ask to the cloud model."))

    if s.get("truncated", 0) >= 2:
        out.append(dict(kind="length", link="",
                        finding=f"{s['truncated']} answers stopped mid-sentence at Ask's answer-length cap.",
                        action="The model writes longer than Ask allows. Raise the cap (ASK_STREAM_OPTS in ai/ask_routing.py), "
                               "or ask for shorter answers in the tutor prompt."))

    if s["loops"]:
        out.append(dict(kind="loops", link="local-model",
                        finding=f"{s['loops']} answer{'s' if s['loops'] > 1 else ''} repeated the same sentence over and over.",
                        action=("This tuned model loops: switch Ask back to the base model (qwen3:4b-instruct)." if tuned else
                                "Lower the temperature or try another local model; looping is a model trait, not a prompt one.")))

    corr = s["correct"]
    if corr is not None and corr < 0.6:
        out.append(dict(kind="model", link="routing",
                        finding=f"Only {_pct(corr)}% of answers are correct across the board.",
                        action="The weakness is general, not one area, so tuning is unlikely to fix it. Compare another local "
                               "model on this eval, or send Ask to the cloud model for correctness."))
    elif corr is not None:
        # With 4 questions an area moves 25 points per answer, so one slip is
        # noise: a weak area needs two clearly wrong answers as well as the gap.
        def weak_block(b: Dict[str, Any], n_min: int) -> bool:
            return (b["n"] >= n_min and b["correct"] is not None and b["correct"] <= corr - 0.25
                    and b.get("wrong", 2) >= 2)
        weak = [(a, b) for a, b in s["by_area"].items() if weak_block(b, 2)]
        weak += [(f"{lv} level", b) for lv, b in s["by_level"].items() if weak_block(b, 3)]
        for name, b in weak:
            out.append(dict(kind="tuning", link="tuning",
                            finding=f"{name}: {_pct(b['correct'])}% correct against {_pct(corr)}% overall.",
                            action=f"A tuning run with more {name} examples may help. Keep the tuned model only if it beats the "
                                   "current one on the tuning gate and on this eval: earlier tuning runs tied or lost to the base model."))
        fit = s["by_level"].get("kids", {}).get("level_fit")
        if fit is not None and fit < 3.5:
            out.append(dict(kind="tuning", link="tuning",
                            finding=f"Answers for children fit their level poorly ({fit} of 5).",
                            action="The tuning data has few children's examples. A run that adds them is the most targeted tuning to try."))
        if corr < 0.8 and not weak:
            out.append(dict(kind="mistakes", link="",
                            finding=f"{_pct(corr)}% of answers are correct; the rest have mistakes.",
                            action=("This run has one level only: compare it with earlier runs of the same level, since "
                                    "eight questions move the score 12 points per answer." if report.get("size") in LEVEL_ABOUT else
                                    "A quick run has one question per area, too few to show where the mistakes cluster. "
                                    "Run the full set before deciding anything." if n < 16 else
                                    "The mistakes are spread across areas rather than in one, so a targeted tuning run is "
                                    "unlikely to help. Read the marked answers, and compare another local model on this eval.")))

    if tuned:
        out.append(dict(kind="tuned", link="local-model",
                        finding=f"Ask is using a tuned model, {model}.",
                        action="Tuned models are kept only if they beat the base model. Run this eval on qwen3:4b-instruct "
                               "too and keep whichever scores better."))

    if s["disagreements"] >= max(2, n // 5):
        out.append(dict(kind="judges", link="",
                        finding=f"The two judges disagree on {s['disagreements']} answers.",
                        action="Read the flagged answers yourself before acting on the scores."))

    if previous and previous.get("model") == model and previous.get("routing", False) == report.get("routing", False) and previous["summary"].get("correct") is not None and corr is not None:
        delta = corr - previous["summary"]["correct"]
        if delta <= -0.15:
            out.append(dict(kind="regression", link="local-model",
                            finding=f"Correctness fell {_pct(-delta)} points since the last run of {model}.",
                            action="Something in the prompts, grounding or model settings changed; compare the two runs' answers."))

    if not out:
        out.append(dict(kind="ok", link="",
                        finding=f"{_pct(corr or 0)}% correct, typical answer in {s['total_median_s']} s, no loops.",
                        action="Nothing needs tuning. Run this again after changing the model or its settings."))
    return out


# ---------------------------------------------------------------- the job

_lock = threading.Lock()
_job: Dict[str, Any] = {"running": False}


def status() -> Dict[str, Any]:
    with _lock:
        return {k: v for k, v in _job.items() if k != "cancel"}


def cancel() -> bool:
    with _lock:
        if not _job.get("running"):
            return False
        _job["cancel"].set()
        return True


def start(size: str = "full", limit_s: int = 180, judges: Optional[List[str]] = None,
          routing: bool = False) -> Dict[str, Any]:
    """Start a run in the background; raises RuntimeError if one is running."""
    judges = judges or ["claude", "local"]
    qs = load_questions(size)
    with _lock:
        if _job.get("running"):
            raise RuntimeError("An evaluation is already running.")
        _job.clear()
        _job.update(running=True, id=f"{datetime.now(timezone.utc):%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:4]}",
                    phase="loading the model", done=0, total=len(qs), current="", error=None, cancel=threading.Event())
        cancel_ev, run_id = _job["cancel"], _job["id"]
    threading.Thread(target=_run, args=(run_id, qs, size, limit_s, judges, cancel_ev, routing), daemon=True).start()
    return status()


def _set(**kw: Any) -> None:
    with _lock:
        _job.update(kw)


def _run(run_id: str, qs: List[Dict[str, Any]], size: str, limit_s: int, judges: List[str],
         cancel_ev: threading.Event, routing: bool = False) -> None:
    from .engine import LocalLLMEngine

    try:
        model = LocalLLMEngine()._model_for_task(None)
        answer({"question": "What is 2 + 2?", "level": "teen"}, limit_s)  # load the model, untimed
        rows = []
        _set(phase="answering")
        for i, q in enumerate(qs):
            if cancel_ev.is_set():
                raise InterruptedError
            _set(current=q["question"], done=i)
            rows.append({**{k: q[k] for k in ("id", "area", "level", "question")}, **answer(q, limit_s, routing)})

        judge_fns: Dict[str, Callable[[str], Optional[str]]] = {}
        notes = []
        if "claude" in judges:
            fn = claude_judge()
            if fn:
                judge_fns["claude"] = fn
            else:
                notes.append("No Anthropic key is set, so only the local judge graded.")
        if "local" in judges:
            judge_fns["local"] = local_judge()
        _set(phase="judging", done=0)
        by_id = {q["id"]: q for q in qs}
        for i, r in enumerate(rows):
            if cancel_ev.is_set():
                raise InterruptedError
            _set(current=r["question"], done=i)
            grades: Dict[str, Optional[Dict[str, Any]]] = {}
            if r["text"].strip() and not r["timed_out"] and not r["error"]:
                prompt = _judge_prompt(by_id[r["id"]], r["text"])
                grades = {name: _grade(fn(prompt)) for name, fn in judge_fns.items()}
            r["grades"] = grades
            r["verdict"] = combine(grades)
        failed_judges = [n for n in judge_fns if rows and all(r["grades"].get(n) is None for r in rows if r["grades"])]
        if failed_judges:
            notes.append(f"No usable verdicts from: {', '.join(failed_judges)}.")

        report = dict(id=run_id, created_at=datetime.now(timezone.utc).isoformat(timespec="seconds"), model=model,
                      size=size, limit_s=limit_s, routing=routing, judges={"claude": CLAUDE_JUDGE, "local": LOCAL_JUDGE},
                      judges_used=[n for n in judge_fns if n not in failed_judges], notes=notes, results=rows)
        report["summary"] = summarise(rows)
        previous = (list_runs(1) or [None])[0]
        report["advice"] = advise(report, load_run(previous["id"]) if previous else None)
        RUNS.mkdir(parents=True, exist_ok=True)
        (RUNS / f"{run_id}.json").write_text(json.dumps(report, ensure_ascii=False, indent=1))
        _set(running=False, phase="done", done=len(qs), current="", report_id=run_id)
    except InterruptedError:
        _set(running=False, phase="cancelled", current="")
    except Exception as exc:  # noqa: BLE001
        logger.exception("Tutor eval failed")
        _set(running=False, phase="failed", current="", error=str(exc)[:300])


def list_runs(limit: int = 20) -> List[Dict[str, Any]]:
    out = []
    for p in sorted(RUNS.glob("*.json"), reverse=True)[:limit]:
        try:
            r = json.loads(p.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        s = r["summary"]
        out.append(dict(id=r["id"], created_at=r["created_at"], model=r["model"], size=r["size"], n=s["n"],
                        correct=s["correct"], level_fit=s["level_fit"], clarity=s["clarity"],
                        total_median_s=s["total_median_s"], timeouts=s["timeouts"], loops=s["loops"],
                        routing=r.get("routing", False), truncated=s.get("truncated"), cloud_answers=s.get("cloud_answers", 0)))
    return out


def load_run(run_id: str) -> Optional[Dict[str, Any]]:
    if not re.fullmatch(r"[\w-]+", run_id or ""):
        return None
    p = RUNS / f"{run_id}.json"
    return json.loads(p.read_text()) if p.exists() else None
