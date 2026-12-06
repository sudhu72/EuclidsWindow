import { useMemo } from "react";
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

/** A geometry figure from commands, drawn to fit, with its description as the image's name. */
export function GeometryView({ fig }: { fig: Figure }) {
  const names = Object.keys(fig.points);
  const description = describeFigure(fig);
  if (!names.length) {
    return <p className="set-hint">Nothing drawn yet. Start with a point, e.g. &ldquo;point A at 0 0&rdquo;.</p>;
  }
  // Bounds include circles, with a margin.
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const n of names) grow(...fig.points[n]);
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
  const scale = (Math.min(W, H) - 40) / (span + 2 * pad);
  const sx = (x: number) => 20 + (x - x0 + pad) * scale;
  const sy = (y: number) => H - 20 - (y - y0 + pad) * scale;
  const P = (n: string) => fig.points[n];
  const has = (...ns: string[]) => ns.every((n) => n in fig.points);

  return (
    <figure className="diagram">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={description}>
        {fig.shapes.map((s, i) => {
          if (s.kind === "polygon" && has(...s.pts)) {
            const pts = s.pts.map((n) => `${sx(P(n)[0])},${sy(P(n)[1])}`).join(" ");
            return (
              <g key={i}>
                <polygon points={pts} className="shape" />
                {s.pts.map((n, j) => {
                  const m = s.pts[(j + 1) % s.pts.length];
                  const [ax, ay] = P(n), [bx, by] = P(m);
                  return <text key={j} x={sx((ax + bx) / 2) + 4} y={sy((ay + by) / 2) - 4} className="measure">{fmt(dist(fig, n, m))}</text>;
                })}
              </g>
            );
          }
          if ((s.kind === "segment" || s.kind === "line" || s.kind === "ray" || s.kind === "label") && has(s.a, s.b)) {
            let [ax, ay] = P(s.a), [bx, by] = P(s.b);
            if (s.kind === "line" || s.kind === "ray") {
              const [dx, dy] = [bx - ax, by - ay];
              const k = (span * 3) / Math.hypot(dx, dy);
              if (s.kind === "line") { ax -= dx * k; ay -= dy * k; }
              bx += dx * k; by += dy * k;
            }
            if (s.kind === "label") {
              return <text key={i} x={sx((ax + bx) / 2) + 6} y={sy((ay + by) / 2) + 16} className="measure strong">{s.text}</text>;
            }
            return <line key={i} x1={sx(ax)} y1={sy(ay)} x2={sx(bx)} y2={sy(by)} className="shape" />;
          }
          if (s.kind === "circle" && has(s.c)) {
            return <circle key={i} cx={sx(P(s.c)[0])} cy={sy(P(s.c)[1])} r={radius(fig, s) * scale} className="shape" />;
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
              <g key={i}>
                {Math.abs(deg - 90) < 0.05 ? (
                  <polyline points={`${p1[0]},${p1[1]} ${p1[0] + (p2[0] - sx(bx))},${p1[1] + (p2[1] - sy(by))} ${p2[0]},${p2[1]}`} className="angle" />
                ) : (
                  <path d={`M${p1[0]},${p1[1]} A${r},${r} 0 0 ${sweep} ${p2[0]},${p2[1]}`} className="angle" />
                )}
                <text x={sx(bx) + 32 * Math.cos(mid)} y={sy(by) - 32 * Math.sin(mid)} className="measure">{fmt(deg)}°</text>
              </g>
            );
          }
          return null;
        })}
        {names.map((n) => (
          <g key={n}>
            <circle cx={sx(P(n)[0])} cy={sy(P(n)[1])} r={4} className="pt" />
            <text x={sx(P(n)[0]) + 7} y={sy(P(n)[1]) - 7} className="pt-label">{n}</text>
          </g>
        ))}
      </svg>
      <figcaption>{description}</figcaption>
    </figure>
  );
}
