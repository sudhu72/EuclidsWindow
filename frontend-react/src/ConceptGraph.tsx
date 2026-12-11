import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "./Markdown";
import { BRANCH_COLORS, type Bridge } from "./branches";
import { openRoom, openUses } from "./euclidLink";
import { usesFor, type ConceptUses } from "./usesApi";
import { roomsForConcept } from "./roomProblems";

interface ApiNode {
  id: string;
  name: string;
  degree: number;
  viz?: string | null;
  source?: string | null;
  branch?: string;
}

interface SimNode extends ApiNode {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

interface SimLink {
  source: SimNode | string;
  target: SimNode | string;
}

const WIDTH = 1000;
const HEIGHT = 680;
/** Right-hand margin left free so node labels are not clipped at the edge. */
const LABEL_ROOM = 150;

// Tableau10, matching the classic explorer's palette.
const PALETTE = [
  "#4e79a7", "#f28e2b", "#e15759", "#76b7b2", "#59a14f",
  "#edc948", "#b07aa1", "#ff9da7", "#9c755f", "#bab0ac",
];

/** The picked concept's real-world uses, by title; each opens its full card on "Where maths is used". */
function UsesLine({ concept }: { concept: string }) {
  const [d, setD] = useState<ConceptUses | null>(null);
  useEffect(() => {
    let live = true;
    setD(null);
    void usesFor(concept).then((x) => { if (live) setD(x); });
    return () => { live = false; };
  }, [concept]);
  if (!d) return null;
  return (
    <p className="cg-room">
      ⌖ Where it&rsquo;s used:{" "}
      {d.uses.map((u, i) => <button key={u.title} className="euc-chip prop" onClick={() => openUses(concept, i)}>{u.title}</button>)}
    </p>
  );
}

const idOf = (x: SimNode | string) => (typeof x === "string" ? x : x.id);
const radius = (d: ApiNode) => 5 + Math.min(d.degree, 12);

/**
 * Force-directed concept-graph explorer.
 *
 * d3-force runs the simulation; React owns the DOM. That split avoids pulling in
 * d3-selection and keeps the SVG declarative — the simulation writes x/y onto
 * the node objects and a tick counter re-renders.
 *
 * Concepts that have a Cogito Gallery visualization get a gold ring and open it
 * on click; the rest hand the concept to the tutor.
 */
export default function ConceptGraph({ onAsk }: { onAsk: (question: string) => void }) {
  const [nodes, setNodes] = useState<SimNode[]>([]);
  const [links, setLinks] = useState<SimLink[]>([]);
  const [status, setStatus] = useState("Loading the concept graph…");
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState<string | null>(null);
  const [picked, setPicked] = useState<SimNode | null>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const [bridges, setBridges] = useState<Bridge[]>([]);
  const [bridgesOnly, setBridgesOnly] = useState(false);
  const onBridge = useMemo(() => new Set(bridges.flatMap((b) => b.ends.map((e) => e.concept_id).filter(Boolean) as string[])), [bridges]);
  useEffect(() => {
    fetch("/api/graph/bridges").then((r) => (r.ok ? r.json() : [])).then(setBridges).catch(() => {});
  }, []);

  // Bumped on every simulation tick to pull fresh x/y into the render.
  const [, setTick] = useState(0);
  const simRef = useRef<{ stop: () => void; alphaTarget: (n: number) => { restart: () => void } } | null>(null);
  const dragRef = useRef<{ node: SimNode | null; moved: boolean }>({ node: null, moved: false });
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    let stopped = false;
    void (async () => {
      let data: { nodes: ApiNode[]; edges: { source: string; target: string }[] };
      try {
        const r = await fetch("/api/graph");
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        data = await r.json();
      } catch (e) {
        setStatus(`Concept graph unavailable: ${(e as Error).message}`);
        return;
      }
      if (stopped) return;

      const simNodes: SimNode[] = data.nodes.map((n) => ({
        ...n,
        x: WIDTH / 2 + (Math.random() - 0.5) * 200,
        y: HEIGHT / 2 + (Math.random() - 0.5) * 200,
      }));
      const simLinks: SimLink[] = data.edges.map((e) => ({ source: e.source, target: e.target }));

      const d3 = await import("d3-force");
      if (stopped) return;
      const sim = d3
        .forceSimulation(simNodes)
        .force("link", d3.forceLink<SimNode, SimLink>(simLinks).id((d) => d.id).distance(60).strength(0.25))
        .force("charge", d3.forceManyBody().strength(-140))
        .force("center", d3.forceCenter(WIDTH / 2, HEIGHT / 2))
        .force("collide", d3.forceCollide(20))
        .on("tick", () => {
          // Keep everything inside the viewBox. Without this the outermost
          // concepts drift past the edge and their labels get clipped, which is
          // what the classic explorer did. Extra room on the right for labels.
          for (const n of simNodes) {
            const r = radius(n);
            n.x = Math.max(r, Math.min(WIDTH - r - LABEL_ROOM, n.x));
            n.y = Math.max(r + 6, Math.min(HEIGHT - r - 6, n.y));
          }
          setTick((t) => t + 1);
        });

      simRef.current = sim as unknown as typeof simRef.current;
      setNodes(simNodes);
      setLinks(simLinks);
      setStatus("");
    })();
    return () => {
      stopped = true;
      simRef.current?.stop();
    };
  }, []);

  // Adjacency for hover highlighting.
  const adjacency = useMemo(() => {
    const m = new Map<string, Set<string>>();
    nodes.forEach((n) => m.set(n.id, new Set()));
    links.forEach((l) => {
      m.get(idOf(l.source))?.add(idOf(l.target));
      m.get(idOf(l.target))?.add(idOf(l.source));
    });
    return m;
  }, [nodes, links]);

  const q = query.trim().toLowerCase();
  const dim = useCallback(
    (n: SimNode) => {
      if (bridgesOnly && !onBridge.has(n.id)) return 0.08;
      if (q) return n.name.toLowerCase().includes(q) ? 1 : 0.1;
      if (!hover) return 1;
      return n.id === hover || adjacency.get(hover)?.has(n.id) ? 1 : 0.12;
    },
    [q, hover, adjacency, bridgesOnly, onBridge]
  );

  // --- pan / zoom -----------------------------------------------------------
  function onWheel(e: React.WheelEvent<SVGSVGElement>) {
    e.preventDefault();
    setView((v) => {
      const k = Math.min(4, Math.max(0.2, v.k * (e.deltaY < 0 ? 1.12 : 0.89)));
      return { ...v, k };
    });
  }

  // --- node drag ------------------------------------------------------------
  const toSvg = (e: React.PointerEvent): [number, number] => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return [0, 0];
    return [
      ((e.clientX - r.left) / r.width) * WIDTH / view.k - view.x,
      ((e.clientY - r.top) / r.height) * HEIGHT / view.k - view.y,
    ];
  };

  const panRef = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  function bgDown(e: React.PointerEvent<SVGSVGElement>) {
    if (dragRef.current.node) return;
    panRef.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
  }

  function nodeDown(e: React.PointerEvent, n: SimNode) {
    e.stopPropagation();
    dragRef.current = { node: n, moved: false };
    const [x, y] = toSvg(e);
    n.fx = x;
    n.fy = y;
    simRef.current?.alphaTarget(0.3).restart();
  }
  function svgMove(e: React.PointerEvent) {
    const pan = panRef.current;
    if (pan && !dragRef.current.node) {
      const r = svgRef.current?.getBoundingClientRect();
      if (!r) return;
      // Convert screen delta into viewBox units, undoing the current zoom.
      setView((v) => ({
        ...v,
        x: pan.vx + ((e.clientX - pan.x) / r.width) * WIDTH / v.k,
        y: pan.vy + ((e.clientY - pan.y) / r.height) * HEIGHT / v.k,
      }));
      return;
    }
    const d = dragRef.current.node;
    if (!d) return;
    dragRef.current.moved = true;
    const [x, y] = toSvg(e);
    d.fx = x;
    d.fy = y;
  }
  function svgUp() {
    panRef.current = null;
    const { node, moved } = dragRef.current;
    if (node) {
      node.fx = null;
      node.fy = null;
      simRef.current?.alphaTarget(0);
      // A drag should not also count as a click on the node.
      if (!moved) activate(node);
    }
    dragRef.current = { node: null, moved: false };
  }

  function activate(n: SimNode) {
    setPicked(n);
    if (n.viz) window.open(n.viz, "_blank", "noopener");
  }

  return (
    <div className="lesson">
      <div className="lesson-bar">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter opens the best match (an exact name first), for the keyboard
            if (e.key !== "Enter" || !q) return;
            const hit = nodes.find((n) => n.name.toLowerCase() === q) ?? nodes.find((n) => n.name.toLowerCase().includes(q));
            if (hit) setPicked(hit);
          }}
          placeholder="Find a concept…"
          aria-label="Find a concept (Enter opens the best match)"
        />
        <button className="btn-ghost" onClick={() => setView({ k: 1, x: 0, y: 0 })}>
          Reset view
        </button>
        <span className="status">
          {status || `${nodes.length} concepts · ${links.length} links`}
        </span>
      </div>

      <div className="lesson-body">
        <p className="dsub">
          Every curated concept and how they connect. Drag to rearrange, scroll to zoom, hover to
          isolate a neighbourhood. Gold rings have an interactive visualization. Colours are branches;
          the thick dashed links are <strong>bridges</strong>: one idea seen from two branches.
        </p>
        <ul className="cg-legend" aria-label="Branch colours">
          {Object.entries(BRANCH_COLORS).map(([b, c]) => (
            <li key={b}><span style={{ background: c }} />{b}</li>
          ))}
          <li><span className="cg-bridge-key" />Bridge</li>
          <li>
            <label className="keypad-check">
              <input type="checkbox" checked={bridgesOnly} onChange={(e) => setBridgesOnly(e.target.checked)} /> Bridges only
            </label>
          </li>
        </ul>

        <svg
          ref={svgRef}
          className="cg-svg"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          onWheel={onWheel}
          onPointerDown={bgDown}
          onPointerMove={svgMove}
          onPointerUp={svgUp}
          onPointerLeave={svgUp}
        >
          <g transform={`scale(${view.k}) translate(${view.x},${view.y})`}>
            <g stroke="#cbd5e1" style={bridgesOnly ? { display: "none" } : undefined}>
              {links.map((l, i) => {
                const s = l.source as SimNode;
                const t = l.target as SimNode;
                if (typeof s === "string" || typeof t === "string") return null;
                const lit = hover && (s.id === hover || t.id === hover);
                return (
                  <line
                    key={i}
                    x1={s.x}
                    y1={s.y}
                    x2={t.x}
                    y2={t.y}
                    strokeOpacity={hover ? (lit ? 0.9 : 0.04) : 0.6}
                  />
                );
              })}
            </g>
            <g className="cg-bridges">
              {bridges.map((b) => {
                const [a, c] = b.ends.map((e) => nodes.find((n) => n.id === e.concept_id));
                if (!a || !c || a === c) return null;
                const lit = !hover || hover === a.id || hover === c.id;
                return (
                  <line key={b.id} x1={a.x} y1={a.y} x2={c.x} y2={c.y} strokeOpacity={lit ? 0.95 : 0.08}>
                    <title>{`Bridge: ${b.title} (${b.branches.join(" ↔ ")})`}</title>
                  </line>
                );
              })}
            </g>
            {nodes.map((n) => (
              <g
                key={n.id}
                transform={`translate(${n.x},${n.y})`}
                opacity={dim(n)}
                style={{ cursor: "pointer" }}
                onPointerDown={(e) => nodeDown(e, n)}
                onMouseEnter={() => setHover(n.id)}
                onMouseLeave={() => setHover(null)}
              >
                <title>
                  {`${n.name} · ${n.branch ?? "Other"} · ${n.degree} links${n.viz ? " · ▶ opens an interactive visualization" : ""}`}
                </title>
                <circle
                  r={radius(n)}
                  fill={BRANCH_COLORS[n.branch ?? "Other"] ?? PALETTE[0]}
                  stroke={n.viz ? "#d9a62e" : "#fff"}
                  strokeWidth={n.viz ? 2.5 : 1.5}
                />
                <text
                  x={radius(n) + 3}
                  y={4}
                  fontSize={10}
                  fill="#334155"
                  style={{ pointerEvents: "none" }}
                >
                  {n.viz ? `▶ ${n.name}` : n.name}
                </text>
              </g>
            ))}
          </g>
        </svg>

        {picked && (
          <div className="cg-detail">
            <h4>{picked.name}</h4>
            <p className="set-hint" style={{ margin: "2px 0 10px" }}>
              {picked.branch ?? "Other"} · {picked.degree} connection{picked.degree === 1 ? "" : "s"}
              {picked.source ? ` · from ${picked.source}` : ""}
            </p>
            {bridges.filter((b) => b.ends.some((e) => e.concept_id === picked.id)).map((b) => (
              <div key={b.id} className="cg-bridge">
                <strong>🌉 {b.title}</strong> <span className="set-hint">{b.branches.join(" ↔ ")}</span>
                <p>{b.idea}</p>
                <Markdown>{`$$${b.example}$$`}</Markdown>
                <button className="link" onClick={() => onAsk(b.ask)}>Learn this bridge →</button>
              </div>
            ))}
            {roomsForConcept(picked.id) && (
              <p className="cg-room">
                📐 Construct it in the Compass Room:{" "}
                {roomsForConcept(picked.id)!.length ? roomsForConcept(picked.id)!.map((p) => (
                  <button key={p.id} className="euc-chip prop" onClick={() => openRoom(p.id)}>{p.title}</button>
                )) : <button className="link" onClick={() => openRoom()}>all constructions →</button>}
              </p>
            )}
            <UsesLine concept={picked.id} />
            <div className="set-actions">
              <button className="send" onClick={() => onAsk(`Explain ${picked.name}`)}>
                Learn this
              </button>
              {picked.viz && (
                <a className="btn-ghost" href={picked.viz} target="_blank" rel="noreferrer noopener">
                  Open visualization ↗
                </a>
              )}
              <button className="link" onClick={() => setPicked(null)}>close</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
