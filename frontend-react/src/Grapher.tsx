import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "./Markdown";
import { holds, type Env, type Plot } from "./graphMath";
import { describeGraph, intersections } from "./mathEval";
import { latexToSpeech } from "./mathSpeech";
import { announce } from "./announce";
import { analyze, analyzeAsDerivative, candidatesTest, nice, type Property } from "./graphProps";
import TwoViews from "./TwoViews";
import { plotViews, systemsView, type View as Insight } from "./crossViews";

export interface GraphItem {
  id: string;
  /** "Line 2" */
  label: string;
  latex: string;
  plot: Plot;
}

interface View { cx: number; cy: number; scale: number } // centre (units) and pixels per unit
interface Poi { x: number; y: number; what: string }

const HEIGHT = 440;
const DEFAULT_VIEW: View = { cx: 0, cy: 0, scale: 0 }; // scale 0 = fit 20 units across
// Colour and dash differ per item, so nothing depends on colour alone.
const STYLES = [
  { color: "#c2410c", dash: [] as number[] },
  { color: "#2563eb", dash: [9, 5] },
  { color: "#15803d", dash: [2, 5] },
  { color: "#7c3aed", dash: [12, 4, 2, 4] },
  { color: "#b45309", dash: [6, 3] },
  { color: "#0e7490", dash: [1, 3, 6, 3] },
];
const styleOf = (i: number) => STYLES[i % STYLES.length];

function niceStep(span: number, target = 10): number {
  const raw = span / target;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? p * 10;
}
const r2 = (v: number) => Math.round(v * 100) / 100;
const fmtNum = (v: number) => String(r2(v)).replace(/^-0$/, "0");

/**
 * The grapher: Desmos-style plotting inside the app. Functions, relations,
 * inequalities, points, polar and parametric curves; pan (drag), zoom (wheel,
 * pinch, buttons, + and −); key points (intercepts, turning points,
 * crossings) marked and named on hover; and, for learners who can't see it,
 * a description in words, a keyboard trace that reads coordinates aloud, and
 * an audio trace where pitch follows the curve.
 */
export default function Grapher({ items, env, onAsk, onToGeometry }: {
  items: GraphItem[];
  env: Env;
  onAsk?: (q: string) => void;
  /** Carry an equation's figure into the Geometry panel (a circle's centre and radius). */
  onToGeometry?: (steps: string[]) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(640);
  const [view, setView] = useState<View>(DEFAULT_VIEW);
  const [hover, setHover] = useState<{ px: number; py: number; text: string } | null>(null);
  const [trace, setTrace] = useState<{ item: number; x: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const pointers = useRef(new Map<number, [number, number]>());
  const pinch = useRef<{ d: number; view: View } | null>(null);
  const drag = useRef<{ x: number; y: number; view: View } | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = view.scale || width / 20;
  const toPx = useCallback((x: number, y: number): [number, number] => [width / 2 + (x - view.cx) * scale, HEIGHT / 2 - (y - view.cy) * scale], [width, view, scale]);
  const toUnit = useCallback((px: number, py: number): [number, number] => [view.cx + (px - width / 2) / scale, view.cy - (py - HEIGHT / 2) / scale], [width, view, scale]);
  const xLo = view.cx - width / 2 / scale, xHi = view.cx + width / 2 / scale;
  const yLo = view.cy - HEIGHT / 2 / scale, yHi = view.cy + HEIGHT / 2 / scale;

  // Functions of x (with the current parameters) for key points, trace, sound and words.
  const fxs = useMemo(() => items.map((it) => (it.plot.kind === "fx" ? ((x: number) => (it.plot as Extract<Plot, { kind: "fx" }>).f({ ...env, x })) : null)), [items, env]);

  const pois: Poi[] = useMemo(() => {
    const out: Poi[] = [];
    fxs.forEach((f, i) => {
      if (!f) return;
      const name = items[i].label;
      const y0 = f(0);
      if (Number.isFinite(y0) && 0 >= xLo && 0 <= xHi) out.push({ x: 0, y: y0, what: `${name} crosses the y-axis` });
      for (const [x] of intersections(f, () => 0, xLo, xHi)) out.push({ x, y: 0, what: `${name} crosses the x-axis` });
      // turning points: the slope changes sign
      const n = 400, h = (xHi - xLo) / n;
      for (let k = 1; k < n; k++) {
        const x = xLo + k * h;
        const [a, b, c] = [f(x - h), f(x), f(x + h)];
        if ([a, b, c].every(Number.isFinite) && Math.abs(c - a) < (yHi - yLo)) {
          if (b < a && b <= c) out.push({ x: r2(x), y: r2(b), what: `${name} low point` });
          if (b > a && b >= c) out.push({ x: r2(x), y: r2(b), what: `${name} high point` });
        }
      }
    });
    for (let a = 0; a < fxs.length; a++)
      for (let b = a + 1; b < fxs.length; b++)
        if (fxs[a] && fxs[b])
          for (const [x, y] of intersections(fxs[a]!, fxs[b]!, xLo, xHi)) out.push({ x, y, what: `${items[a].label} and ${items[b].label} meet` });
    return out;
  }, [fxs, items, xLo, xHi, yLo, yHi]);

  // ---------------------------------------------------------------- drawing
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = HEIGHT * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, HEIGHT);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, width, HEIGHT);

    // grid
    const major = niceStep(xHi - xLo), minor = major / 5;
    const line = (x1: number, y1: number, x2: number, y2: number) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
    g.lineWidth = 1;
    for (const [step, colour] of [[minor, "#f4f3f1"], [major, "#e2e0dd"]] as [number, string][]) {
      g.strokeStyle = colour;
      for (let x = Math.ceil(xLo / step) * step; x <= xHi; x += step) line(toPx(x, 0)[0], 0, toPx(x, 0)[0], HEIGHT);
      for (let y = Math.ceil(yLo / step) * step; y <= yHi; y += step) line(0, toPx(0, y)[1], width, toPx(0, y)[1]);
    }
    const [ox, oy] = toPx(0, 0);
    g.strokeStyle = "#57534e";
    g.lineWidth = 1.5;
    line(0, oy, width, oy);
    line(ox, 0, ox, HEIGHT);
    g.fillStyle = "#78716c";
    g.font = "11px system-ui, sans-serif";
    g.textAlign = "center";
    for (let x = Math.ceil(xLo / major) * major; x <= xHi; x += major) {
      if (Math.abs(x) < major / 2) continue;
      if (toPx(x, 0)[0] < 14 || toPx(x, 0)[0] > width - 14) continue; // would be clipped at the edge
      g.fillText(fmtNum(x), toPx(x, 0)[0], Math.min(HEIGHT - 4, Math.max(12, oy + 14)));
    }
    g.textAlign = "left";
    for (let y = Math.ceil(yLo / major) * major; y <= yHi; y += major) {
      if (Math.abs(y) < major / 2) continue;
      if (toPx(0, y)[1] < 12 || toPx(0, y)[1] > HEIGHT - 6) continue;
      g.fillText(fmtNum(y), Math.min(width - 30, Math.max(4, ox + 5)), toPx(0, y)[1] + 4);
    }

    items.forEach((it, i) => {
      const st = styleOf(i);
      const p = it.plot;
      g.strokeStyle = st.color;
      g.fillStyle = st.color;
      g.lineWidth = 2.5;
      g.setLineDash(st.dash);
      const path = (pts: ([number, number] | null)[]) => {
        g.beginPath();
        let pen = false, prev: [number, number] | null = null;
        for (const q of pts) {
          if (!q || !Number.isFinite(q[0]) || !Number.isFinite(q[1]) || Math.abs(q[1]) > 1e5 || Math.abs(q[0]) > 1e5) { pen = false; prev = null; continue; }
          // a jump far off screen is an asymptote, not a line to draw
          if (prev && Math.abs(q[1] - prev[1]) > HEIGHT * 1.5) pen = false;
          if (pen) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]);
          pen = true;
          prev = q;
        }
        g.stroke();
      };
      const e = env;
      if (p.kind === "fx" || p.kind === "ineqY") {
        const pts: ([number, number] | null)[] = [];
        for (let px = 0; px <= width; px += 1) {
          const x = toUnit(px, 0)[0];
          pts.push(toPx(x, p.f({ ...e, x })));
        }
        if (p.kind === "ineqY") {
          // shade above or below the boundary
          g.save();
          g.globalAlpha = 0.16;
          g.setLineDash([]);
          const below = p.op === "<" || p.op === "<=";
          for (const q of pts) {
            if (!q || !Number.isFinite(q[1])) continue;
            const yb = Math.max(-1, Math.min(HEIGHT + 1, q[1]));
            g.fillRect(q[0], below ? yb : 0, 1.2, below ? HEIGHT - yb : yb);
          }
          g.restore();
          if (p.op === "<" || p.op === ">") g.setLineDash([7, 6]); // strict: dashed boundary
        }
        path(pts);
      } else if (p.kind === "fy") {
        const pts: ([number, number] | null)[] = [];
        for (let py = 0; py <= HEIGHT; py += 1) {
          const y = toUnit(0, py)[1];
          pts.push(toPx(p.f({ ...e, y }), y));
        }
        path(pts);
      } else if (p.kind === "polar") {
        const pts: ([number, number] | null)[] = [];
        for (let k = 0; k <= 4000; k++) {
          const th = (k / 4000) * 12 * Math.PI;
          const r = p.f({ ...e, theta: th });
          pts.push(toPx(r * Math.cos(th), r * Math.sin(th)));
        }
        path(pts);
      } else if (p.kind === "param") {
        const pts: ([number, number] | null)[] = [];
        for (let k = 0; k <= 1500; k++) {
          const t = (k / 1500) * 2 * Math.PI;
          pts.push(toPx(p.X({ ...e, t }), p.Y({ ...e, t })));
        }
        path(pts);
      } else if (p.kind === "point") {
        const [x, y] = [p.X(e), p.Y(e)];
        const [px, py] = toPx(x, y);
        g.setLineDash([]);
        g.beginPath();
        g.arc(px, py, 5, 0, 2 * Math.PI);
        g.fill();
        g.fillStyle = "#1c1917";
        g.font = "600 12px system-ui, sans-serif";
        g.fillText(`(${fmtNum(x)}, ${fmtNum(y)})`, px + 8, py - 8);
      } else if (p.kind === "implicit") {
        // Marching squares over F(x, y) = 0; inequalities shade where they hold.
        const cell = 4;
        const nx = Math.ceil(width / cell) + 1, ny = Math.ceil(HEIGHT / cell) + 1;
        const F = new Float64Array(nx * ny);
        for (let j = 0; j < ny; j++)
          for (let k = 0; k < nx; k++) {
            const [x, y] = toUnit(k * cell, j * cell);
            F[j * nx + k] = p.F({ ...e, x, y });
          }
        if (p.op !== "=") {
          g.save();
          g.globalAlpha = 0.16;
          for (let j = 0; j < ny - 1; j++)
            for (let k = 0; k < nx - 1; k++)
              if (holds(p.op, F[j * nx + k])) g.fillRect(k * cell, j * cell, cell, cell);
          g.restore();
          if (p.op === "<" || p.op === ">") g.setLineDash([7, 6]);
        }
        g.beginPath();
        const lerp = (a: number, b: number) => a / (a - b);
        for (let j = 0; j < ny - 1; j++)
          for (let k = 0; k < nx - 1; k++) {
            const v = [F[j * nx + k], F[j * nx + k + 1], F[(j + 1) * nx + k + 1], F[(j + 1) * nx + k]];
            if (!v.every(Number.isFinite)) continue;
            const [x0, y0] = [k * cell, j * cell];
            const edges: [number, number][] = [];
            if (Math.sign(v[0]) !== Math.sign(v[1])) edges.push([x0 + cell * lerp(v[0], v[1]), y0]);
            if (Math.sign(v[1]) !== Math.sign(v[2])) edges.push([x0 + cell, y0 + cell * lerp(v[1], v[2])]);
            if (Math.sign(v[3]) !== Math.sign(v[2])) edges.push([x0 + cell * lerp(v[3], v[2]), y0 + cell]);
            if (Math.sign(v[0]) !== Math.sign(v[3])) edges.push([x0, y0 + cell * lerp(v[0], v[3])]);
            // a sign change across a huge value is a pole (1/x), not a curve
            const big = Math.max(...v.map(Math.abs));
            if (edges.length >= 2 && big < 1e3 * scale) {
              g.moveTo(...edges[0]); g.lineTo(...edges[1]);
              if (edges.length === 4) { g.moveTo(...edges[2]); g.lineTo(...edges[3]); }
            }
          }
        g.stroke();
      }
      g.setLineDash([]);
    });

    // key points
    g.fillStyle = "#fff";
    g.strokeStyle = "#57534e";
    g.lineWidth = 1.5;
    for (const q of pois) {
      const [px, py] = toPx(q.x, q.y);
      if (px < 0 || px > width || py < 0 || py > HEIGHT) continue;
      g.beginPath();
      g.arc(px, py, 4, 0, 2 * Math.PI);
      g.fill();
      g.stroke();
    }
    // the trace marker
    if (trace && fxs[trace.item]) {
      const y = fxs[trace.item]!(trace.x);
      if (Number.isFinite(y)) {
        const [px, py] = toPx(trace.x, y);
        g.strokeStyle = styleOf(trace.item).color;
        g.lineWidth = 3;
        g.beginPath();
        g.arc(px, py, 8, 0, 2 * Math.PI);
        g.stroke();
      }
    }
  }, [items, env, width, view, toPx, toUnit, xLo, xHi, yLo, yHi, pois, trace, fxs, scale]);

  // ---------------------------------------------------------------- moving the view
  const zoom = (factor: number, at?: [number, number]) => {
    setView((v) => {
      const s = (v.scale || width / 20) * factor;
      if (s < 0.5 || s > 50000) return v;
      if (!at) return { ...v, scale: s };
      // keep the point under the cursor fixed
      const [ux, uy] = [v.cx + (at[0] - width / 2) / (v.scale || width / 20), v.cy - (at[1] - HEIGHT / 2) / (v.scale || width / 20)];
      return { cx: ux - (at[0] - width / 2) / s, cy: uy + (at[1] - HEIGHT / 2) / s, scale: s };
    });
  };

  function onPointerDown(e: React.PointerEvent) {
    (e.target as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), view: { ...view, scale } };
      drag.current = null;
    } else drag.current = { x: e.clientX, y: e.clientY, view: { ...view, scale } };
  }
  function onPointerMove(e: React.PointerEvent) {
    const rect = canvas.current!.getBoundingClientRect();
    const [px, py] = [e.clientX - rect.left, e.clientY - rect.top];
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      setView({ ...pinch.current.view, scale: Math.max(0.5, Math.min(50000, pinch.current.view.scale * (d / pinch.current.d))) });
      return;
    }
    if (drag.current) {
      const d = drag.current;
      setView({ cx: d.view.cx - (e.clientX - d.x) / d.view.scale, cy: d.view.cy + (e.clientY - d.y) / d.view.scale, scale: d.view.scale });
      setHover(null);
      return;
    }
    // hover: the nearest key point, else the nearest curve of x
    let best: { d: number; text: string; px: number; py: number } | null = null;
    for (const q of pois) {
      const [qx, qy] = toPx(q.x, q.y);
      const d = Math.hypot(qx - px, qy - py);
      if (d < 12 && (!best || d < best.d)) best = { d, px: qx, py: qy, text: `${q.what}: (${fmtNum(q.x)}, ${fmtNum(q.y)})` };
    }
    if (!best) {
      const x = toUnit(px, py)[0];
      fxs.forEach((f, i) => {
        if (!f) return;
        const y = f(x);
        if (!Number.isFinite(y)) return;
        const [qx, qy] = toPx(x, y);
        const d = Math.abs(qy - py);
        if (d < 10 && (!best || d < best.d)) best = { d, px: qx, py: qy, text: `${items[i].label}: (${fmtNum(x)}, ${fmtNum(y)})` };
      });
    }
    setHover(best);
  }
  function onPointerUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    drag.current = null;
  }
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault(); // zoom the graph, not the page
      const rect = c.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY * 0.0015), [e.clientX - rect.left, e.clientY - rect.top]);
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
  });

  // ---------------------------------------------------------------- trace and sound
  const traceable = fxs.map((f, i) => (f ? i : -1)).filter((i) => i >= 0);
  function tone(y: number, ms = 120) {
    const ctx = (audio.current ??= new AudioContext());
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    const frac = Math.max(0, Math.min(1, (y - yLo) / (yHi - yLo)));
    osc.frequency.value = 220 * Math.pow(4, frac); // two octaves: low on the graph = low pitch
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000 + 0.02);
  }
  function sayTrace(item: number, x: number) {
    const y = fxs[item]!(x);
    const near = pois.find((q) => Math.abs(q.x - x) < (xHi - xLo) / 80 && Math.abs(q.y - y) < (yHi - yLo) / 40);
    announce(`${items[item].label}: x ${fmtNum(x)}, y ${Number.isFinite(y) ? fmtNum(y) : "undefined"}${near ? `. ${near.what}` : ""}`);
    if (Number.isFinite(y)) tone(y);
  }
  function onKey(e: React.KeyboardEvent) {
    const stepX = (xHi - xLo) / (e.shiftKey ? 200 : 40);
    const k = e.key;
    if (k === "t" || k === "T") {
      e.preventDefault();
      if (trace) { setTrace(null); announce("Trace off. Arrow keys move the view."); return; }
      if (!traceable.length) { announce("Tracing needs a y equals line on the graph.", true); return; }
      const x = r2(Math.max(xLo, Math.min(xHi, 0)));
      setTrace({ item: traceable[0], x });
      announce("Trace on. Left and right move along the line, brackets switch lines, T turns it off.");
      sayTrace(traceable[0], x);
      return;
    }
    if (trace) {
      if (k === "ArrowLeft" || k === "ArrowRight") {
        e.preventDefault();
        const x = r2(trace.x + (k === "ArrowRight" ? stepX : -stepX));
        setTrace({ ...trace, x });
        sayTrace(trace.item, x);
        // keep the traced point in view
        if (x < xLo || x > xHi) setView((v) => ({ ...v, cx: x, scale }));
        return;
      }
      if (k === "[" || k === "]") {
        e.preventDefault();
        const at = traceable.indexOf(trace.item);
        const item = traceable[(at + (k === "]" ? 1 : traceable.length - 1)) % traceable.length];
        setTrace({ item, x: trace.x });
        sayTrace(item, trace.x);
        return;
      }
    }
    const pan = (dx: number, dy: number) => setView((v) => ({ cx: v.cx + dx, cy: v.cy + dy, scale }));
    const amount = (xHi - xLo) / 10;
    if (k === "ArrowLeft") pan(-amount, 0);
    else if (k === "ArrowRight") pan(amount, 0);
    else if (k === "ArrowUp") pan(0, amount);
    else if (k === "ArrowDown") pan(0, -amount);
    else if (k === "+" || k === "=") zoom(1.25);
    else if (k === "-" || k === "_") zoom(0.8);
    else if (k === "0") setView(DEFAULT_VIEW);
    else return;
    e.preventDefault();
  }

  async function play() {
    if (playing || !traceable.length) return;
    setPlaying(true);
    for (const i of traceable) {
      announce(`${items[i].label}, from left to right.`);
      await new Promise((r) => setTimeout(r, 700));
      for (let k = 0; k <= 60; k++) {
        const x = xLo + ((xHi - xLo) * k) / 60;
        const y = fxs[i]!(x);
        if (Number.isFinite(y) && y >= yLo && y <= yHi) tone(y, 55);
        await new Promise((r) => setTimeout(r, 45));
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    setPlaying(false);
  }

  // ---------------------------------------------------------------- words
  const description = useMemo(() => {
    const parts = items.map((it, i) => {
      const said = `${it.label}, ${latexToSpeech(it.latex)}`;
      const p = it.plot;
      if (p.kind === "fx") return `${said}: ${describeGraph(fxs[i]!, xLo, xHi)}`;
      if (p.kind === "point") return `${said}: a point at (${fmtNum(p.X(env))}, ${fmtNum(p.Y(env))}).`;
      if (p.kind === "ineqY") return `${said}: the region ${p.op.startsWith("<") ? "below" : "above"} the line is shaded${p.op.length === 1 ? ", not including the line itself" : ""}.`;
      if (p.kind === "implicit") {
        const fx = (x: number) => p.F({ ...env, x, y: 0 }), fy = (y: number) => p.F({ ...env, x: 0, y });
        const xs = intersections(fx, () => 0, xLo, xHi).map(([x]) => fmtNum(x));
        const ys = intersections(fy, () => 0, yLo, yHi).map(([y]) => fmtNum(y));
        const kind = p.op === "=" ? "a curve" : "a shaded region";
        const crosses = [xs.length ? `crosses the x-axis at x = ${xs.join(", ")}` : "", ys.length ? `crosses the y-axis at y = ${ys.join(", ")}` : ""].filter(Boolean).join(" and ");
        return `${said}: ${kind}${crosses ? `; its edge ${crosses}` : ""}.`;
      }
      if (p.kind === "polar") return `${said}: a polar curve.`;
      if (p.kind === "param") return `${said}: a parametric curve, t from 0 to 2 pi.`;
      if (p.kind === "fy") return `${said}: a curve, x as a function of y.`;
      return said;
    });
    const meets = pois.filter((q) => q.what.includes(" meet")).map((q) => `${q.what} at (${fmtNum(q.x)}, ${fmtNum(q.y)}).`);
    // pairs of y = lines that never cross in view are worth saying too
    for (let a = 0; a < items.length; a++)
      for (let b = a + 1; b < items.length; b++)
        if (fxs[a] && fxs[b] && !pois.some((q) => q.what === `${items[a].label} and ${items[b].label} meet`))
          meets.push(`${items[a].label} and ${items[b].label} don't meet between x = ${fmtNum(xLo)} and ${fmtNum(xHi)}.`);
    return [`Showing x from ${fmtNum(xLo)} to ${fmtNum(xHi)}, y from ${fmtNum(yLo)} to ${fmtNum(yHi)}.`, ...parts, ...meets].join(" ");
  }, [items, env, fxs, pois, xLo, xHi, yLo, yHi]);

  return (
    <figure className="grapher">
      <div className="grapher-tools" role="toolbar" aria-label="Graph controls">
        <button className="btn" onClick={() => zoom(1.25)} aria-label="Zoom in">＋</button>
        <button className="btn" onClick={() => zoom(0.8)} aria-label="Zoom out">−</button>
        <button className="btn" onClick={() => setView(DEFAULT_VIEW)}>Reset view</button>
        <button className="btn" onClick={() => void play()} disabled={playing || !traceable.length} title="Hear each curve from left to right: higher on the graph is a higher note">
          {playing ? "Playing…" : "🔊 Play graph"}
        </button>
        <span className="grapher-help">Drag to move, scroll or pinch to zoom. Keyboard: click the graph, arrows move, + and − zoom, T traces a line.</span>
      </div>
      <div className="grapher-canvas" ref={wrap}>
        <canvas
          ref={canvas}
          style={{ width: "100%", height: HEIGHT }}
          tabIndex={0}
          role="img"
          aria-label={`Graph. ${description} Press T to trace a line with the arrow keys.`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onKey}
        />
        {hover && (
          <div className="grapher-tip" style={{ left: hover.px + 10, top: hover.py - 30 }} aria-hidden="true">{hover.text}</div>
        )}
      </div>
      <ul className="graph-legend" aria-hidden="true">
        {items.map((it, i) => (
          <li key={it.id}>
            <svg className="legend-swatch" width="34" height="10">
              <line x1="2" x2="32" y1="5" y2="5" style={{ stroke: styleOf(i).color, strokeDasharray: styleOf(i).dash.join(" ") }} strokeWidth="3" />
            </svg>
            <span>{it.label}:</span>
            <Markdown>{`$${it.latex}$`}</Markdown>
          </li>
        ))}
      </ul>
      <figcaption>{description}</figcaption>
      <TwoViews title="Algebra meets geometry" views={[systemsView(pois)].filter((v): v is Insight => !!v)} onAsk={onAsk} />
      {items.filter((it) => it.plot.kind !== "fx").map((it) => (
        <TwoViews key={it.id} title={`${it.label}: the geometry of this equation`} views={plotViews(it.latex, it.plot, env)} onAsk={onAsk} onToGeometry={onToGeometry} />
      ))}
      <Notice items={items} fxs={fxs} lo={xLo} hi={xHi} env={env} onAsk={onAsk} onToGeometry={onToGeometry} />
    </figure>
  );
}

/**
 * "What to notice": the properties of each graphed function, as AP questions
 * ask about them, worked out for the visible x-range (recomputed shortly
 * after the view stops moving). "Read this graph as f′" answers questions
 * about f from the graph of its derivative; the candidates test finds
 * absolute extrema on a closed interval.
 */
function Notice({ items, fxs, lo, hi, env, onAsk, onToGeometry }: {
  items: GraphItem[];
  fxs: (((x: number) => number) | null)[];
  lo: number;
  hi: number;
  env: Env;
  onAsk?: (q: string) => void;
  onToGeometry?: (steps: string[]) => void;
}) {
  const [range, setRange] = useState<[number, number]>([Math.floor(lo), Math.ceil(hi)]);
  useEffect(() => {
    const t = window.setTimeout(() => setRange([Math.floor(lo), Math.ceil(hi)]), 350);
    return () => window.clearTimeout(t);
  }, [lo, hi]);
  const [asDerivative, setAsDerivative] = useState<Record<string, boolean>>({});
  const [intervals, setIntervals] = useState<Record<string, [string, string]>>({});
  const results = useMemo(() => items.map((it, i) => {
    const f = fxs[i];
    if (!f) return null;
    try {
      return asDerivative[it.id] ? analyzeAsDerivative(f, range[0], range[1]) : analyze(f, range[0], range[1]);
    } catch {
      return null;
    }
  }), [items, fxs, range, asDerivative]);
  const graphed = items.map((it, i) => ({ it, i })).filter(({ i }) => fxs[i]);
  if (!graphed.length) return null;
  return (
    <section className="graph-notice" aria-label="What to notice about the graphs">
      <h4>What to notice <span className="set-hint">for x from {nice(range[0])} to {nice(range[1])}; limits are checked far beyond</span></h4>
      {graphed.map(({ it, i }, k) => {
        const props = results[i] ?? [];
        const [a, b] = intervals[it.id] ?? [String(range[0] < 0 && range[1] > 0 ? Math.max(range[0], -5) : range[0]), String(Math.min(range[1], 5))];
        const cand: Property[] = !asDerivative[it.id] && fxs[i] ? candidatesTest(fxs[i]!, Number(a), Number(b)) : [];
        return (
          <details key={it.id} open={k === 0}>
            <summary>
              {it.label}: <Markdown>{`$${it.latex}$`}</Markdown>
            </summary>
            <TwoViews title="The geometry of this equation" views={plotViews(it.latex, it.plot, env)} onAsk={onAsk} onToGeometry={onToGeometry} />
            <label className="keypad-check notice-toggle">
              <input type="checkbox" checked={!!asDerivative[it.id]} onChange={(e) => setAsDerivative((m) => ({ ...m, [it.id]: e.target.checked }))} />
              Read this graph as f′(x): what it tells you about f (as in &ldquo;the graph of f′ is shown&rdquo;)
            </label>
            <dl className="notice-list">
              {props.map((p) => (
                <div key={p.name}>
                  <dt>{p.name}</dt>
                  <dd>{p.value}</dd>
                </div>
              ))}
            </dl>
            {!asDerivative[it.id] && (
              <div className="notice-interval">
                <span>Absolute extrema on</span>
                <label>[<input value={a} onChange={(e) => setIntervals((m) => ({ ...m, [it.id]: [e.target.value, b] }))} aria-label="Interval start" inputMode="decimal" /></label>,
                <label><input value={b} onChange={(e) => setIntervals((m) => ({ ...m, [it.id]: [a, e.target.value] }))} aria-label="Interval end" inputMode="decimal" />]</label>
                <span className="set-hint">(the candidates test: endpoints and critical points)</span>
                {cand.length > 0 && (
                  <dl className="notice-list">
                    {cand.map((p) => (
                      <div key={p.name}>
                        <dt>{p.name}</dt>
                        <dd>{p.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            )}
          </details>
        );
      })}
    </section>
  );
}
