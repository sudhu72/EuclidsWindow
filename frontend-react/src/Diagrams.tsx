import { useEffect, useMemo, useRef, useState } from "react";
import { announce } from "./announce";
import { describeGraph, type Fn } from "./mathEval";
import { angleAt, describeFigure, dist, fmt, radius, type Figure } from "./geometry";

const W = 520;
const H = 360;

/** A function graph drawn as SVG, with its description on screen and as the image's name. */
export function GraphView({ fn, label, lo = -10, hi = 10 }: { fn: Fn; label: string; lo?: number; hi?: number }) {
  const { path, yLo, yHi, description } = useMemo(() => {
    const n = 600;
    const pts: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const x = lo + ((hi - lo) * i) / n;
      pts.push([x, fn(x)]);
    }
    const finite = pts.map((p) => p[1]).filter(Number.isFinite);
    // Fit y to the curve, clipped so one asymptote can't flatten everything.
    const sorted = [...finite].sort((a, b) => a - b);
    const q = (f: number) => sorted[Math.floor(f * (sorted.length - 1))] ?? 0;
    let yLo = Math.min(q(0.02), 0) - 1;
    let yHi = Math.max(q(0.98), 0) + 1;
    if (yHi - yLo < 4) { yLo -= 2; yHi += 2; }
    const sx = (x: number) => ((x - lo) / (hi - lo)) * W;
    const sy = (y: number) => H - ((y - yLo) / (yHi - yLo)) * H;
    let d = "";
    let pen = false;
    for (const [x, y] of pts) {
      if (!Number.isFinite(y) || y < yLo - (yHi - yLo) || y > yHi + (yHi - yLo)) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;
      pen = true;
    }
    return { path: d, yLo, yHi, description: describeGraph(fn, lo, hi) };
  }, [fn, lo, hi]);

  const sx = (x: number) => ((x - lo) / (hi - lo)) * W;
  const sy = (y: number) => H - ((y - yLo) / (yHi - yLo)) * H;
  const ticks = (a: number, b: number) => {
    const step = niceStep(b - a);
    const out: number[] = [];
    for (let v = Math.ceil(a / step) * step; v <= b; v += step) out.push(Math.round(v * 1e6) / 1e6);
    return out;
  };

  return (
    <figure className="diagram">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Graph of ${label}. ${description}`}>
        {ticks(lo, hi).map((x) => <line key={`gx${x}`} x1={sx(x)} x2={sx(x)} y1={0} y2={H} className="grid" />)}
        {ticks(yLo, yHi).map((y) => <line key={`gy${y}`} y1={sy(y)} y2={sy(y)} x1={0} x2={W} className="grid" />)}
        <line x1={0} x2={W} y1={sy(0)} y2={sy(0)} className="axis" />
        <line y1={0} y2={H} x1={sx(0)} x2={sx(0)} className="axis" />
        {ticks(lo, hi).filter((x) => x !== 0).map((x) => <text key={`tx${x}`} x={sx(x)} y={Math.min(H - 4, sy(0) + 14)} className="tick">{x}</text>)}
        {ticks(yLo, yHi).filter((y) => y !== 0).map((y) => <text key={`ty${y}`} x={sx(0) + 4} y={sy(y) + 4} className="tick">{y}</text>)}
        <path d={path} className="curve" />
      </svg>
      <figcaption>{description}</figcaption>
    </figure>
  );
}

function niceStep(span: number): number {
  const raw = span / 10;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? p * 10;
}

interface Frame { x0: number; y0: number; pad: number; scale: number }

/** Fit the figure (points and whole circles) into the drawing, with a margin. */
function fitFrame(fig: Figure): Frame {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const n of Object.keys(fig.points)) grow(...fig.points[n]);
  for (const s of fig.shapes) {
    if (s.kind === "circle" && s.c in fig.points) {
      const [cx, cy] = fig.points[s.c];
      const r = radius(fig, s);
      grow(cx - r, cy - r);
      grow(cx + r, cy + r);
    }
  }
  const span = Math.max(x1 - x0, y1 - y0, 2);
  const pad = span * 0.15;
  return { x0, y0, pad, scale: (Math.min(W, H) - 40) / (span + 2 * pad) };
}

const snap = (v: number, step: number) => Math.round(v / step) * step;

/**
 * A geometry figure from commands, drawn to fit and described in words.
 * Points placed directly ("point A at 0 0") can be moved: drag them (they
 * snap to half units; Shift for tenths), or focus one and use the arrow
 * keys. Points built from others (a midpoint) follow their parents. The view
 * holds still while dragging so the figure doesn't slide under the pointer.
 */
export function GeometryView({
  fig,
  movable = {},
  onMove,
}: {
  fig: Figure;
  movable?: Record<string, boolean>;
  onMove?: (name: string, x: number, y: number, done: boolean) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState<{ name: string; frame: Frame } | null>(null);
  // Pick up and place, for anyone who can't hold a button down (dwell, eye
  // gaze, switch-driven pointers): click a point, then click where it goes.
  const [picked, setPicked] = useState<string | null>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPicked(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked]);
  const names = Object.keys(fig.points);
  const description = describeFigure(fig);
  const fitted = useMemo(() => fitFrame(fig), [fig]);
  if (!names.length) {
    return <p className="set-hint">Nothing drawn yet. Start with a point, e.g. &ldquo;point A at 0 0&rdquo;.</p>;
  }
  const { x0, y0, pad, scale } = dragging ? dragging.frame : fitted;
  const sx = (x: number) => 20 + (x - x0 + pad) * scale;
  const sy = (y: number) => H - 20 - (y - y0 + pad) * scale;
  const wx = (px: number) => (px - 20) / scale + x0 - pad;
  const wy = (py: number) => (H - 20 - py) / scale + y0 - pad;
  const P = (n: string) => fig.points[n];
  const has = (...ns: string[]) => ns.every((n) => n in fig.points);
  // Measurements sit outside the shape: pushed away from its centre.
  const centroid = (pts: string[]): [number, number] => {
    const xs = pts.map((n) => P(n)[0]), ys = pts.map((n) => P(n)[1]);
    return [xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length];
  };

  function toWorld(e: { clientX: number; clientY: number }): [number, number] {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return [wx(p.x), wy(p.y)];
  }

  function startDrag(name: string, e: React.PointerEvent) {
    if (!movable[name] || !onMove) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    moved.current = false;
    setDragging({ name, frame: fitted });
  }
  function drag(e: React.PointerEvent) {
    if (!dragging || !onMove) return;
    moved.current = true;
    const [x, y] = toWorld(e);
    const step = e.shiftKey ? 0.1 : 0.5;
    onMove(dragging.name, snap(x, step), snap(y, step), false);
  }
  function endDrag(e: React.PointerEvent) {
    if (!dragging || !onMove) return;
    if (moved.current) {
      const [x, y] = toWorld(e);
      const step = e.shiftKey ? 0.1 : 0.5;
      onMove(dragging.name, snap(x, step), snap(y, step), true);
    }
    setDragging(null);
  }
  /** A click (or a dwell) on a point picks it up; on the canvas, places it. */
  function clickPoint(name: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (moved.current) { moved.current = false; return; } // the end of a drag, not a pick
    if (!movable[name] || !onMove) return;
    setPicked((p) => (p === name ? null : name));
    announce(picked === name ? `Put ${name} back.` : `Picked up ${name}. Click or dwell where it should go; Escape to cancel.`);
  }
  function clickCanvas(e: React.MouseEvent) {
    if (!picked || !onMove) return;
    const [x, y] = toWorld(e);
    onMove(picked, snap(x, 0.5), snap(y, 0.5), true);
    setPicked(null);
  }

  function keyMove(name: string, e: React.KeyboardEvent) {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!d || !movable[name] || !onMove) return;
    e.preventDefault();
    const step = e.shiftKey ? 0.1 : 0.5;
    const [x, y] = P(name);
    onMove(name, Math.round((x + d[0] * step) * 10) / 10, Math.round((y + d[1] * step) * 10) / 10, true);
  }

  return (
    <figure className="diagram">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={`Geometry figure. ${description}`}
        className={`geo-svg ${dragging ? "dragging" : ""} ${picked ? "placing" : ""}`}
        data-dwell-position={picked ? "" : undefined}
        onClick={clickCanvas}
        onPointerMove={drag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {fig.shapes.map((s, i) => {
          if (s.kind === "polygon" && has(...s.pts)) {
            const pts = s.pts.map((n) => `${sx(P(n)[0])},${sy(P(n)[1])}`).join(" ");
            const [gx, gy] = centroid(s.pts);
            return (
              <g key={i} aria-hidden="true">
                <polygon points={pts} className="shape" />
                {s.pts.map((n, j) => {
                  const m = s.pts[(j + 1) % s.pts.length];
                  const [ax, ay] = P(n), [bx, by] = P(m);
                  // At the side's midpoint, unless a point sits there (a
                  // midpoint M): then a third of the way along instead.
                  const busy = names.some((q) => q !== n && q !== m && Math.hypot(sx(P(q)[0]) - sx((ax + bx) / 2), sy(P(q)[1]) - sy((ay + by) / 2)) < 18);
                  const t = busy ? 0.3 : 0.5;
                  const [mx, my] = [sx(ax + (bx - ax) * t), sy(ay + (by - ay) * t)];
                  const [cx, cy] = [sx(gx), sy(gy)];
                  const len = Math.hypot(mx - cx, my - cy) || 1;
                  return (
                    <text key={j} x={mx + ((mx - cx) / len) * 14} y={my + ((my - cy) / len) * 14 + 4} className="measure" textAnchor="middle">
                      {fmt(dist(fig, n, m))}
                    </text>
                  );
                })}
              </g>
            );
          }
          if ((s.kind === "segment" || s.kind === "line" || s.kind === "ray" || s.kind === "label") && has(s.a, s.b)) {
            let [ax, ay] = P(s.a), [bx, by] = P(s.b);
            if (s.kind === "line" || s.kind === "ray") {
              const span = (Math.min(W, H) - 40) / scale;
              const [dx, dy] = [bx - ax, by - ay];
              const k = (span * 3) / (Math.hypot(dx, dy) || 1);
              if (s.kind === "line") { ax -= dx * k; ay -= dy * k; }
              bx += dx * k; by += dy * k;
            }
            if (s.kind === "label") {
              return <text key={i} aria-hidden="true" x={sx((ax + bx) / 2) + 6} y={sy((ay + by) / 2) + 16} className="measure strong">{s.text}</text>;
            }
            return <line key={i} aria-hidden="true" x1={sx(ax)} y1={sy(ay)} x2={sx(bx)} y2={sy(by)} className="shape" />;
          }
          if (s.kind === "circle" && has(s.c)) {
            return <circle key={i} aria-hidden="true" cx={sx(P(s.c)[0])} cy={sy(P(s.c)[1])} r={radius(fig, s) * scale} className="shape" />;
          }
          if (s.kind === "angle" && has(s.a, s.b, s.c)) {
            const deg = angleAt(fig, s.a, s.b, s.c);
            const [bx, by] = P(s.b);
            const a1 = Math.atan2(P(s.a)[1] - by, P(s.a)[0] - bx);
            const a2 = Math.atan2(P(s.c)[1] - by, P(s.c)[0] - bx);
            const r = 18;
            const p1 = [sx(bx) + r * Math.cos(a1), sy(by) - r * Math.sin(a1)];
            const p2 = [sx(bx) + r * Math.cos(a2), sy(by) - r * Math.sin(a2)];
            const sweep = ((a2 - a1 + 2 * Math.PI) % (2 * Math.PI)) < Math.PI ? 0 : 1;
            const mid = a1 + (((a2 - a1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) / 2;
            return (
              <g key={i} aria-hidden="true">
                {Math.abs(deg - 90) < 0.05 ? (
                  <polyline points={`${p1[0]},${p1[1]} ${p1[0] + (p2[0] - sx(bx))},${p1[1] + (p2[1] - sy(by))} ${p2[0]},${p2[1]}`} className="angle" />
                ) : (
                  <path d={`M${p1[0]},${p1[1]} A${r},${r} 0 0 ${sweep} ${p2[0]},${p2[1]}`} className="angle" />
                )}
                <text x={sx(bx) + 44 * Math.cos(mid)} y={sy(by) - 44 * Math.sin(mid) + 4} className="measure" textAnchor="middle">{fmt(deg)}°</text>
              </g>
            );
          }
          return null;
        })}
        {names.map((n) => {
          const can = !!movable[n] && !!onMove;
          const [x, y] = P(n);
          return (
            <g
              key={n}
              className={`pt-g ${can ? "movable" : ""} ${dragging?.name === n || picked === n ? "active" : ""}`}
              tabIndex={can ? 0 : -1}
              role={can ? "button" : undefined}
              aria-roledescription={can ? "movable point" : undefined}
              aria-label={`${n} at (${fmt(x)}, ${fmt(y)})${can ? ". Arrow keys move it by half a unit, Shift for a tenth." : ", built from other points"}`}
              onPointerDown={(e) => startDrag(n, e)}
              onClick={(e) => clickPoint(n, e)}
              onKeyDown={(e) => keyMove(n, e)}
            >
              {can && <circle cx={sx(x)} cy={sy(y)} r={16} className="pt-hit" />}
              <circle cx={sx(x)} cy={sy(y)} r={can ? 6 : 4} className={can ? "pt" : "pt derived"} />
              <text x={sx(x) + 9} y={sy(y) - 9} className="pt-label">{n}</text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        {picked && <span className="diagram-placing" role="status">Placing {picked}: click or dwell where it should go. Escape cancels.</span>}
        {description}
        {onMove && Object.values(movable).some(Boolean) && (
          <span className="diagram-hint">
            Move a point by dragging it, by clicking it and then clicking where it goes, or with Tab and the arrow keys.
          </span>
        )}
      </figcaption>
    </figure>
  );
}
