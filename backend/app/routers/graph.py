"""Concept graph (GraphRAG) routes: full graph + focused neighbourhood.

These power the interactive explorer and let clients inspect how a query
resolves to a concept and what it connects to.
"""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..ai.concept_graph import get_concept_graph

router = APIRouter(tags=["graph"])


class GraphNode(BaseModel):
    id: str
    name: str
    degree: int
    branch: str = "Other"           # derived from name/keywords (ai/bridges.py)
    viz: Optional[str] = None      # /visualizations/cogito/... when a Cogito viz exists
    source: Optional[str] = None   # source tutorial for that visualization


class GraphEdge(BaseModel):
    source: str
    target: str


class GraphResponse(BaseModel):
    nodes: List[GraphNode]
    edges: List[GraphEdge]


class NeighborhoodNode(BaseModel):
    id: str
    name: str
    focus: bool
    viz: Optional[str] = None


class NeighborhoodResponse(BaseModel):
    focus: str
    nodes: List[NeighborhoodNode]
    edges: List[GraphEdge]


@router.get("/api/graph", response_model=GraphResponse)
async def graph_full() -> GraphResponse:
    """The whole concept graph (nodes + edges) for the explorer view."""
    graph = get_concept_graph()
    if not graph.is_available():
        raise HTTPException(status_code=503, detail="Concept graph is unavailable")
    return GraphResponse(**graph.to_dict())


class BridgeEnd(BaseModel):
    name: str
    concept_id: Optional[str] = None
    concept_name: Optional[str] = None


class Bridge(BaseModel):
    id: str
    title: str
    branches: List[str]
    ends: List[BridgeEnd]
    idea: str
    example: str
    ask: str


@router.get("/api/graph/bridges", response_model=List[Bridge])
async def graph_bridges(concept: Optional[str] = Query(None, max_length=300)) -> List[Bridge]:
    """Ideas that connect branches of mathematics (all, or those touching a concept)."""
    from ..ai.bridges import bridges_for, load_bridges

    return [Bridge(**b) for b in (bridges_for(concept) if concept else load_bridges())]


class UseTry(BaseModel):
    question: str
    answer: str


class Use(BaseModel):
    field: str
    title: str
    what: str
    kids: str
    deeper: str
    try_: UseTry = Field(alias="try")
    related: List[Dict[str, str]]

    model_config = {"populate_by_name": True}


class ConceptUses(BaseModel):
    concept_id: str
    name: str
    uses: List[Use]


@router.get("/api/graph/uses", response_model=ConceptUses, response_model_by_alias=True)
async def graph_uses(concept: str = Query(..., min_length=1, max_length=300)) -> ConceptUses:
    """Where a concept is used: real applications, each checked for accuracy."""
    from ..ai.applications import uses_for

    graph = get_concept_graph()
    entry = uses_for(concept)
    if not entry:
        raise HTTPException(status_code=404, detail="No uses written for this concept yet")
    cid = concept if graph.node(concept) else (graph.resolve(concept) or concept)

    def named(ids: List[str]) -> List[Dict[str, str]]:
        return [{"id": i, "name": graph.node(i)["name"]} for i in ids if graph.node(i)]

    return ConceptUses(concept_id=cid, name=entry["name"],
                       uses=[Use(**{**u, "related": named(u.get("related", []))}) for u in entry["uses"]])


@router.get("/api/graph/uses/fields")
async def graph_uses_by_field() -> List[Dict[str, Any]]:
    """Every use, grouped by field (engineering, medicine, ...), to browse from an interest."""
    from ..ai.applications import by_field

    return by_field()


@router.get("/api/graph/neighborhood", response_model=NeighborhoodResponse)
async def graph_neighborhood(
    concept: str = Query(..., min_length=1, max_length=300),
    hops: int = Query(1, ge=1, le=3),
) -> NeighborhoodResponse:
    """Resolve a query to a concept and return its ``hops``-neighbourhood."""
    result: Optional[Dict[str, Any]] = get_concept_graph().neighborhood(concept, hops=hops)
    if not result:
        raise HTTPException(status_code=404, detail=f"No concept matched '{concept}'")
    return NeighborhoodResponse(**result)
