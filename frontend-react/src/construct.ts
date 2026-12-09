// Straightedge-and-compass constructions, done exactly.
//
// A construction is a list of steps. Free points are the givens (and any
// arbitrary point a learner chooses); every other point is *derived*: where
// two lines or circles meet, or a point chosen on a line or circle. Lines
// and circles are drawn through points. So the whole figure is a function
// of its free points: move a given and everything built on it follows.
//
// That is how a construction is checked: the goal must still hold after the
// givens are moved at random, so a point placed by eye (which does not
// follow) fails, and a genuine construction passes.

export type PointDef =
  | { type: "free"; x: number; y: number }
  | { type: "on"; of: string; t: number }                    // a point chosen on a line or circle
  | { type: "meet"; a: string; b: string; near: [number, number] }  // where two objects meet
  | { type: "mid"; p: string; q: string }                    // earned tool: midpoint (after I.10)
  | { type: "shift"; p: string; a: string; b: string }       // P + (B − A): a second point on the parallel (earned, I.31)
  | { type: "rot"; p: string; a: string; b: string }         // P + (B − A) turned 90°: on the perpendicular (earned, I.11/12)
  | { type: "bis"; v: string; a: string; c: string }         // on the bisector of angle AVC (earned, I.9)
  | { type: "along"; from: string; toward: string; d: number }          // ruler: d units from a point toward another
  | { type: "turn"; vertex: string; from: string; deg: number; d: number }; // protractor: deg from a ray, d along it

export type Obj =
  | { id: string; kind: "point"; name: string; def: PointDef; given?: boolean; hidden?: boolean }
  | { id: string; kind: "line"; sub: "segment" | "ray" | "line"; p: string; q: string; given?: boolean; hidden?: boolean; label?: string }
  | { id: string; kind: "circle"; c: string; through?: string; r?: [string, string]; given?: boolean; hidden?: boolean; label?: string }
  | { id: string; kind: "measure"; pts: string[] };          // ruler / protractor readings (not constructions)

export type XY = [number, number];
export interface Shape { line?: { p: XY; q: XY; sub: "segment" | "ray" | "line" }; circle?: { c: XY; r: number } }
export interface Solved { pts: Record<string, XY | null>; shapes: Record<string, Shape | null> }

const EPS = 1e-7;
const d2 = (a: XY, b: XY) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
export const dist = (a: XY, b: XY) => Math.sqrt(d2(a, b));

/** Where a line and a circle, or two circles, or two lines meet. */
export function meet(a: Shape, b: Shape): XY[] {
  if (a.line && b.line) {
    const [p, r] = [a.line.p, [a.line.q[0] - a.line.p[0], a.line.q[1] - a.line.p[1]]];
    const [q, s] = [b.line.p, [b.line.q[0] - b.line.p[0], b.line.q[1] - b.line.p[1]]];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < EPS) return [];
    const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den;
    const u = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
    const pt: XY = [p[0] + t * r[0], p[1] + t * r[1]];
    return within(a.line, t) && within(b.line, u) ? [pt] : [];
  }
  if (a.circle && b.circle) {
    const [c1, r1, c2, r2] = [a.circle.c, a.circle.r, b.circle.c, b.circle.r];
    const d = dist(c1, c2);
    if (d < EPS || d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
    const l = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r1 * r1 - l * l));
    const m: XY = [c1[0] + (l * (c2[0] - c1[0])) / d, c1[1] + (l * (c2[1] - c1[1])) / d];
    const off: XY = [(-h * (c2[1] - c1[1])) / d, (h * (c2[0] - c1[0])) / d];
    return h < EPS ? [m] : [[m[0] + off[0], m[1] + off[1]], [m[0] - off[0], m[1] - off[1]]];
  }
  const L = (a.line ?? b.line)!, C = (a.circle ?? b.circle)!;
  const dx = L.q[0] - L.p[0], dy = L.q[1] - L.p[1], fx = L.p[0] - C.c[0], fy = L.p[1] - C.c[1];
  const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), Cc = fx * fx + fy * fy - C.r * C.r;
  const disc = B * B - 4 * A * Cc;
  if (disc < -EPS || A < EPS) return [];
  const ts = disc < EPS ? [-B / (2 * A)] : [(-B + Math.sqrt(disc)) / (2 * A), (-B - Math.sqrt(disc)) / (2 * A)];
  return ts.filter((t) => within(L, t)).map((t) => [L.p[0] + t * dx, L.p[1] + t * dy] as XY);
}
function within(l: { sub: string }, t: number) {
  return l.sub === "line" || (l.sub === "ray" ? t >= -1e-9 : t >= -1e-9 && t <= 1 + 1e-9);
}

/**
 * Lay out the figure from its free points. `moved` overrides free points;
 * `prev` (an earlier solve) keeps each meeting point on the same branch as
 * things move, the way a pencil would follow it.
 */
export function solve(objs: Obj[], moved: Record<string, XY> = {}, prev?: Solved): Solved {
  const pts: Record<string, XY | null> = {}, shapes: Record<string, Shape | null> = {};
  for (const o of objs) {
    if (o.kind === "point") {
      const d = o.def;
      if (d.type === "free") pts[o.id] = moved[o.id] ?? [d.x, d.y];
      else if (d.type === "mid") {
        const [p, q] = [pts[d.p], pts[d.q]];
        pts[o.id] = p && q ? [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] : null;
      } else if (d.type === "shift" || d.type === "rot") {
        const [p, a, b] = [pts[d.p], pts[d.a], pts[d.b]];
        if (!p || !a || !b) pts[o.id] = null;
        else {
          const v: XY = [b[0] - a[0], b[1] - a[1]];
          pts[o.id] = d.type === "shift" ? [p[0] + v[0], p[1] + v[1]] : [p[0] - v[1], p[1] + v[0]];
        }
      } else if (d.type === "bis") {
        const [v, a, c] = [pts[d.v], pts[d.a], pts[d.c]];
        if (!v || !a || !c || dist(v, a) < EPS || dist(v, c) < EPS) pts[o.id] = null;
        else {
          const [la, lc] = [dist(v, a), dist(v, c)];
          const u: XY = [(a[0] - v[0]) / la + (c[0] - v[0]) / lc, (a[1] - v[1]) / la + (c[1] - v[1]) / lc];
          pts[o.id] = Math.hypot(u[0], u[1]) < EPS ? null : [v[0] + u[0] * 10, v[1] + u[1] * 10];
        }
      } else if (d.type === "along") {
        const [a, b] = [pts[d.from], pts[d.toward]];
        const len = a && b ? dist(a, b) : 0;
        pts[o.id] = a && b && len > EPS ? [a[0] + ((b[0] - a[0]) * d.d) / len, a[1] + ((b[1] - a[1]) * d.d) / len] : null;
      } else if (d.type === "turn") {
        const [v, a] = [pts[d.vertex], pts[d.from]];
        if (!v || !a || dist(v, a) < EPS) pts[o.id] = null;
        else {
          // degrees counted anticlockwise as seen on screen (y grows downward)
          const th = Math.atan2(a[1] - v[1], a[0] - v[0]) - (d.deg * Math.PI) / 180;
          pts[o.id] = [v[0] + d.d * Math.cos(th), v[1] + d.d * Math.sin(th)];
        }
      } else if (d.type === "on") {
        const s = shapes[d.of];
        pts[o.id] = !s ? null : s.circle ? [s.circle.c[0] + s.circle.r * Math.cos(d.t), s.circle.c[1] + s.circle.r * Math.sin(d.t)]
          : [s.line!.p[0] + d.t * (s.line!.q[0] - s.line!.p[0]), s.line!.p[1] + d.t * (s.line!.q[1] - s.line!.p[1])];
      } else {
        const [a, b] = [shapes[d.a], shapes[d.b]];
        const cands = a && b ? meet(a, b) : [];
        const target = prev?.pts[o.id] ?? d.near;
        pts[o.id] = cands.length ? cands.reduce((best, c) => (d2(c, target) < d2(best, target) ? c : best)) : null;
      }
    } else if (o.kind === "line") {
      const [p, q] = [pts[o.p], pts[o.q]];
      shapes[o.id] = p && q && dist(p, q) > EPS ? { line: { p, q, sub: o.sub } } : null;
    } else if (o.kind === "circle") {
      const c = pts[o.c];
      const r = o.through ? (pts[o.through] && c ? dist(c, pts[o.through]!) : NaN)
        : o.r && pts[o.r[0]] && pts[o.r[1]] ? dist(pts[o.r[0]]!, pts[o.r[1]]!) : NaN;
      shapes[o.id] = c && r > EPS ? { circle: { c, r } } : null;
    }
  }
  return { pts, shapes };
}

// ── what a construction step is, in Euclid's terms ─────────────────────────
export function justify(o: Obj, objs: Obj[]): { text: string; ref?: string } {
  const nm = (id: string) => (objs.find((x) => x.id === id) as { name?: string } | undefined)?.name ?? id;
  if (o.kind === "line") {
    if (o.sub === "segment") return { text: `Join ${nm(o.p)} to ${nm(o.q)} with the straightedge.`, ref: "I.Post.1" };
    return { text: `Draw the ${o.sub} through ${nm(o.p)} and ${nm(o.q)}, extended${o.sub === "ray" ? " beyond " + nm(o.q) : " both ways"}.`, ref: "I.Post.2" };
  }
  if (o.kind === "circle") {
    if (o.through) return { text: `Draw the circle with centre ${nm(o.c)} through ${nm(o.through)}.`, ref: "I.Post.3" };
    return { text: `Draw the circle with centre ${nm(o.c)} and radius ${nm(o.r![0])}${nm(o.r![1])} (the compass carries a length; Euclid proves it may, in I.2).`, ref: "I.2" };
  }
  if (o.kind === "point") {
    const d = o.def;
    if (d.type === "meet") return { text: `Mark ${o.name} where they meet.` };
    if (d.type === "on") return { text: `Choose any point ${o.name} on it.` };
    if (d.type === "along") return { text: `Measure ${fmt(d.d)} from ${nm(d.from)} toward ${nm(d.toward)} with the ruler and mark ${o.name} (measured, not constructed).`, ref: "measured" };
    if (d.type === "turn") return { text: `Set the protractor at ${nm(d.vertex)} on ${nm(d.vertex)}${nm(d.from)}, mark ${fmt(d.deg)}° and ${fmt(d.d)} along: ${o.name} (measured, not constructed).`, ref: "measured" };
    if (d.type === "bis") return { text: `A helper point on the bisector at ${nm(d.v)}.` };
    if (d.type === "shift" || d.type === "rot") return { text: `A helper point for the ${d.type === "shift" ? "parallel" : "perpendicular"} through ${nm(d.p)}.` };
    if (d.type === "mid") return { text: `Mark the midpoint ${o.name} of ${nm(d.p)}${nm(d.q)} (earned: you constructed it in I.10).`, ref: "I.10" };
    return { text: `Place point ${o.name}.` };
  }
  return { text: o.pts.length === 2 ? `Measure ${o.pts.map(nm).join("")} with the ruler (a reading, not a construction).` : `Measure angle ${o.pts.map(nm).join("")} with the protractor (a reading, not a construction).` };
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** Points placed by ruler or protractor: exact drawing, but not Euclid's. */
export const measured = (objs: Obj[]) =>
  objs.filter((o) => o.kind === "point" && (o.def.type === "along" || o.def.type === "turn")).length;

/** Moves in the construction, Euclid's way of counting: each line or circle. */
export const moves = (objs: Obj[]) =>
  objs.filter((o) => !("given" in o && o.given) && (o.kind === "line" || o.kind === "circle" || (o.kind === "point" && o.def.type === "mid"))).length;

// ── checking a goal: it must survive moving the givens ─────────────────────
export type Goal = (objs: Obj[], s: Solved) => boolean;

export function check(objs: Obj[], goal: Goal, { trials = 6, seed = 1, jiggle = 0.2 } = {}): { ok: boolean; held: number; trials: number } {
  let rnd = seed;
  const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  const base = solve(objs);
  if (!goal(objs, base)) return { ok: false, held: 0, trials };
  // Everything chosen freely moves: the givens, and any point the learner
  // "took at random" (a free point, or a point on a line or circle), since a
  // construction must work whichever point was taken. A point placed at the
  // right spot by eye, or at exactly half-way along, is caught here.
  const free = objs.filter((o) => o.kind === "point" && o.def.type === "free") as Extract<Obj, { kind: "point" }>[];
  const chosen = objs.filter((o) => o.kind === "point" && o.def.type === "on" && !o.given) as Extract<Obj, { kind: "point" }>[];
  const givens = free.filter((g) => g.given);
  const ref = givens.length >= 2 ? givens : free;
  const span = Math.max(1, ...ref.flatMap((g) => ref.map((h) => dist(base.pts[g.id]!, base.pts[h.id]!))));
  let held = 1;
  for (let k = 1; k < trials; k++) {
    const target: Record<string, XY> = {};
    for (const g of free) {
      const p = base.pts[g.id]!, f = g.given ? jiggle : jiggle / 2;
      target[g.id] = [p[0] + (rand() - 0.5) * f * span, p[1] + (rand() - 0.5) * f * span];
    }
    const dt: Record<string, number> = {};
    for (const c of chosen) {
      const d = c.def as { of: string; t: number };
      const isCircle = objs.find((o) => o.id === d.of)?.kind === "circle";
      dt[c.id] = (rand() - 0.5) * (isCircle ? 0.4 : 0.12);
    }
    let s = base;
    for (let step = 1; step <= 8; step++) {
      const moved: Record<string, XY> = {};
      for (const g of free) {
        const p = base.pts[g.id]!;
        moved[g.id] = [p[0] + ((target[g.id][0] - p[0]) * step) / 8, p[1] + ((target[g.id][1] - p[1]) * step) / 8];
      }
      const shifted = chosen.length ? objs.map((o) => (dt[o.id] !== undefined && o.kind === "point" && o.def.type === "on"
        ? { ...o, def: { ...o.def, t: o.def.t + (dt[o.id] * step) / 8 } } : o)) : objs;
      s = solve(shifted, moved, s);
    }
    if (goal(objs, s)) held++;
  }
  return { ok: held === trials, held, trials };
}

// ── helpers for writing goals ──────────────────────────────────────────────
export const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
export function drawnSegment(objs: Obj[], s: Solved, a: string, b: string): boolean {
  const [pa, pb] = [s.pts[a], s.pts[b]];
  if (!pa || !pb) return false;
  return objs.some((o) => {
    if (o.kind !== "line" || !s.shapes[o.id]) return false;
    const L = s.shapes[o.id]!.line!;
    return onLine(L, pa) && onLine(L, pb);
  });
}
export function onLine(L: { p: XY; q: XY; sub: string }, x: XY): boolean {
  const dx = L.q[0] - L.p[0], dy = L.q[1] - L.p[1], len = Math.hypot(dx, dy);
  const cross = Math.abs((x[0] - L.p[0]) * dy - (x[1] - L.p[1]) * dx) / len;
  if (cross > 1e-6 * Math.max(1, len)) return false;
  const t = ((x[0] - L.p[0]) * dx + (x[1] - L.p[1]) * dy) / (len * len);
  return within(L, t);
}
export function lines(objs: Obj[], s: Solved) {
  return objs.filter((o) => o.kind === "line" && s.shapes[o.id]).map((o) => ({ id: o.id, ...s.shapes[o.id]!.line! }));
}
export function circles(objs: Obj[], s: Solved) {
  return objs.filter((o) => o.kind === "circle" && s.shapes[o.id]).map((o) => ({ id: o.id, ...s.shapes[o.id]!.circle! }));
}
export function points(objs: Obj[], s: Solved, opts: { derivedOnly?: boolean } = {}) {
  return objs.filter((o): o is Extract<Obj, { kind: "point" }> => o.kind === "point" && !!s.pts[o.id] && !o.hidden
    && (!opts.derivedOnly || o.def.type !== "free" || !!o.given)).map((o) => ({ id: o.id, name: o.name, p: s.pts[o.id]!, given: !!o.given, free: o.def.type === "free" }));
}
export function angleAt(a: XY, b: XY, c: XY): number {
  const u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]];
  return (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]))))) * 180) / Math.PI;
}
export function direction(L: { p: XY; q: XY }): XY {
  const len = dist(L.p, L.q);
  return [(L.q[0] - L.p[0]) / len, (L.q[1] - L.p[1]) / len];
}
export const parallel = (a: { p: XY; q: XY }, b: { p: XY; q: XY }) => { const [u, v] = [direction(a), direction(b)]; return Math.abs(u[0] * v[1] - u[1] * v[0]) < 1e-6; };
export const perpendicular = (a: { p: XY; q: XY }, b: { p: XY; q: XY }) => { const [u, v] = [direction(a), direction(b)]; return Math.abs(u[0] * v[0] + u[1] * v[1]) < 1e-6; };
