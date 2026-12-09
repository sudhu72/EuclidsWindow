// The Compass Room's command language. Every action, whether clicked on the
// canvas, chosen from the point buttons, typed or spoken, becomes one of
// these lines, so the log of a construction is also its script:
//
//   point A at 30 40            point P on circle A B 2.1     point Q on segment A B 0.4
//   segment A B   line A B   ray A B          (straightedge: Postulates 1 and 2)
//   circle A B                                 (compass, centre A through B: Postulate 3)
//   circle A radius B C                        (carrying compass, earned with I.2)
//   meet circle A B / circle B A as C upper    (mark where two drawn things cross)
//   midpoint M of A B   perpendicular through P to A B   parallel through P to A B
//   bisector at B of A C                       (earned tools, once you have built them)
//   measure A B   angle A B C                  (ruler and protractor: readings only)
//   mark P at 3 from A toward B   turn P at A from B by 40 length 3   (free drawing only)

import {
  angleAt, dist, justify, meet, onLine, solve,
  type Obj, type PointDef, type Solved, type XY,
} from "./construct";

export type Tool =
  | "point" | "straightedge" | "compass" | "carry" | "mid" | "perp" | "parallel" | "bisector"
  | "ruler" | "protractor" | "mark";

export const TOOL_INFO: Record<Tool, { name: string; icon: string; rule: string }> = {
  point: { name: "Point", icon: "•", rule: "Take any point: Euclid lets you choose one at random." },
  straightedge: { name: "Straightedge", icon: "📏", rule: "Postulates 1 and 2: join two points; extend a line as far as you like. No markings." },
  compass: { name: "Compass", icon: "◯", rule: "Postulate 3: a circle with any centre through any point. It collapses when lifted." },
  carry: { name: "Carrying compass", icon: "⊚", rule: "Keeps its width when lifted. Euclid proves this is allowed in I.2; earn it by doing I.2." },
  mid: { name: "Midpoint", icon: "⋯", rule: "Earned in I.10: you have shown how, so now it is one move." },
  perp: { name: "Perpendicular", icon: "⊥", rule: "Earned in I.11 or I.12." },
  parallel: { name: "Parallel", icon: "∥", rule: "Earned in I.31." },
  bisector: { name: "Angle bisector", icon: "∠", rule: "Earned in I.9." },
  ruler: { name: "Ruler", icon: "📐", rule: "Measures a length. A reading, not a construction: Euclid's straightedge has no marks." },
  protractor: { name: "Protractor", icon: "◠", rule: "Measures an angle. A reading, not a construction." },
  mark: { name: "Ruler & protractor marks", icon: "✎", rule: "Free drawing only: place a point at a measured length or angle." },
};

/** Ruler units: one unit is 10 canvas units. */
export const UNIT = 10;

const NAME = /^[A-Z][0-9']*$/;
const isName = (t: string) => NAME.test(t.toUpperCase());

export interface Applied { objs: Obj[]; ok: boolean; msg: string; ref?: string; added: number }

export function nextName(objs: Obj[]): string {
  const used = new Set(objs.filter((o) => o.kind === "point").map((o) => (o as { name: string }).name));
  for (let k = 0; ; k++) for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    const n = k === 0 ? ch : `${ch}${k}`;
    if (!used.has(n)) return n;
  }
}

const pointByName = (objs: Obj[], n: string) =>
  objs.find((o) => o.kind === "point" && (o as { name: string }).name === n.toUpperCase()) as Extract<Obj, { kind: "point" }> | undefined;

/** "circle a b" → the drawn object it names (either order for segments and lines). */
export function resolve(objs: Obj[], text: string): Extract<Obj, { kind: "line" | "circle" }> | undefined {
  const t = text.trim().replace(/\s+/g, " ");
  const low = t.toLowerCase();
  const draw = objs.filter((o): o is Extract<Obj, { kind: "line" | "circle" }> => o.kind === "line" || o.kind === "circle");
  const byLabel = draw.find((o) => o.label === low);
  if (byLabel) return byLabel;
  const w = t.split(" ");
  const kw = w[0].toLowerCase();
  const names = w.slice(1).filter((x) => x.toLowerCase() !== "radius").map((x) => x.toUpperCase());
  const id = kw === "circle" && w.some((x) => x.toLowerCase() === "radius")
    ? `circle ${names[0]} radius ${names[1]} ${names[2]}` : `${kw} ${names.join(" ")}`;
  const found = draw.find((o) => o.id === id);
  if (found) return found;
  if ((kw === "segment" || kw === "line") && names.length === 2) return draw.find((o) => o.id === `${kw} ${names[1]} ${names[0]}`);
  return undefined;
}

export function describe(o: Obj): string {
  if (o.kind === "circle" && o.label) return o.label;
  if (o.kind === "line" && o.label) return o.label;
  return o.id;
}

function toolFor(cmd: string): Tool | null {
  return ({
    point: "point", segment: "straightedge", line: "straightedge", ray: "straightedge",
    midpoint: "mid", perpendicular: "perp", parallel: "parallel", bisector: "bisector",
    measure: "ruler", angle: "protractor", mark: "mark", turn: "mark",
  } as Record<string, Tool>)[cmd] ?? null;
}

/**
 * Apply one command. `allowed` limits the tools (a problem's rules plus what
 * the learner has earned); `given` marks what a problem starts with.
 */
export function apply(objs: Obj[], raw: string, opts: { allowed?: Set<Tool>; given?: boolean } = {}): Applied {
  const line = raw.trim().replace(/[,;]/g, " ").replace(/\s+/g, " ");
  const fail = (msg: string): Applied => ({ objs, ok: false, msg, added: 0 });
  if (!line) return fail("Say what to do, e.g. “circle A B”.");
  const w = line.split(" ");
  const cmd = w[0].toLowerCase();
  const given = !!opts.given;
  let tool = toolFor(cmd);
  if (cmd === "circle") tool = w.some((x) => x.toLowerCase() === "radius") ? "carry" : "compass";
  if (tool && opts.allowed && !opts.allowed.has(tool) && !given)
    return fail(`The ${TOOL_INFO[tool].name.toLowerCase()} isn't allowed here. ${TOOL_INFO[tool].rule}`);
  const s = solve(objs);
  const P = (n: string) => pointByName(objs, n);
  const need = (...ns: string[]) => {
    for (const n of ns) if (!isName(n) || !P(n)) return `There is no point ${n.toUpperCase()}.`;
    return null;
  };
  const add = (news: Obj[], ref?: string): Applied => {
    const all = [...objs, ...news];
    const main = news[news.length - 1];
    const j = justify(main, all);
    if (given) for (const o of news) (o as { given?: boolean }).given = true;
    return { objs: all, ok: true, msg: j.text, ref: ref ?? j.ref, added: news.length };
  };
  const hiddenGiven = (id: string) => objs.find((o) => o.id === id && "hidden" in o && o.hidden && o.kind !== "point");
  const reveal = (id: string): Applied => {
    const all = objs.map((o) => (o.id === id ? { ...o, hidden: false } as Obj : o));
    const j = justify(all.find((o) => o.id === id)!, all);
    return { objs: all, ok: true, msg: j.text, ref: j.ref, added: 0 };
  };
  const exists = (id: string) => objs.some((o) => o.id === id);
  const U = (x: string) => x.toUpperCase();

  switch (cmd) {
    case "point": {
      // point N at x y | point N on <thing> [t] | point N shift P A B | point N rot P A B
      const name = w[1] && isName(w[1]) && !["AT", "ON"].includes(U(w[1])) ? U(w[1]) : nextName(objs);
      const rest = w.slice(w[1] && U(w[1]) === name ? 2 : 1);
      if (P(name)) return fail(`There is already a point ${name}.`);
      let def: PointDef | null = null;
      if (rest[0]?.toLowerCase() === "at" && rest.length >= 3) def = { type: "free", x: +rest[1], y: +rest[2] };
      else if (rest[0]?.toLowerCase() === "on") {
        const tail = rest.slice(1);
        const num = tail.length > 1 && /^-?\d*\.?\d+$/.test(tail[tail.length - 1]) ? +tail.pop()! : null;
        const o = resolve(objs, tail.join(" "));
        if (!o) return fail(`I can't find ${tail.join(" ")} to put a point on.`);
        def = { type: "on", of: o.id, t: num ?? (o.kind === "circle" ? 2.2 : o.sub === "segment" ? 0.37 : 0.37) };
      } else if ((rest[0] === "shift" || rest[0] === "rot") && given) {
        def = { type: rest[0], p: U(rest[1]), a: U(rest[2]), b: U(rest[3]) };
      }
      if (!def || (def.type === "free" && (Number.isNaN(def.x) || Number.isNaN(def.y)))) return fail("Try “point A at 30 40” or “point P on circle A B”.");
      return add([{ id: name, kind: "point", name, def }]);
    }
    case "segment": case "line": case "ray": {
      const [a, b] = [U(w[1] ?? ""), U(w[2] ?? "")];
      const bad = need(a, b);
      if (bad) return fail(bad);
      if (a === b) return fail("A line needs two different points.");
      const id = `${cmd} ${a} ${b}`;
      if (hiddenGiven(id)) return reveal(id);
      if (exists(id) || (cmd !== "ray" && exists(`${cmd} ${b} ${a}`))) return fail(`That ${cmd} is already drawn.`);
      return add([{ id, kind: "line", sub: cmd, p: a, q: b }]);
    }
    case "circle": {
      const ri = w.findIndex((x) => x.toLowerCase() === "radius");
      const c = U(w[1] ?? "");
      if (ri > 0) {
        const [b, d] = [U(w[ri + 1] ?? ""), U(w[ri + 2] ?? "")];
        const bad = need(c, b, d);
        if (bad) return fail(bad);
        const id = `circle ${c} radius ${b} ${d}`;
        if (exists(id)) return fail("That circle is already drawn.");
        return add([{ id, kind: "circle", c, r: [b, d] }]);
      }
      const t = U(w[2] ?? "");
      const bad = need(c, t);
      if (bad) return fail(bad);
      if (c === t) return fail("The circle needs a centre and a different point to pass through.");
      const id = `circle ${c} ${t}`;
      if (hiddenGiven(id)) return reveal(id);
      if (exists(id)) return fail("That circle is already drawn.");
      return add([{ id, kind: "circle", c, through: t }]);
    }
    case "meet": {
      // meet <thing> / <thing> [as N] [near x y | upper | lower | left | right]
      const body = w.slice(1).join(" ");
      const m = body.match(/^(.*?)\s*\/\s*(.*?)(?:\s+as\s+([A-Za-z][0-9']*))?(?:\s+(near\s+-?[\d.]+\s+-?[\d.]+|upper|lower|left|right|other))?$/i);
      if (!m) return fail("Try “meet circle A B / circle B A”.");
      const [o1, o2] = [resolve(objs, m[1]), resolve(objs, m[2])];
      if (!o1 || !o2) return fail(`I can't find ${!o1 ? m[1] : m[2]}.`);
      if (o1.id === o2.id) return fail("Pick two different things.");
      const [s1, s2] = [s.shapes[o1.id], s.shapes[o2.id]];
      const cands = s1 && s2 ? meet(s1, s2) : [];
      if (!cands.length) return fail(`${describe(o1)} and ${describe(o2)} don't meet.`);
      const existing = Object.entries(s.pts).filter(([id, p]) => p && !(objs.find((o) => o.id === id) as { hidden?: boolean }).hidden);
      const isNew = (c: XY) => !existing.some(([, p]) => dist(p!, c) < 1e-6);
      let pick: XY | undefined;
      const how = (m[4] || "").toLowerCase();
      if (how.startsWith("near")) {
        const [, x, y] = how.split(/\s+/).map(Number);
        pick = cands.reduce((b, c) => (dist(c, [x, y]) < dist(b, [x, y]) ? c : b));
      } else if (how === "upper" || how === "lower" || how === "left" || how === "right") {
        const k = how === "upper" || how === "lower" ? 1 : 0;
        const sign = how === "upper" || how === "left" ? 1 : -1;
        pick = [...cands].sort((a, b) => sign * (a[k] - b[k]))[0];
      } else if (how === "other") {
        const fresh = cands.filter(isNew).sort((a, b) => a[1] - b[1]);
        pick = fresh[fresh.length - 1] ?? cands[0];
      } else {
        const fresh = cands.filter(isNew);
        pick = (fresh.length ? fresh : cands).sort((a, b) => a[1] - b[1])[0];
      }
      if (!isNew(pick)) {
        const at = existing.find(([, p]) => dist(p!, pick!) < 1e-6)![0];
        return fail(`They meet there at ${at}, which is already marked.`);
      }
      const name = m[3] ? U(m[3]) : nextName(objs);
      if (P(name)) return fail(`There is already a point ${name}.`);
      const r = add([{ id: name, kind: "point", name, def: { type: "meet", a: o1.id, b: o2.id, near: pick } }]);
      const other = cands.filter((c) => c !== pick && isNew(c));
      return other.length ? { ...r, msg: `${r.msg} (They also meet at a second point; say “other” to mark that one.)` } : r;
    }
    case "midpoint": {
      // midpoint M of A B
      const i = w.findIndex((x) => x.toLowerCase() === "of");
      const name = i === 2 ? U(w[1]) : nextName(objs);
      const [a, b] = [U(w[i + 1] ?? ""), U(w[i + 2] ?? "")];
      const bad = need(a, b);
      if (bad) return fail(bad);
      if (P(name)) return fail(`There is already a point ${name}.`);
      return add([{ id: name, kind: "point", name, def: { type: "mid", p: a, q: b } }]);
    }
    case "perpendicular": case "parallel": {
      // perpendicular through P to A B
      const names = w.slice(1).filter((x) => isName(x) && !["THROUGH", "TO"].includes(U(x))).map(U);
      const [p, a, b] = names;
      const bad = need(p, a, b);
      if (bad) return fail(bad);
      const id = `${cmd} ${p} ${a} ${b}`;
      if (exists(id)) return fail(`That ${cmd} is already drawn.`);
      const h = `~${id}`;
      const helper: Obj = { id: h, kind: "point", name: "", hidden: true, def: { type: cmd === "parallel" ? "shift" : "rot", p, a, b } };
      const r = add([helper, { id, kind: "line", sub: "line", p, q: h }], cmd === "parallel" ? "I.31" : "I.11");
      return { ...r, msg: `Draw the ${cmd} through ${p} to ${a}${b} (earned: you have constructed it).` };
    }
    case "bisector": {
      // bisector at B of A C
      const names = w.slice(1).filter((x) => isName(x) && !["AT", "OF"].includes(U(x))).map(U);
      const [v, a, c] = names;
      const bad = need(v, a, c);
      if (bad) return fail(bad);
      const id = `bisector ${v} ${a} ${c}`;
      if (exists(id)) return fail("That bisector is already drawn.");
      const h = `~${id}`;
      const r = add([{ id: h, kind: "point", name: "", hidden: true, def: { type: "bis", v, a, c } },
                     { id, kind: "line", sub: "ray", p: v, q: h }], "I.9");
      return { ...r, msg: `Bisect angle ${a}${v}${c} (earned: you constructed it in I.9).` };
    }
    case "measure": case "angle": {
      const names = w.slice(1).map(U);
      const n = cmd === "measure" ? 2 : 3;
      const bad = need(...names.slice(0, n));
      if (bad || names.length < n) return fail(bad ?? (cmd === "measure" ? "Measure between two points: “measure A B”." : "Name an angle by three points, vertex in the middle: “angle A B C”."));
      const id = `${cmd} ${names.slice(0, n).join(" ")}`;
      if (exists(id)) return fail("That is already measured.");
      const ps = names.slice(0, n).map((x) => s.pts[x]!);
      const reading = n === 2 ? `${(dist(ps[0], ps[1]) / UNIT).toFixed(2)} units` : `${angleAt(ps[0], ps[1], ps[2]).toFixed(1)}°`;
      const r = add([{ id, kind: "measure", pts: names.slice(0, n) }]);
      return { ...r, msg: `${r.msg} It reads ${reading}.` };
    }
    case "mark": {
      // mark P at 3 from A toward B
      const name = isName(w[1] ?? "") && U(w[1]) !== "AT" ? U(w[1]) : nextName(objs);
      const at = w.findIndex((x) => x.toLowerCase() === "at");
      const d = +w[at + 1];
      const [a, b] = [U(w[w.findIndex((x) => x.toLowerCase() === "from") + 1] ?? ""), U(w[w.findIndex((x) => x.toLowerCase() === "toward" || x.toLowerCase() === "towards") + 1] ?? "")];
      const bad = need(a, b);
      if (bad || !(d > 0)) return fail(bad ?? "Try “mark P at 3 from A toward B” (3 ruler units).");
      if (P(name)) return fail(`There is already a point ${name}.`);
      return add([{ id: name, kind: "point", name, def: { type: "along", from: a, toward: b, d: d * UNIT } }]);
    }
    case "turn": {
      // turn P at A from B by 40 length 3
      const name = isName(w[1] ?? "") && U(w[1]) !== "AT" ? U(w[1]) : nextName(objs);
      const get = (k: string) => w[w.findIndex((x) => x.toLowerCase() === k) + 1] ?? "";
      const [v, a, deg, len] = [U(get("at")), U(get("from")), +get("by"), +get("length")];
      const bad = need(v, a);
      if (bad || Number.isNaN(deg) || !(len > 0)) return fail(bad ?? "Try “turn P at A from B by 40 length 3”.");
      if (P(name)) return fail(`There is already a point ${name}.`);
      return add([{ id: name, kind: "point", name, def: { type: "turn", vertex: v, from: a, deg, d: len * UNIT } }]);
    }
    case "hide": {
      if (!given) return fail("Nothing to hide.");
      const thing = ["circle", "segment", "line", "ray"].includes((w[1] ?? "").toLowerCase()) ? resolve(objs, w.slice(1).join(" ")) : null;
      const hid = new Set(thing ? [thing.id] : w.slice(1).map(U));
      return { objs: objs.map((o) => (hid.has(o.id) ? { ...o, hidden: true } as Obj : o)), ok: true, msg: "", added: 0 };
    }
    case "call": {
      // call <thing> the circle   (a problem's own name for a given object)
      if (!given) return fail("Nothing to name.");
      const m = line.match(/^call (.+?) (the .+)$/i);
      const o = m && resolve(objs, m[1]);
      if (!o) return fail("Nothing to name.");
      return { objs: objs.map((x) => (x.id === o.id ? { ...x, label: m![2].toLowerCase() } as Obj : x)), ok: true, msg: "", added: 0 };
    }
  }
  return fail(`I don't know “${w[0]}”. Try segment, line, ray, circle, meet, point, measure or angle.`);
}

/** Build a figure from a list of commands (a problem's givens, or a solution). */
export function build(cmds: string[], opts: { given?: boolean; start?: Obj[] } = {}): { objs: Obj[]; errors: string[] } {
  let objs = opts.start ?? [];
  const errors: string[] = [];
  for (const c of cmds) {
    const r = apply(objs, c, { given: opts.given });
    if (r.ok) objs = r.objs;
    else errors.push(`${c}: ${r.msg}`);
  }
  return { objs, errors };
}

// ── what a goal can ask about the figure ───────────────────────────────────
export interface Ctx {
  objs: Obj[];
  s: Solved;
  /** a point by name, hidden ones included */
  P: (name: string) => XY;
  /** every visible point */
  pts: XY[];
  /** some drawn line, ray or segment contains both points */
  drawn: (a: XY, b: XY) => boolean;
  lines: { p: XY; q: XY; sub: "segment" | "ray" | "line" }[];
  circles: { c: XY; r: number }[];
}

export function ctx(objs: Obj[], s: Solved): Ctx {
  const lines = objs.filter((o) => o.kind === "line" && s.shapes[o.id]).map((o) => s.shapes[o.id]!.line!);
  return {
    objs, s, lines,
    circles: objs.filter((o) => o.kind === "circle" && s.shapes[o.id]).map((o) => s.shapes[o.id]!.circle!),
    P: (n) => s.pts[n] ?? [NaN, NaN],
    pts: objs.filter((o) => o.kind === "point" && !o.hidden && s.pts[o.id]).map((o) => s.pts[o.id]!),
    drawn: (a, b) => lines.some((L) => onLine(L, a) && onLine(L, b)),
  };
}
