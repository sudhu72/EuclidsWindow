// Geometry by commands instead of drawing: a learner who can't hold a pen
// types or says what to construct, and the figure is drawn and described.
//
//   point A at 0 0        A = (0, 0)          segment A B      line A B   ray A B
//   triangle A B C        polygon A B C D     circle A 3       circle A through B
//   angle A B C           midpoint M of A B   label A B 5 cm
//
// Everything is derived from the points, so the description a screen reader
// hears (lengths, angles, right angles) always matches the drawing.

import { wordsToNumbers } from "./spokenMath";

export type Shape =
  | { kind: "segment" | "line" | "ray"; a: string; b: string }
  | { kind: "polygon"; pts: string[] }
  | { kind: "circle"; c: string; r?: number; through?: string }
  | { kind: "angle"; a: string; b: string; c: string }
  | { kind: "label"; a: string; b: string; text: string };

export interface Figure {
  points: Record<string, [number, number]>;
  shapes: Shape[];
}

export interface CommandResult {
  ok: boolean;
  message: string;
}

const NUM = "(-?\\d+(?:\\.\\d+)?)";

/**
 * The figure as Compass Room commands, scaled to fit the room's canvas
 * (100 × 70, y downward). Circles of a stated radius, angle marks and
 * labels have no straightedge-and-compass equivalent and are left out.
 */
export function toRoomCommands(fig: Figure): { commands: string[]; skipped: number } {
  const names = Object.keys(fig.points).filter((n) => /^[A-Z][0-9']*$/.test(n));
  if (!names.length) return { commands: [], skipped: fig.shapes.length };
  const xs = names.map((n) => fig.points[n][0]), ys = names.map((n) => fig.points[n][1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = Math.min(70 / Math.max(x1 - x0, 1e-9), 45 / Math.max(y1 - y0, 1e-9), 12);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const at = (n: string) => [50 + (fig.points[n][0] - cx) * k, 35 - (fig.points[n][1] - cy) * k].map((v) => Math.round(v * 100) / 100);
  const out = names.map((n) => `point ${n} at ${at(n).join(" ")}`);
  const seen = new Set<string>();
  const add = (c: string, key: string) => { if (!seen.has(key)) { seen.add(key); out.push(c); } };
  let skipped = 0;
  for (const s of fig.shapes) {
    if (s.kind === "segment") add(`segment ${s.a} ${s.b}`, `segment ${[s.a, s.b].sort().join(" ")}`);
    else if (s.kind === "line") add(`line ${s.a} ${s.b}`, `line ${[s.a, s.b].sort().join(" ")}`);
    else if (s.kind === "ray") add(`ray ${s.a} ${s.b}`, `ray ${s.a} ${s.b}`);
    else if (s.kind === "polygon") s.pts.forEach((p, i) => { const q = s.pts[(i + 1) % s.pts.length]; add(`segment ${p} ${q}`, `segment ${[p, q].sort().join(" ")}`); });
    else if (s.kind === "circle" && s.through) add(`circle ${s.c} ${s.through}`, `circle ${s.c} ${s.through}`);
    else if (s.kind === "angle") add(`angle ${s.a} ${s.b} ${s.c}`, `angle ${s.a} ${s.b} ${s.c}`);
    else skipped++;
  }
  return { commands: out, skipped };
}

/** Apply one command to the figure (mutates); returns what happened, in words. */
export function applyCommand(fig: Figure, raw: string): CommandResult {
  // Punctuation first (a recogniser's "four." must still read as a number),
  // then spoken numbers to digits.
  const text = wordsToNumbers(raw.replace(/[(),;!?]/g, " ").replace(/\.(?!\d)/g, " "))
    .replace(/\b(at|with|centre|center|centered|centred|radius|of|and|the|to|from|is|called|named|point is)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const up = (s: string) => s.toUpperCase();
  const need = (...names: string[]) => names.filter((n) => !(n in fig.points));
  const missing = (names: string[]) => ({ ok: false, message: `Make point${names.length > 1 ? "s" : ""} ${names.join(", ")} first, e.g. "point ${names[0]} at 0 0".` });
  let m: RegExpMatchArray | null;

  if ((m = text.match(new RegExp(`^(?:point|plot|move|put) ([a-z])\\s+${NUM}\\s+${NUM}$`, "i"))) ||
      (m = text.match(new RegExp(`^([a-z])\\s*=\\s*${NUM}\\s+${NUM}$`, "i")))) {
    const n = up(m[1]);
    fig.points[n] = [parseFloat(m[2]), parseFloat(m[3])];
    return { ok: true, message: `Point ${n} at (${m[2]}, ${m[3]}).` };
  }
  if ((m = text.match(/^midpoint ([a-z]) ([a-z]) ?([a-z])$/i))) {
    const [mm, a, b] = [up(m[1]), up(m[2]), up(m[3])];
    const miss = need(a, b);
    if (miss.length) return missing(miss);
    const [p, q] = [fig.points[a], fig.points[b]];
    fig.points[mm] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    return { ok: true, message: `Midpoint ${mm} of ${a}${b} at (${fmt(fig.points[mm][0])}, ${fmt(fig.points[mm][1])}).` };
  }
  if ((m = text.match(/^(segment|line|ray) ([a-z]) ?([a-z])$/i))) {
    const [kind, a, b] = [m[1].toLowerCase() as "segment" | "line" | "ray", up(m[2]), up(m[3])];
    const miss = need(a, b);
    if (miss.length) return missing(miss);
    fig.shapes.push({ kind, a, b });
    return { ok: true, message: `${cap(kind)} ${a}${b}${kind === "segment" ? `, length ${fmt(dist(fig, a, b))}` : ""}.` };
  }
  if ((m = text.match(/^(triangle|polygon|quadrilateral|square|rectangle|pentagon) ((?:[a-z] ?){3,8})$/i))) {
    const pts = m[2].replace(/\s/g, "").toUpperCase().split("");
    const miss = need(...pts);
    if (miss.length) return missing(miss);
    fig.shapes.push({ kind: "polygon", pts });
    return { ok: true, message: describePolygon(fig, pts) };
  }
  if ((m = text.match(new RegExp(`^circle ([a-z])\\s+${NUM}$`, "i")))) {
    const c = up(m[1]);
    if (!(c in fig.points)) return missing([c]);
    fig.shapes.push({ kind: "circle", c, r: parseFloat(m[2]) });
    return { ok: true, message: `Circle centred at ${c} with radius ${m[2]}.` };
  }
  if ((m = text.match(/^circle ([a-z]) through ([a-z])$/i))) {
    const [c, t] = [up(m[1]), up(m[2])];
    const miss = need(c, t);
    if (miss.length) return missing(miss);
    fig.shapes.push({ kind: "circle", c, through: t });
    return { ok: true, message: `Circle centred at ${c} through ${t}, radius ${fmt(dist(fig, c, t))}.` };
  }
  if ((m = text.match(/^(?:right )?angle ([a-z]) ?([a-z]) ?([a-z])$/i))) {
    const [a, b, c] = [up(m[1]), up(m[2]), up(m[3])];
    const miss = need(a, b, c);
    if (miss.length) return missing(miss);
    fig.shapes.push({ kind: "angle", a, b, c });
    return { ok: true, message: `Angle ${a}${b}${c} is ${fmt(angleAt(fig, a, b, c))}°.` };
  }
  if ((m = text.match(/^label ([a-z]) ?([a-z]) (.+)$/i))) {
    const [a, b] = [up(m[1]), up(m[2])];
    const miss = need(a, b);
    if (miss.length) return missing(miss);
    fig.shapes.push({ kind: "label", a, b, text: m[3].trim() });
    return { ok: true, message: `Labelled ${a}${b} "${m[3].trim()}".` };
  }
  if ((m = text.match(/^(?:delete|remove) (?:point )?([a-z])$/i))) {
    const n = up(m[1]);
    delete fig.points[n];
    fig.shapes = fig.shapes.filter((s) => !shapePoints(s).includes(n));
    return { ok: true, message: `Removed ${n} and everything that used it.` };
  }
  return {
    ok: false,
    message: `Didn't understand "${raw}". Try "point A at 0 0", "segment A B", "triangle A B C", "circle A 3" or "angle A B C".`,
  };
}

export function shapePoints(s: Shape): string[] {
  switch (s.kind) {
    case "polygon": return s.pts;
    case "circle": return s.through ? [s.c, s.through] : [s.c];
    case "angle": return [s.a, s.b, s.c];
    default: return [s.a, s.b];
  }
}

export function radius(fig: Figure, s: Extract<Shape, { kind: "circle" }>): number {
  return s.r ?? (s.through ? dist(fig, s.c, s.through) : 1);
}

export function dist(fig: Figure, a: string, b: string): number {
  const [p, q] = [fig.points[a], fig.points[b]];
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
}

/** Interior angle at b, in degrees. */
export function angleAt(fig: Figure, a: string, b: string, c: string): number {
  const [p, q, r] = [fig.points[a], fig.points[b], fig.points[c]];
  const v1 = [p[0] - q[0], p[1] - q[1]], v2 = [r[0] - q[0], r[1] - q[1]];
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2));
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

function describePolygon(fig: Figure, pts: string[]): string {
  const n = pts.length;
  const sides = pts.map((p, i) => [p, pts[(i + 1) % n]]);
  const lengths = sides.map(([a, b]) => dist(fig, a, b));
  const angles = pts.map((p, i) => angleAt(fig, pts[(i - 1 + n) % n], p, pts[(i + 1) % n]));
  const name = n === 3 ? "Triangle" : n === 4 ? "Quadrilateral" : "Polygon";
  const bits = [`${name} ${pts.join("")}`];
  bits.push("sides " + sides.map(([a, b], i) => `${a}${b} = ${fmt(lengths[i])}`).join(", "));
  bits.push("angles " + pts.map((p, i) => `${p} = ${fmt(angles[i])}°`).join(", "));
  if (n === 3) {
    const right = angles.findIndex((a) => Math.abs(a - 90) < 0.05);
    const eq = (x: number, y: number) => Math.abs(x - y) < 1e-6;
    if (right !== -1) bits.push(`right-angled at ${pts[right]}`);
    if (eq(lengths[0], lengths[1]) && eq(lengths[1], lengths[2])) bits.push("equilateral");
    else if (eq(lengths[0], lengths[1]) || eq(lengths[1], lengths[2]) || eq(lengths[0], lengths[2])) bits.push("isosceles");
  }
  return bits.join("; ") + ".";
}

/** The whole figure in words, for screen readers and read-aloud. */
export function describeFigure(fig: Figure): string {
  const names = Object.keys(fig.points);
  if (!names.length) return "The figure is empty.";
  const lines = [`Points: ${names.map((n) => `${n} (${fmt(fig.points[n][0])}, ${fmt(fig.points[n][1])})`).join(", ")}.`];
  for (const s of fig.shapes) {
    if (shapePoints(s).some((p) => !(p in fig.points))) continue;
    if (s.kind === "polygon") lines.push(describePolygon(fig, s.pts));
    else if (s.kind === "circle") lines.push(`Circle centred at ${s.c}, radius ${fmt(radius(fig, s))}.`);
    else if (s.kind === "angle") lines.push(`Angle ${s.a}${s.b}${s.c} = ${fmt(angleAt(fig, s.a, s.b, s.c))}°.`);
    else if (s.kind === "label") lines.push(`${s.a}${s.b} is labelled "${s.text}".`);
    else lines.push(`${cap(s.kind)} ${s.a}${s.b}${s.kind === "segment" ? `, length ${fmt(dist(fig, s.a, s.b))}` : ""}.`);
  }
  return lines.join(" ");
}

export function fmt(v: number): string {
  return String(Math.round(v * 100) / 100);
}

function cap(s: string): string {
  return s[0].toUpperCase() + s.slice(1);
}

const PLACES = new RegExp(`^(?:point|plot|move|put)\\s+([a-z])\\b|^([a-z])\\s*=`, "i");

/**
 * Points placed directly by a step ("point A at 0 0", "A = (1, 2)", "move A
 * to 3 4"): name -> index of the step that last placed it. Only these can be
 * dragged; derived points (a midpoint) follow the points they're built from.
 */
export function placedPoints(commands: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  commands.forEach((c, i) => {
    const m = c.trim().match(PLACES);
    if (m) out[(m[1] || m[2]).toUpperCase()] = i;
    const mid = c.trim().match(/^midpoint\s+([a-z])\b/i);
    if (mid) delete out[mid[1].toUpperCase()]; // redefined as derived
  });
  return out;
}

/**
 * The figure from its construction steps. Steps that place points go first,
 * then everything built on points (midpoints, shapes) in order, so a derived
 * point always follows the current position of the points it's made from,
 * even when one of them was moved or dragged after it was made.
 */
export function buildFigure(commands: string[]): Figure {
  const fig: Figure = { points: {}, shapes: [] };
  const placing = (c: string) => PLACES.test(c.trim());
  for (const c of commands) if (placing(c)) applyCommand(fig, c);
  for (const c of commands) if (!placing(c)) applyCommand(fig, c);
  return fig;
}
