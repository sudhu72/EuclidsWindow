"""The tutor model eval: start a run, follow it, read saved reports (app/ai/tutor_eval.py)."""
from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..ai import tutor_eval

router = APIRouter(prefix="/api/eval/tutor", tags=["eval"])


class StartRequest(BaseModel):
    # full, quick (one per area), or one learner level's questions
    size: str = Field("full", pattern="^(quick|full|kids|teen|college|adult)$")
    limit_s: int = Field(180, ge=20, le=900)
    judges: List[str] = Field(default_factory=lambda: ["claude", "local"])
    # Answer as Ask's routing by difficulty would: hard questions from the cloud model.
    routing: bool = False


@router.post("")
def start(req: StartRequest) -> dict:
    judges = [j for j in req.judges if j in ("claude", "local")]
    if not judges:
        raise HTTPException(status_code=422, detail="Choose at least one judge.")
    try:
        return tutor_eval.start(req.size, req.limit_s, judges, req.routing)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/status")
def status() -> dict:
    return tutor_eval.status()


@router.post("/cancel")
def cancel() -> dict:
    return {"cancelled": tutor_eval.cancel()}


@router.get("/runs")
def runs(limit: int = 20) -> dict:
    return {"runs": tutor_eval.list_runs(min(max(limit, 1), 100))}


@router.get("/runs/{run_id}")
def run(run_id: str) -> dict:
    report = tutor_eval.load_run(run_id)
    if not report:
        raise HTTPException(status_code=404, detail="No such run.")
    return report
