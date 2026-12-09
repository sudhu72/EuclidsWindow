import { useEffect, useMemo, useRef, useState } from "react";
import { announce } from "./announce";
import { clearRoomPick, openEuclid, openPractice, peekRoomFigure, peekRoomPick } from "./euclidLink";
import { MicButton, SpeakButton } from "./VoiceControls";
import { angleAt, check, dist, justify, meet, moves, solve, type Obj, type Solved, type XY } from "./construct";
import { apply, build, ctx, describe, nextName, TOOL_INFO, UNIT, type Tool } from "./roomCommands";
import { EUCLID_TOOLS, FREE_TOOLS, GROUP_INTRO, GROUPS, PROBLEMS, type RoomProblem } from "./roomProblems";
import { recordSolve, useRoomProgress, type RoomProgress } from "./roomProgress";

// ── progress: best moves per problem (on the learner's map), and the tools that earns
type Progress = RoomProgress;
const BASE: Tool[] = ["point", "straightedge", "compass", "ruler", "protractor"];
function earned(p: Progress): Set<Tool> {
  return new Set(PROBLEMS.filter((x) => x.earns && p[x.id] !== undefined).map((x) => x.earns!));
}
const EARNED_BY: Partial<Record<Tool, string>> = Object.fromEntries(
  PROBLEMS.filter((x) => x.earns).map((x) => [x.earns!, x.euclid ?? x.title]).reverse(),
);

/**
 * The Compass Room: exact geometric construction with Euclid's tools. The
 * canvas is on the left, the tools on the right. Every action is also a
 * command (typed, spoken, or chosen from point buttons), so it works without
 * a pointer. A construction is checked by moving its givens: a real one
 * follows, one placed by eye does not.
 */
export default function CompassRoom({ onAsk }: { onAsk: (q: string) => void }) {
  const [progress, setProgress] = useRoomProgress();
  // Arrived from the Elements on one construction: open it straight away.
  const [open, setOpen] = useState<RoomProblem | "free" | null>(() => {
    const pick = peekRoomPick();
    return pick === "free" ? "free" : PROBLEMS.find((p) => p.id === pick) ?? null;
  });
  const [carried, setCarried] = useState(peekRoomFigure);
  useEffect(clearRoomPick, []);
  const have = earned(progress);

  if (open) {
    return (
      <Workspace
        key={open === "free" ? "free" : open.id}
        problem={open === "free" ? null : open}
        carried={open === "free" ? carried : []}
        earnedTools={have}
        best={open === "free" ? undefined : progress[open.id]}
        onSolved={(id, n) => {
          setProgress({ ...progress, [id]: Math.min(n, progress[id] ?? Infinity) });
          recordSolve(id, n);
        }}
        onBack={() => { setOpen(null); setCarried([]); }}
        onAsk={onAsk}
      />
    );
  }
  const done = PROBLEMS.filter((p) => !p.impossible && progress[p.id] !== undefined).length;
  const total = PROBLEMS.filter((p) => !p.impossible).length;
  return (
    <div className="lesson cr">
      <div className="lesson-body">
        <h2 className="about-title">The Compass Room</h2>
        <p className="about-lead">Make exact figures with the fewest, simplest tools, and see why they must be right.</p>
        <details className="cr-rules">
          <summary>The rules of the room</summary>
          <ul>
            <li><strong>Straightedge</strong> (Postulates 1 and 2): join two points, or extend a line. It has no markings.</li>
            <li><strong>Compass</strong> (Postulate 3): draw a circle with any centre through any point. Euclid&rsquo;s compass collapses when you lift it; prove I.2 and you may carry a width.</li>
            <li><strong>New points</strong> come only from where lines and circles cross, or are chosen freely. Nothing is placed by eye.</li>
            <li><strong>Ruler and protractor</strong> are here to measure, not to build. A construction that leans on a measurement only works for the figure in front of you.</li>
            <li><strong>Checking</strong> moves the givens: a construction is right if it stays right wherever they go.</li>
            <li><strong>Earned tools.</strong> Once you have constructed a midpoint, a perpendicular, a parallel or a bisector, it becomes one move, the way Euclid cites an earlier proposition instead of repeating it.</li>
          </ul>
          <p>Each step you take is written as a reason, so a finished construction reads like Euclid&rsquo;s proof.</p>
        </details>
        <p className="set-hint">
          {done} of {total} built · tools earned: {have.size ? [...have].map((t) => TOOL_INFO[t].name).join(", ") : "none yet"}{" "}
          <button className="link" onClick={() => setOpen("free")}>Draw freely, with every tool →</button>
        </p>
        {GROUPS.map((g) => (
          <section key={g} className="cr-group" aria-labelledby={`cr-${g}`}>
            <h3 id={`cr-${g}`}>{g}</h3>
            {GROUP_INTRO[g] && <p className="cr-intro">{GROUP_INTRO[g]}</p>}
            <ul className="cr-list">
              {PROBLEMS.filter((p) => p.group === g).map((p) => (
                <li key={p.id}>
                  <button className="cr-card" onClick={() => setOpen(p)}>
                    <span className="cr-card-title">{p.title}</span>
                    {p.euclid && <span className="cr-ref">{refLabel(p.euclid)}</span>}
                    {p.axiom && !p.euclid?.startsWith("I.Post") && !p.euclid?.startsWith("I.CN") && <span className="cr-ref">{p.axiom}</span>}
                    {p.impossible ? <span className="cr-par">impossible</span>
                      : progress[p.id] !== undefined ? <span className="cr-done">✓ {progress[p.id]} move{progress[p.id] === 1 ? "" : "s"} (par {p.classic})</span>
                      : <span className="cr-par">par {p.classic}</span>}
                    {p.earns && <span className="cr-earn">earns {TOOL_INFO[p.earns].name.toLowerCase()}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Where a spot is, in words: "upper left", "near C", for a listener. */
function whereIn(p: XY, pts: { name: string; p: XY }[]): string {
  const closest = pts.map((q) => ({ ...q, d: dist(q.p, p) })).sort((a, b) => a.d - b.d)[0];
  const v = p[1] < 23 ? "upper" : p[1] > 47 ? "lower" : "middle";
  const h = p[0] < 33 ? "left" : p[0] > 67 ? "right" : "centre";
  const zone = v === "middle" && h === "centre" ? "centre" : v === "middle" ? h : h === "centre" ? v : `${v} ${h}`;
  return closest && closest.d < 15 ? `${zone}, near ${closest.name}` : zone;
}

/** The figure in words: what is drawn, and the lengths and angles that matter. */
function describeFigure(objs: Obj[], s: Solved): string {
  const pts = objs.filter((o): o is Extract<Obj, { kind: "point" }> => o.kind === "point" && !o.hidden && !!s.pts[o.id]);
  const out: string[] = [];
  out.push(pts.length ? `Points: ${pts.map((p) => `${p.name}${p.given ? " (given)" : ""} ${whereIn(s.pts[p.id]!, [])}`).join("; ")}.` : "No points yet.");
  for (const o of objs) {
    if ((o.kind !== "line" && o.kind !== "circle") || o.hidden || !s.shapes[o.id]) continue;
    const sh = s.shapes[o.id]!;
    if (sh.circle) {
      const on = pts.filter((p) => Math.abs(dist(s.pts[p.id]!, sh.circle!.c) - sh.circle!.r) < 1e-6).map((p) => p.name);
      out.push(`${describe(o)}${o.given ? " (given)" : ""}: radius ${(sh.circle.r / UNIT).toFixed(2)} units${on.length ? `, passing through ${on.join(", ")}` : ""}.`);
    } else {
      const L = sh.line!;
      const on = pts.filter((p) => {
        const x = s.pts[p.id]!, dx = L.q[0] - L.p[0], dy = L.q[1] - L.p[1];
        return Math.abs((x[0] - L.p[0]) * dy - (x[1] - L.p[1]) * dx) / Math.hypot(dx, dy) < 1e-6;
      }).map((p) => p.name);
      out.push(`${describe(o)}${o.given ? " (given)" : ""}${L.sub === "segment" ? `, length ${(dist(L.p, L.q) / UNIT).toFixed(2)} units` : ""}${on.length > 2 ? `, through ${on.join(", ")}` : ""}.`);
    }
  }
  return out.join(" ");
}

/** "I.Post.3" → "Postulate 3", "I.CN.2" → "Common notion 2", "I.47" stays. */
const refLabel = (r: string) => r.replace("I.Post.", "Postulate ").replace("I.CN.", "Common notion ");

// what each tool needs, in order
const STEPS: Record<Tool, string[]> = {
  point: [],
  straightedge: ["the first point", "the second point"],
  compass: ["the centre", "a point the circle passes through"],
  carry: ["one end of the width", "the other end of the width", "the centre"],
  mid: ["one end", "the other end"],
  perp: ["the point it goes through", "one point of the line", "another point of the line"],
  parallel: ["the point it goes through", "one point of the line", "another point of the line"],
  bisector: ["a point on one arm", "the vertex", "a point on the other arm"],
  ruler: ["one end", "the other end"],
  protractor: ["a point on one arm", "the vertex", "a point on the other arm"],
  mark: ["the start point", "a point giving the direction"],
};

type Sub = "segment" | "ray" | "line";

function Workspace({ problem, carried = [], earnedTools, best, onSolved, onBack, onAsk }: {
  problem: RoomProblem | null;
  /** free drawing only: a figure brought from elsewhere, as commands */
  carried?: string[];
  earnedTools: Set<Tool>;
  best?: number;
  onSolved: (id: string, moves: number) => void;
  onBack: () => void;
  onAsk: (q: string) => void;
}) {
  const start = useMemo(() => (problem ? build(problem.givens, { given: true }).objs : build(carried).objs), [problem, carried]);
  const [objs, setObjsState] = useState<Obj[]>(start);
  const objsRef = useRef<Obj[]>(start);
  const setObjs = (v: Obj[] | ((o: Obj[]) => Obj[])) => {
    objsRef.current = typeof v === "function" ? v(objsRef.current) : v;
    setObjsState(objsRef.current);
  };
  const [history, setHistory] = useState<Obj[][]>([]);
  const [tool, setTool] = useState<Tool>(problem ? "compass" : "straightedge");
  const [sub, setSub] = useState<Sub>("segment");
  const [markBy, setMarkBy] = useState<"length" | "angle">("length");
  const [len, setLen] = useState("3");
  const [deg, setDeg] = useState("60");
  const [pending, setPendingState] = useState<string[]>([]);
  const pendingRef = useRef<string[]>([]);
  const setPending = (v: string[]) => { pendingRef.current = v; setPendingState(v); };
  const [msg, setMsg] = useState("");
  const [verdict, setVerdict] = useState<{ ok: boolean; text: string } | null>(null);
  const [hints, setHints] = useState(0);
  const [why, setWhy] = useState(false);
  const [cmd, setCmd] = useState("");
  const [wig, setWig] = useState<Record<string, XY> | null>(null);
  const prev = useRef<Solved | undefined>(undefined);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; moved: boolean } | null>(null);

  const allowed = useMemo(() => {
    if (!problem) return new Set(FREE_TOOLS);
    const base = problem.tools ?? EUCLID_TOOLS;
    return new Set(base.filter((t) => BASE.includes(t) || earnedTools.has(t) || problem.grant?.includes(t)));
  }, [problem, earnedTools]);
  const shown: Tool[] = problem ? [...(problem.tools ?? EUCLID_TOOLS), ...(problem.grant ?? []).filter((t) => !(problem.tools ?? EUCLID_TOOLS).includes(t))] : FREE_TOOLS;

  const s = useMemo(() => {
    const r = solve(objs, wig ?? {}, prev.current);
    prev.current = r;
    return r;
  }, [objs, wig]);

  const visiblePts = objs.filter((o): o is Extract<Obj, { kind: "point" }> => o.kind === "point" && !o.hidden && !!s.pts[o.id]);
  const drawnObjs = objs.filter((o): o is Extract<Obj, { kind: "line" | "circle" }> => (o.kind === "line" || o.kind === "circle") && !o.hidden && !!s.shapes[o.id]);
  const name = (o: Obj) => describe(o);
  const where = (p: XY) => whereIn(p, visiblePts.map((q) => ({ name: q.name, p: s.pts[q.id]! })));
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [showStep, setShowStep] = useState<number | null>(null);
  // Set by "Show me"; cleared by Start over. A shown construction doesn't count as built.
  const [wasShown, setShown] = useState(false);
  const [described, setDescribed] = useState(false);

  // crossings not yet marked: what a learner can pick next
  const crossings = useMemo(() => {
    const out: { a: Obj; b: Obj; p: XY }[] = [];
    for (let i = 0; i < drawnObjs.length; i++) for (let j = i + 1; j < drawnObjs.length; j++) {
      for (const p of meet(s.shapes[drawnObjs[i].id]!, s.shapes[drawnObjs[j].id]!)) {
        if (!visiblePts.some((q) => dist(s.pts[q.id]!, p) < 1e-6) && !out.some((x) => dist(x.p, p) < 1e-6))
          out.push({ a: drawnObjs[i], b: drawnObjs[j], p });
      }
    }
    return out;
  }, [s, drawnObjs, visiblePts]);

  function moveCmd(line: string): boolean | null {
    const m = line.trim().match(/^move\s+([A-Za-z][0-9']*)\s+(?:(to|by)\s+(-?[\d.]+)\s+(-?[\d.]+)|(left|right|up|down))$/i);
    if (!m) return /^move\b/i.test(line.trim()) ? (setMsg("Try “move A left” or “move A by 5 0” or “move A to 40 30”."), false) : null;
    const o = objs.find((x) => x.kind === "point" && x.name === m[1].toUpperCase());
    if (!o || o.kind !== "point" || o.def.type !== "free") { setMsg(`${m[1].toUpperCase()} isn't a free point, so it can't be moved: it is built from others.`); return false; }
    const d = o.def;
    const step = { left: [-3, 0], right: [3, 0], up: [0, -3], down: [0, 3] }[(m[5] || "").toLowerCase() as "left"] ?? [0, 0];
    const [x, y] = m[2]?.toLowerCase() === "to" ? [+m[3], +m[4]] : m[2] ? [d.x + +m[3], d.y + +m[4]] : [d.x + step[0], d.y + step[1]];
    setHistory((h) => [...h, objs]);
    setObjs(objs.map((q) => (q.id === o.id ? { ...q, def: { type: "free", x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(70, y)) } } as Obj : q)));
    setVerdict(null);
    const t = `Moved ${o.name}. Everything built from it followed.`;
    setMsg(t); announce(t);
    return true;
  }

  function run(line: string, quiet = false): boolean {
    const mv = moveCmd(line);
    if (mv !== null) return mv;
    const objs = objsRef.current;
    const r = apply(objs, line, { allowed });
    if (!r.ok) {
      setMsg(r.msg);
      if (!quiet) announce(r.msg);
      return false;
    }
    setHistory((h) => [...h, objs]);
    setObjs(r.objs);
    setMsg(r.msg);
    setVerdict(null);
    if (!quiet) announce(r.msg);
    return true;
  }

  function choose(pointName: string) {
    const steps = STEPS[tool];
    if (!steps.length) return;
    const pending = pendingRef.current, objs = objsRef.current;
    if (pending.includes(pointName) && tool !== "carry") { setMsg(`${pointName} is already chosen.`); return; }
    const next = [...pending, pointName];
    if (next.length < steps.length) {
      setPending(next);
      announce(`${pointName}. Now choose ${steps[next.length]}.`);
      return;
    }
    setPending([]);
    const [a, b, c] = next;
    const line = {
      straightedge: `${sub} ${a} ${b}`,
      compass: `circle ${a} ${b}`,
      carry: `circle ${c} radius ${a} ${b}`,
      mid: `midpoint ${nextName(objs)} of ${a} ${b}`,
      perp: `perpendicular through ${a} to ${b} ${c}`,
      parallel: `parallel through ${a} to ${b} ${c}`,
      bisector: `bisector at ${b} of ${a} ${c}`,
      ruler: `measure ${a} ${b}`,
      protractor: `angle ${a} ${b} ${c}`,
      mark: markBy === "length" ? `mark ${nextName(objs)} at ${len} from ${a} toward ${b}` : `turn ${nextName(objs)} at ${a} from ${b} by ${deg} length ${len}`,
      point: "",
    }[tool];
    run(line);
  }

  function markCrossing(x: { a: Obj; b: Obj; p: XY }) {
    const n = nextName(objsRef.current);
    const ok = run(`meet ${name(x.a)} / ${name(x.b)} as ${n} near ${x.p[0]} ${x.p[1]}`);
    return ok ? n : null;
  }

  // ── pointer on the canvas ────────────────────────────────────────────────
  function world(e: React.PointerEvent): { p: XY; snap: number } {
    const m = svg.current!.getScreenCTM()!;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { p: [pt.x, pt.y], snap: 14 / m.a };
  }
  function nearestPoint(p: XY, snap: number) {
    let best: { id: string; d: number } | null = null;
    for (const o of visiblePts) {
      const d = dist(s.pts[o.id]!, p);
      if (d < snap && (!best || d < best.d)) best = { id: o.id, d };
    }
    return best?.id ?? null;
  }
  function onDown(e: React.PointerEvent) {
    const { p, snap } = world(e);
    const id = nearestPoint(p, snap);
    const o = id ? objs.find((x) => x.id === id) : null;
    if (o && o.kind === "point" && o.def.type === "free") {
      drag.current = { id: o.id, moved: false };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    }
  }
  function onMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const { p } = world(e);
    if (!d.moved) setHistory((h) => [...h, objs]);
    d.moved = true;
    setObjs((all) => all.map((x) => (x.id === d.id && x.kind === "point" ? { ...x, def: { type: "free", x: p[0], y: p[1] } } : x)));
    setVerdict(null);
  }
  function onUp(e: React.PointerEvent) {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) return;
    const { p, snap } = world(e);
    const hit = nearestPoint(p, snap);
    if (hit) { if (STEPS[tool].length) choose(hit); return; }
    const cross = crossings.find((x) => dist(x.p, p) < snap);
    if (cross) {
      const n = markCrossing(cross);
      if (n && STEPS[tool].length) choose(n);
      return;
    }
    if (tool !== "point") { setMsg(`Choose ${STEPS[tool][pending.length]}: a point, or a crossing.`); return; }
    // a point on something drawn, or anywhere
    let best: { o: Obj; d: number; t: number } | null = null;
    for (const o of drawnObjs) {
      const sh = s.shapes[o.id]!;
      let d: number, t: number;
      if (sh.circle) { d = Math.abs(dist(sh.circle.c, p) - sh.circle.r); t = Math.atan2(p[1] - sh.circle.c[1], p[0] - sh.circle.c[0]); }
      else {
        const L = sh.line!, v: XY = [L.q[0] - L.p[0], L.q[1] - L.p[1]];
        t = ((p[0] - L.p[0]) * v[0] + (p[1] - L.p[1]) * v[1]) / (v[0] ** 2 + v[1] ** 2);
        if (L.sub !== "line") t = Math.max(0, L.sub === "segment" ? Math.min(1, t) : t);
        d = dist(p, [L.p[0] + t * v[0], L.p[1] + t * v[1]]);
      }
      if (d < snap * 0.7 && (!best || d < best.d)) best = { o, d, t };
    }
    const n = nextName(objs);
    run(best ? `point ${n} on ${name(best.o)} ${best.t.toFixed(4)}` : `point ${n} at ${p[0].toFixed(1)} ${p[1].toFixed(1)}`);
  }

  function undo() {
    if (!history.length) return;
    setObjs(history[history.length - 1]);
    setHistory((h) => h.slice(0, -1));
    setPending([]);
    setVerdict(null);
    announce("Undone.");
  }
  function restart() {
    setHistory((h) => [...h, objs]);
    setObjs(start);
    setShown(false);
    setShowStep(null);
    setPending([]);
    setVerdict(null);
    announce("Back to the givens.");
  }

  function doCheck() {
    if (!problem) return;
    const r = check(objs, (o, sol) => problem.goal(ctx(o, sol)), { jiggle: problem.jiggle ?? 0.2 });
    const n = moves(objs);
    let v: { ok: boolean; text: string };
    if (r.ok && wasShown) {
      v = { ok: true, text: "That's the construction you were shown, and it holds. To count it as yours, press Start over and build it from the givens." };
    } else if (r.ok) {
      const mv = (k: number) => `${k} move${k === 1 ? "" : "s"}`;
      const par = n < problem.classic ? `${mv(n)}: fewer than the classic ${problem.classic}! ` : n === problem.classic ? `${mv(n)}: par. ` : `${mv(n)} (it can be done in ${problem.classic}). `;
      v = { ok: true, text: `Q.E.F., which was to be done. ${par}It held every time the givens moved.` };
      const first = best === undefined;
      onSolved(problem.id, n);
      if (first && problem.earns && !earnedTools.has(problem.earns)) v.text += ` You've earned the ${TOOL_INFO[problem.earns].name.toLowerCase()} tool.`;
      setWhy(true);
    } else if (r.held > 0) {
      v = { ok: false, text: `It looks right here, but when the givens moved it held only ${r.held} of ${r.trials} times. Something depends on where a point happened to be placed. Build every point from crossings.` };
    } else {
      v = { ok: false, text: `Not yet. ${problem.task}` };
    }
    setVerdict(v);
    announce(v.text);
  }

  // move the givens back and forth so the learner sees the construction follow
  function wiggle() {
    const givens = objs.filter((o) => o.kind === "point" && o.def.type === "free" && (o.given || !problem));
    if (!givens.length) return;
    const dirs = Object.fromEntries(givens.map((g, k) => [g.id, [Math.cos(k * 2.3 + 0.7) * 6, Math.sin(k * 1.7 + 0.3) * 6] as XY]));
    if (reduced) {
      const moved = Object.fromEntries(givens.map((g) => {
        const d = (g as Extract<Obj, { kind: "point" }>).def as { x: number; y: number };
        return [g.id, [d.x + dirs[g.id][0], d.y + dirs[g.id][1]] as XY];
      }));
      setWig(moved);
      announce("The givens are moved a little; press again to put them back.");
      if (wig) setWig(null);
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const t = (now - t0) / 2400;
      if (t >= 1) { setWig(null); return; }
      const k = Math.sin(t * Math.PI * 2);
      setWig(Object.fromEntries(givens.map((g) => {
        const d = (g as Extract<Obj, { kind: "point" }>).def as { x: number; y: number };
        return [g.id, [d.x + dirs[g.id][0] * k, d.y + dirs[g.id][1] * k] as XY];
      })));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // Show me: one step per press, at the learner's own pace (no timer to race)
  function showMe() {
    if (!problem || !problem.solution.length) return;
    setHistory((h) => [...h, objs]);
    setObjs(start);
    setShowStep(0);
    setShown(true);
    announce(`Showing a construction from the givens, ${problem.solution.length} steps. Press Next step.`);
  }
  function nextStep() {
    if (!problem || showStep === null) return;
    const line = problem.solution[showStep];
    const r = apply(objs, line);
    if (r.ok) { setObjs(r.objs); setMsg(r.msg); announce(r.msg); }
    const n = showStep + 1;
    if (n >= problem.solution.length) { setShowStep(null); announce("That's the whole construction. Try Check, or Start over and build it yourself."); }
    else setShowStep(n);
  }

  useEffect(() => { setPending([]); }, [tool]);

  const steps = STEPS[tool];
  const log = objs.filter((o) => !("given" in o && o.given) && !("hidden" in o && o.hidden)).map((o) => ({ id: o.id, ...justify(o, objs) }));
  const readings = objs.filter((o): o is Extract<Obj, { kind: "measure" }> => o.kind === "measure").map((o) => {
    const ps = o.pts.map((n) => s.pts[n]);
    if (ps.some((p) => !p)) return null;
    return { id: o.id, text: ps.length === 2 ? `${o.pts.join("")} = ${(dist(ps[0]!, ps[1]!) / UNIT).toFixed(2)} units` : `∠${o.pts.join("")} = ${angleAt(ps[0]!, ps[1]!, ps[2]!).toFixed(1)}°`, ps: ps as XY[] };
  }).filter((x): x is { id: string; text: string; ps: XY[] } => !!x);

  const summary = `${problem ? problem.title : "Free drawing"}. Points ${visiblePts.map((p) => p.name).join(", ") || "none"}. Drawn: ${drawnObjs.map(name).join("; ") || "nothing yet"}.`;

  return (
    <div className="lesson cr">
      <div className="lesson-bar">
        <button className="btn" onClick={onBack}>← All constructions</button>
        <strong style={{ flex: 1 }}>{problem ? problem.title : "Draw freely"}{problem?.euclid && <span className="cr-ref"> {refLabel(problem.euclid)}</span>}</strong>
      </div>
      <div className="lesson-body">
        {problem && <p className="cr-task"><strong>{problem.impossible ? "Try it: " : "Make: "}</strong>{problem.task}</p>}
        <div className="cr-work">
          <div className="cr-canvas-wrap">
            <svg ref={svg} className="cr-canvas" viewBox="0 0 100 70" role="img" aria-label={summary}
                 onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}>
              <Figure objs={objs} s={s} pending={pending} crossings={crossings.map((x) => x.p)} readings={readings} />
            </svg>
            <div className="cr-describe">
              <button className="link" aria-expanded={described} onClick={() => setDescribed(!described)}>{described ? "Hide the description" : "Describe the figure"}</button>
              {described && <><SpeakButton text={describeFigure(objs, s)} /><p className="cr-desc">{describeFigure(objs, s)}</p></>}
            </div>
            <p className="cr-status" role="status">
              {steps.length ? <>{TOOL_INFO[tool].name}: choose <strong>{steps[pending.length]}</strong>{pending.length ? ` (have ${pending.join(", ")})` : ""}. </> : <>Point: click anywhere, or on a line or circle. </>}
              {msg && <span className="cr-msg">{msg}</span>}
            </p>
          </div>

          <aside className="cr-tools" aria-label="Tools">
            <div role="toolbar" aria-label="Construction tools" className="cr-toolbar">
              {shown.map((t) => {
                const can = allowed.has(t);
                return (
                  <button key={t} className={`cr-tool ${tool === t ? "on" : ""}`} aria-pressed={tool === t} disabled={!can}
                          onClick={() => { setTool(t); announce(`${TOOL_INFO[t].name}. ${TOOL_INFO[t].rule}`); }}
                          title={TOOL_INFO[t].rule}>
                    <span className="cr-icon" aria-hidden="true">{TOOL_INFO[t].icon}</span>
                    <span className="cr-tname">{TOOL_INFO[t].name}</span>
                    {!can && <span className="cr-lock">{EARNED_BY[t] ? `earn in ${EARNED_BY[t]}` : "not in this problem"}</span>}
                  </button>
                );
              })}
            </div>
            <p className="cr-rule">{TOOL_INFO[tool].rule}</p>
            {tool === "straightedge" && (
              <fieldset className="cr-sub"><legend>Draw a</legend>
                {(["segment", "ray", "line"] as Sub[]).map((x) => (
                  <label key={x}><input type="radio" name="cr-sub" checked={sub === x} onChange={() => setSub(x)} /> {x}</label>
                ))}
              </fieldset>
            )}
            {tool === "mark" && (
              <fieldset className="cr-sub"><legend>Mark a point by</legend>
                <label><input type="radio" name="cr-mark" checked={markBy === "length"} onChange={() => setMarkBy("length")} /> length (ruler)</label>
                <label><input type="radio" name="cr-mark" checked={markBy === "angle"} onChange={() => setMarkBy("angle")} /> angle (protractor)</label>
                <label>Length (units) <input className="cr-num" value={len} onChange={(e) => setLen(e.target.value)} inputMode="decimal" /></label>
                {markBy === "angle" && <label>Degrees <input className="cr-num" value={deg} onChange={(e) => setDeg(e.target.value)} inputMode="decimal" /></label>}
              </fieldset>
            )}
            <div className="cr-actions">
              <button className="btn" onClick={undo} disabled={!history.length}>Undo</button>
              <button className="btn" onClick={restart}>Start over</button>
              <button className="btn" onClick={wiggle} title="Move the givens and watch the construction follow">Wiggle the givens</button>
              {problem && !problem.impossible && <button className="send" onClick={doCheck}>Check</button>}
            </div>
            {problem && !problem.impossible && <p className="set-hint">Moves: {moves(objs)} · par {problem.classic}{best !== undefined ? ` · your best ${best}` : ""}</p>}
            {readings.length > 0 && (
              <div className="cr-readings"><h4>Readings</h4><ul>{readings.map((r) => <li key={r.id}>{r.text}</li>)}</ul></div>
            )}
          </aside>
        </div>

        {verdict && <p className={`cr-verdict ${verdict.ok ? "ok" : "no"}`} role="alert">{verdict.text}</p>}
        {verdict?.ok && problem?.prove && <ProveLink problem={problem} lead />}

        <div className="cr-pick">
          {steps.length > 0 && (
            <div role="group" aria-label={`Choose ${steps[pending.length]}`}>
              <span className="set-hint">Points: </span>
              {visiblePts.map((p) => (
                <button key={p.id} className={`cr-pt ${pending.includes(p.name) ? "on" : ""}`} onClick={() => choose(p.name)}>{p.name}</button>
              ))}
            </div>
          )}
          {tool === "point" && drawnObjs.length > 0 && (
            <div role="group" aria-label="Put a point on">
              <span className="set-hint">Put a point on: </span>
              {drawnObjs.map((o) => <button key={o.id} className="cr-pt" onClick={() => run(`point ${nextName(objs)} on ${name(o)} ${(0.2 + Math.random() * 0.6).toFixed(3)}`)}>{name(o)}</button>)}
            </div>
          )}
          {crossings.length > 0 && (
            <div role="group" aria-label="Crossings to mark">
              <span className="set-hint">Crossings: </span>
              {crossings.map((x, k) => (
                <button key={k} className="cr-pt cross" onClick={() => markCrossing(x)}>
                  {name(x.a)} × {name(x.b)}, {where(x.p)}
                </button>
              ))}
            </div>
          )}
          <form className="cr-cmd" onSubmit={(e) => { e.preventDefault(); if (run(cmd)) setCmd(""); }}>
            <label htmlFor="cr-cmd" className="set-hint">Or say or type a step</label>
            <span id="cr-cmd-help" className="sr-only">Commands: segment A B, line A B, ray A B, circle A B, circle C radius A B, meet circle A B / circle B A, point P on segment A B, midpoint of A B, measure A B, angle A B C, move A left.</span>
            <input id="cr-cmd" aria-describedby="cr-cmd-help" value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="e.g. circle A B · meet circle A B / circle B A · segment C A" />
            <MicButton onDictate={(t) => { setCmd(t); run(t); }} />
            <button className="btn" type="submit">Do it</button>
          </form>
        </div>

        <section className="cr-log" aria-labelledby="cr-log-h">
          <h4 id="cr-log-h">Your construction, step by step</h4>
          {log.length === 0 ? <p className="set-hint">Nothing yet. Each step will be written here with its reason.</p> : (
            <ol>
              {log.map((l) => (
                <li key={l.id}>
                  {l.text}{" "}
                  {l.ref && l.ref !== "measured" && <button className="cr-ref link" onClick={() => openEuclid(l.ref!.replace(/^I\.(\d+)$/, "I.$1"))}>{refLabel(l.ref)}</button>}
                  {l.ref === "measured" && <span className="cr-measured">measured</span>}
                </li>
              ))}
            </ol>
          )}
        </section>

        {problem && (
          <div className="cr-help">
            {problem.hints.slice(0, hints).map((h, k) => <p key={k} className="cr-hint">💡 {h}</p>)}
            {hints < problem.hints.length && <button className="link" onClick={() => setHints(hints + 1)}>{hints ? "Another hint" : "A hint"}</button>}
            {problem.solution.length > 0 && hints >= 1 && showStep === null && <> · <button className="link" onClick={showMe}>Show me a construction</button></>}
            {showStep !== null && <> · <button className="send" onClick={nextStep}>Next step ({showStep + 1} of {problem.solution.length})</button> <button className="link" onClick={() => setShowStep(null)}>Stop</button></>}
            {" · "}<button className="link" onClick={() => setWhy(!why)} aria-expanded={why}>{problem.impossible ? "Why it can't be done" : "Why it works"}</button>
            {" · "}<button className="link" onClick={() => onAsk(`Explain ${problem.euclid ? `Euclid's ${problem.euclid}, ` : ""}${problem.title.toLowerCase()}: ${problem.task}`)}>Ask the tutor</button>
            {why && (
              <div className="cr-why">
                <p>{problem.why} <SpeakButton text={problem.why} /></p>
                {problem.links?.algebra && <p><strong>Algebra:</strong> {problem.links.algebra}</p>}
                {problem.links?.calculus && <p><strong>Calculus:</strong> {problem.links.calculus}</p>}
                {problem.links?.more && <p><strong>Further:</strong> {problem.links.more}</p>}
                {problem.prove && !verdict?.ok && <ProveLink problem={problem} />}
                {problem.euclid && <button className="link" onClick={() => openEuclid(problem.euclid!)}>Trace {problem.euclid} back to the postulates →</button>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Figure({ objs, s, pending, crossings, readings }: {
  objs: Obj[]; s: Solved; pending: string[]; crossings: XY[]; readings: { id: string; ps: XY[]; text: string }[];
}) {
  const far = (p: XY, q: XY, k: number): XY => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  return (
    <g>
      {objs.map((o) => {
        if (o.kind === "point" || o.kind === "measure" || o.hidden) return null;
        const sh = s.shapes[o.id];
        if (!sh) return null;
        const cls = o.given ? "cr-given" : "cr-mine";
        if (sh.circle) return <circle key={o.id} className={`cr-shape ${cls}`} cx={sh.circle.c[0]} cy={sh.circle.c[1]} r={sh.circle.r} />;
        const L = sh.line!;
        const k = 400 / Math.max(1e-6, dist(L.p, L.q));
        const [a, b] = L.sub === "segment" ? [L.p, L.q] : L.sub === "ray" ? [L.p, far(L.p, L.q, k)] : [far(L.p, L.q, -k), far(L.p, L.q, k)];
        return <line key={o.id} className={`cr-shape ${cls}`} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />;
      })}
      {readings.map((r) => r.ps.length === 2 ? <RulerShape key={r.id} a={r.ps[0]} b={r.ps[1]} text={r.text} /> : <ProtractorShape key={r.id} a={r.ps[0]} v={r.ps[1]} c={r.ps[2]} text={r.text} />)}
      {crossings.map((p, k) => <circle key={k} className="cr-cross" cx={p[0]} cy={p[1]} r={0.9} />)}
      {objs.map((o) => {
        if (o.kind !== "point" || o.hidden || !s.pts[o.id]) return null;
        const p = s.pts[o.id]!;
        const kind = o.def.type === "along" || o.def.type === "turn" ? "measured" : o.given ? "given" : o.def.type === "free" ? "free" : "made";
        return (
          <g key={o.id}>
            {pending.includes(o.name) && <circle className="cr-sel" cx={p[0]} cy={p[1]} r={2.2} />}
            <circle className={`cr-pt-dot ${kind}`} cx={p[0]} cy={p[1]} r={0.9} />
            <text className="cr-label" x={p[0] + 1.4} y={p[1] - 1.2}>{o.name}</text>
          </g>
        );
      })}
    </g>
  );
}

/**
 * From construction to proof: a construction shows the figure can be made;
 * the proof shows why it must be what was promised. Opens the step-by-step
 * proof checker on the proposition (or on the theorem the construction uses).
 */
function ProveLink({ problem, lead }: { problem: RoomProblem; lead?: boolean }) {
  const own = problem.prove === problem.euclid;
  const text = own ? "Now prove it, step by step →" : `Now prove what it rests on (${refLabel(problem.prove!)}), step by step →`;
  return (
    <p className={lead ? "cr-prove lead" : "cr-prove"}>
      {lead && <>You have built it; Euclid would now show why it must work. </>}
      <button className={lead ? "send" : "link"} onClick={() => openPractice("proofs", `proof/${problem.prove}`)}>{text}</button>
    </p>
  );
}

/** A ruler laid along a measured segment, ticked in units. */
function RulerShape({ a, b, text }: { a: XY; b: XY; text: string }) {
  const L = dist(a, b), ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const ticks = Math.floor(L / (UNIT / 2));
  return (
    <g className="cr-ruler" transform={`translate(${a[0]} ${a[1]}) rotate(${ang})`}>
      <rect x={-1} y={0.6} width={L + 2} height={3} rx={0.4} />
      {Array.from({ length: ticks + 1 }, (_, k) => <line key={k} x1={(k * UNIT) / 2} y1={0.6} x2={(k * UNIT) / 2} y2={k % 2 ? 1.6 : 2.4} />)}
      <text x={L / 2} y={5.6} textAnchor="middle">{text.split(" = ")[1]}</text>
    </g>
  );
}

/** A protractor at the vertex of a measured angle. */
function ProtractorShape({ a, v, c, text }: { a: XY; v: XY; c: XY; text: string }) {
  const r = 7, t1 = Math.atan2(a[1] - v[1], a[0] - v[0]), t2 = Math.atan2(c[1] - v[1], c[0] - v[0]);
  let d = t2 - t1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const p1: XY = [v[0] + r * Math.cos(t1), v[1] + r * Math.sin(t1)], p2: XY = [v[0] + r * Math.cos(t1 + d), v[1] + r * Math.sin(t1 + d)];
  const mid = t1 + d / 2;
  return (
    <g className="cr-protractor">
      <circle cx={v[0]} cy={v[1]} r={r + 2} />
      <path d={`M ${p1[0]} ${p1[1]} A ${r} ${r} 0 0 ${d > 0 ? 1 : 0} ${p2[0]} ${p2[1]}`} />
      <text x={v[0] + (r + 4.5) * Math.cos(mid)} y={v[1] + (r + 4.5) * Math.sin(mid)} textAnchor="middle">{text.split(" = ")[1]}</text>
    </g>
  );
}
