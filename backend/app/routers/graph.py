"""Concept graph (GraphRAG) routes: full graph + focused neighbourhood.

These power the interactive explorer and let clients inspect how a query
resolves to a concept and what it connects to.
"""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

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
