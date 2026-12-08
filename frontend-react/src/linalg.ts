// Vectors, matrices and complex numbers: the values, the operations with
// their working shown, and a command language that reads typed or spoken
// input ("matrix A row one 2 1 row two 1 3", "A times u", "z equals 3 plus 4 i").

import { nice } from "./graphProps";
import { wordsToNumbers } from "./spokenMath";

export type Matrix = number[][];
export type Vec = number[];
export type Cx = [number, number];

export type Value =
  | { kind: "matrix"; m: Matrix }
  | { kind: "vector"; v: Vec }
  | { kind: "complex"; z: Cx }
  | { kind: "scalar"; s: number }
  | { kind: "cxlist"; zs: Cx[] };

export interface Item { name: string; value: Value }
export interface Result { value: Value; latex: string; steps: string[]; spoken: string; op: string; args: string[] }

const EPS = 1e-9;
const r = (x: number) => (Math.abs(x) < EPS ? 0 : x);
export const num = (x: number) => nice(r(x)).replace(/−/g, "-");
/** A number inside working: negatives in brackets, so "1·(-1) - (-2)·3" reads right. */
const n = (x: number) => (r(x) < 0 ? `(${num(x)})` : num(x));
const tex = (x: number) => num(x).replace(/√(\d+)/g, "\\sqrt{$1}").replace(/π/g, "\\pi").replace(/^(-?)(\d+)\/(\d+)$/, "$1\\tfrac{$2}{$3}");

// ── formatting ─────────────────────────────────────────────────────────────
export function texValue(v: Value): string {
  switch (v.kind) {
    case "matrix": return `\\begin{pmatrix}${v.m.map((row) => row.map(tex).join(" & ")).join(" \\\\ ")}\\end{pmatrix}`;
    case "vector": return `\\begin{pmatrix}${v.v.map(tex).join(" \\\\ ")}\\end{pmatrix}`;
    case "complex": return texCx(v.z);
    case "scalar": return tex(v.s);
    case "cxlist": return v.zs.map(texCx).join(",\\; ");
  }
}
function texCx([a, b]: Cx): string {
  if (Math.abs(b) < EPS) return tex(a);
  const im = Math.abs(Math.abs(b) - 1) < EPS ? "" : tex(Math.abs(b));
  if (Math.abs(a) < EPS) return `${b < 0 ? "-" : ""}${im}i`;
  return `${tex(a)} ${b < 0 ? "-" : "+"} ${im}i`;
}
const say = (x: number) => num(x).replace(/^-/, "minus ").replace("/", " over ");
export function spokenValue(v: Value): string {
  switch (v.kind) {
    case "matrix": return `a ${v.m.length} by ${v.m[0].length} matrix: ${v.m.map((row, i) => `row ${i + 1}: ${row.map(say).join(", ")}`).join("; ")}`;
    case "vector": return `the vector ${v.v.map(say).join(", ")}`;
    case "complex": return spokenCx(v.z);
    case "scalar": return say(v.s);
    case "cxlist": return v.zs.map(spokenCx).join("; ");
  }
}
function spokenCx([a, b]: Cx): string {
  if (Math.abs(b) < EPS) return say(a);
  const mag = Math.abs(a) < EPS ? b : Math.abs(b);
  const im = Math.abs(Math.abs(mag) - 1) < EPS ? (mag < 0 ? "minus i" : "i") : `${say(mag)} i`;
  return `${Math.abs(a) < EPS ? "" : `${say(a)} ${b < 0 ? "minus" : "plus"} `}${im}`;
}

// ── matrices ───────────────────────────────────────────────────────────────
const shape = (m: Matrix) => `${m.length}×${m[0].length}`;
export function matMul(a: Matrix, b: Matrix): Matrix {
  if (a[0].length !== b.length) throw new Error(`Can't multiply ${shape(a)} by ${shape(b)}: the first has ${a[0].length} columns, the second ${b.length} rows.`);
  return a.map((row) => b[0].map((_, j) => row.reduce((s, x, k) => s + x * b[k][j], 0)));
}
export const transpose = (m: Matrix): Matrix => m[0].map((_, j) => m.map((row) => row[j]));
export function det(m: Matrix): number {
  if (m.length !== m[0].length) throw new Error(`Only square matrices have a determinant; this one is ${shape(m)}.`);
  if (m.length === 1) return m[0][0];
  if (m.length === 2) return m[0][0] * m[1][1] - m[0][1] * m[1][0];
  return m[0].reduce((s, x, j) => s + (j % 2 ? -1 : 1) * x * det(minor(m, 0, j)), 0);
}
const minor = (m: Matrix, i: number, j: number): Matrix => m.filter((_, k) => k !== i).map((row) => row.filter((_, l) => l !== j));
export function inverse(m: Matrix): Matrix {
  const d = det(m);
  if (Math.abs(d) < EPS) throw new Error("The determinant is 0, so this matrix squashes the plane flat and has no inverse.");
  const n = m.length;
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    const p = a.slice(c).reduce((best, row, k) => (Math.abs(row[c]) > Math.abs(a[best][c]) ? k + c : best), c);
    [a[c], a[p]] = [a[p], a[c]];
    const pv = a[c][c];
    a[c] = a[c].map((x) => x / pv);
    for (let k = 0; k < n; k++) if (k !== c) { const f = a[k][c]; a[k] = a[k].map((x, j) => x - f * a[c][j]); }
  }
  return a.map((row) => row.slice(n).map(r));
}
export function rank(m: Matrix): number {
  const a = m.map((row) => row.slice());
  let rk = 0;
  for (let c = 0; c < a[0].length && rk < a.length; c++) {
    const p = a.slice(rk).findIndex((row) => Math.abs(row[c]) > EPS);
    if (p < 0) continue;
    [a[rk], a[rk + p]] = [a[rk + p], a[rk]];
    for (let k = rk + 1; k < a.length; k++) { const f = a[k][c] / a[rk][c]; a[k] = a[k].map((x, j) => x - f * a[rk][j]); }
    rk++;
  }
  return rk;
}
export function eigen2(m: Matrix): Cx[] {
  if (m.length !== 2 || m[0].length !== 2) throw new Error("Eigenvalues are worked out here for 2×2 matrices.");
  const tr = m[0][0] + m[1][1], d = det(m), disc = tr * tr - 4 * d;
  return disc >= 0 ? [[(tr + Math.sqrt(disc)) / 2, 0], [(tr - Math.sqrt(disc)) / 2, 0]] : [[tr / 2, Math.sqrt(-disc) / 2], [tr / 2, -Math.sqrt(-disc) / 2]];
}

// ── vectors ────────────────────────────────────────────────────────────────
export const dot = (u: Vec, v: Vec) => { same(u, v); return u.reduce((s, x, i) => s + x * v[i], 0); };
export const norm = (u: Vec) => Math.sqrt(dot(u, u));
function same(u: Vec, v: Vec) { if (u.length !== v.length) throw new Error(`These vectors have different sizes (${u.length} and ${v.length}).`); }
export function cross(u: Vec, v: Vec): Vec {
  const [a, b] = [pad3(u), pad3(v)];
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
const pad3 = (u: Vec) => [u[0] ?? 0, u[1] ?? 0, u[2] ?? 0];
export const angleDeg = (u: Vec, v: Vec) => (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (norm(u) * norm(v))))) * 180) / Math.PI;
export const matVec = (m: Matrix, v: Vec): Vec => matMul(m, v.map((x) => [x])).map((row) => row[0]);

// ── complex numbers ────────────────────────────────────────────────────────
export const cmul = ([a, b]: Cx, [c, d]: Cx): Cx => [a * c - b * d, a * d + b * c];
export const cdiv = ([a, b]: Cx, [c, d]: Cx): Cx => { const n = c * c + d * d; if (n < EPS) throw new Error("Can't divide by 0."); return [(a * c + b * d) / n, (b * c - a * d) / n]; };
export const cabs = ([a, b]: Cx) => Math.hypot(a, b);
export const carg = ([a, b]: Cx) => (Math.atan2(b, a) * 180) / Math.PI;
export const cpow = (z: Cx, n: number): Cx => { const m = cabs(z) ** n, t = Math.atan2(z[1], z[0]) * n; return [r(m * Math.cos(t)), r(m * Math.sin(t))]; };
export const croots = (z: Cx, n: number): Cx[] => Array.from({ length: n }, (_, k) => {
  const m = cabs(z) ** (1 / n), t = (Math.atan2(z[1], z[0]) + 2 * Math.PI * k) / n;
  return [r(m * Math.cos(t)), r(m * Math.sin(t))];
});

// ── operations, with the working shown ─────────────────────────────────────
type Op = { name: string; label: string; arity: 1 | 2; kinds: string[]; run: (a: Value, b?: Value, n?: number) => Omit<Result, "op" | "args"> };
const M = (v: Value) => (v as { m: Matrix }).m, V = (v: Value) => (v as { v: Vec }).v, Z = (v: Value) => (v as { z: Cx }).z;
const out = (value: Value, steps: string[], lead: string): Omit<Result, "op" | "args"> => ({ value, latex: texValue(value), steps, spoken: `${lead} ${spokenValue(value)}.` });

export const OPS: Op[] = [
  { name: "add", label: "+", arity: 2, kinds: ["matrix+matrix", "vector+vector", "complex+complex"], run: (a, b) => {
    if (a.kind === "complex") { const [p, q] = [Z(a), Z(b!)]; return out({ kind: "complex", z: [p[0] + q[0], p[1] + q[1]] }, [`Add real parts and imaginary parts: $(${num(p[0])} + ${num(q[0])}) + (${num(p[1])} + ${num(q[1])})i$`], "The sum is"); }
    if (a.kind === "vector") { const [u, v] = [V(a), V(b!)]; same(u, v); return out({ kind: "vector", v: u.map((x, i) => x + v[i]) }, ["Add component by component: tip to tail, the diagonal of the parallelogram."], "The sum is"); }
    const [p, q] = [M(a), M(b!)]; if (shape(p) !== shape(q)) throw new Error(`Can't add a ${shape(p)} and a ${shape(q)} matrix.`);
    return out({ kind: "matrix", m: p.map((row, i) => row.map((x, j) => x + q[i][j])) }, ["Add entry by entry."], "The sum is");
  } },
  { name: "sub", label: "−", arity: 2, kinds: ["matrix+matrix", "vector+vector", "complex+complex"], run: (a, b) => {
    if (a.kind === "complex") { const [p, q] = [Z(a), Z(b!)]; return out({ kind: "complex", z: [p[0] - q[0], p[1] - q[1]] }, ["Subtract real parts and imaginary parts."], "The difference is"); }
    if (a.kind === "vector") { const [u, v] = [V(a), V(b!)]; same(u, v); return out({ kind: "vector", v: u.map((x, i) => x - v[i]) }, ["Subtract component by component: the arrow from the second tip to the first."], "The difference is"); }
    const [p, q] = [M(a), M(b!)]; if (shape(p) !== shape(q)) throw new Error(`Can't subtract a ${shape(q)} from a ${shape(p)} matrix.`);
    return out({ kind: "matrix", m: p.map((row, i) => row.map((x, j) => x - q[i][j])) }, ["Subtract entry by entry."], "The difference is");
  } },
  { name: "mul", label: "×", arity: 2, kinds: ["matrix+matrix", "matrix+vector", "complex+complex"], run: (a, b) => {
    if (a.kind === "complex") {
      const [p, q] = [Z(a), Z(b!)], z = cmul(p, q);
      return out({ kind: "complex", z }, [
        `$(a+bi)(c+di) = (ac - bd) + (ad + bc)i = (${n(p[0])}\\cdot${n(q[0])} - ${n(p[1])}\\cdot${n(q[1])}) + (${n(p[0])}\\cdot${n(q[1])} + ${n(p[1])}\\cdot${n(q[0])})i$`,
        `As a picture: lengths multiply (${num(cabs(p))} × ${num(cabs(q))} = ${num(cabs(z))}) and angles add (${num(carg(p))}° + ${num(carg(q))}° = ${num(carg(p) + carg(q))}°).`,
      ], "The product is");
    }
    if (b!.kind === "vector") {
      const m = M(a), v = V(b!), w = matVec(m, v);
      return out({ kind: "vector", v: w }, m.map((row, i) => `Row ${i + 1} · v: ${row.map((x, k) => `${n(x)}·${n(v[k])}`).join(" + ")} = ${num(w[i])}`), "The image of the vector is");
    }
    const [p, q] = [M(a), M(b!)], c = matMul(p, q);
    return out({ kind: "matrix", m: c }, c.flatMap((row, i) => row.map((x, j) => `Entry (${i + 1}, ${j + 1}) = row ${i + 1} · column ${j + 1} = ${p[i].map((y, k) => `${n(y)}·${n(q[k][j])}`).join(" + ")} = ${num(x)}`)).slice(0, 9), "The product is");
  } },
  { name: "div", label: "÷", arity: 2, kinds: ["complex+complex"], run: (a, b) => {
    const [p, q] = [Z(a), Z(b!)], z = cdiv(p, q);
    return out({ kind: "complex", z }, [`Multiply top and bottom by the conjugate of the bottom, $${texCx([q[0], -q[1]])}$, so the bottom becomes $|w|^2 = ${num(q[0] ** 2 + q[1] ** 2)}$.`,
      `As a picture: lengths divide and angles subtract (${num(carg(p))}° − ${num(carg(q))}°).`], "The quotient is");
  } },
  { name: "det", label: "det", arity: 1, kinds: ["matrix"], run: (a) => {
    const m = M(a), d = det(m);
    const steps = m.length === 2 ? [`$ad - bc = ${n(m[0][0])}\\cdot${n(m[1][1])} - ${n(m[0][1])}\\cdot${n(m[1][0])} = ${num(d)}$`]
      : [`Expand along row 1: ${m[0].map((x, j) => `${j % 2 ? "−" : "+"}${num(x)}·det(minor ${j + 1})`).join(" ")}`];
    if (m.length === 2) steps.push(Math.abs(d) < EPS ? "Area factor 0: the plane is squashed onto a line." : `The unit square becomes a parallelogram of area |det| = ${num(Math.abs(d))}${d < 0 ? ", flipped over (orientation reversed)" : ""}.`);
    return out({ kind: "scalar", s: d }, steps, "The determinant is");
  } },
  { name: "inv", label: "A⁻¹", arity: 1, kinds: ["matrix"], run: (a) => {
    const m = M(a), inv = inverse(m);
    return out({ kind: "matrix", m: inv }, m.length === 2 ? [`For 2×2: swap $a$ and $d$, negate $b$ and $c$, divide by $\\det = ${num(det(m))}$.`, "It undoes the transformation: A⁻¹A = I."] : ["Gauss–Jordan: row-reduce [A | I] to [I | A⁻¹]."], "The inverse is");
  } },
  { name: "T", label: "Aᵀ", arity: 1, kinds: ["matrix"], run: (a) => out({ kind: "matrix", m: transpose(M(a)) }, ["Rows become columns."], "The transpose is") },
  { name: "rank", label: "rank", arity: 1, kinds: ["matrix"], run: (a) => out({ kind: "scalar", s: rank(M(a)) }, ["Row-reduce and count the non-zero rows: the number of independent directions."], "The rank is") },
  { name: "eig", label: "eigenvalues", arity: 1, kinds: ["matrix"], run: (a) => {
    const m = M(a), ev = eigen2(m), tr = m[0][0] + m[1][1];
    return { value: { kind: "cxlist", zs: ev }, latex: ev.map(texCx).join(",\\; "), spoken: `The eigenvalues are ${ev.map(spokenCx).join(" and ")}.`,
      steps: [`$\\det(A - \\lambda I) = \\lambda^2 - (\\text{trace})\\lambda + \\det = \\lambda^2 - ${num(tr)}\\lambda + ${num(det(m))} = 0$`,
        ev[0][1] ? "Complex eigenvalues: the matrix rotates every direction, so no real direction is kept." : "Each eigenvalue is a stretch factor along a direction the matrix keeps."] };
  } },
  { name: "dot", label: "·", arity: 2, kinds: ["vector+vector"], run: (a, b) => {
    const [u, v] = [V(a), V(b!)], d = dot(u, v);
    return out({ kind: "scalar", s: d }, [`${u.map((x, i) => `${n(x)}·${n(v[i])}`).join(" + ")} = ${num(d)}`, Math.abs(d) < EPS ? "Zero: the vectors are perpendicular." : `It equals |u||v|cos θ, so the angle is ${num(angleDeg(u, v))}°.`], "The dot product is");
  } },
  { name: "cross", label: "×₃", arity: 2, kinds: ["vector+vector"], run: (a, b) => {
    const [u, v] = [V(a), V(b!)], c = cross(u, v);
    return out({ kind: "vector", v: c }, ["Perpendicular to both; its length is the area of the parallelogram they span" + (u.length === 2 ? " (2D vectors are treated as lying in the xy-plane)." : "."), `Length ${num(norm(c))}.`], "The cross product is");
  } },
  { name: "len", label: "length of", arity: 1, kinds: ["vector", "complex"], run: (a) => {
    if (a.kind === "complex") { const z = Z(a); return out({ kind: "scalar", s: cabs(z) }, [`$\\sqrt{${num(z[0])}^2 + ${num(z[1])}^2}$: the distance from 0 (Pythagoras).`], "The modulus is"); }
    const u = V(a); return out({ kind: "scalar", s: norm(u) }, [`$\\sqrt{${u.map((x) => `${num(x)}^2`).join(" + ")}}$ (Pythagoras).`], "The length is");
  } },
  { name: "angle", label: "angle", arity: 2, kinds: ["vector+vector"], run: (a, b) => {
    const [u, v] = [V(a), V(b!)];
    return out({ kind: "scalar", s: angleDeg(u, v) }, [`$\\cos\\theta = \\frac{u\\cdot v}{|u||v|} = \\frac{${num(dot(u, v))}}{${num(norm(u))}\\cdot${num(norm(v))}}$`], "The angle in degrees is");
  } },
  { name: "proj", label: "proj", arity: 2, kinds: ["vector+vector"], run: (a, b) => {
    const [u, v] = [V(a), V(b!)], k = dot(u, v) / dot(v, v);
    return out({ kind: "vector", v: v.map((x) => x * k) }, [`$\\text{proj}_v u = \\frac{u\\cdot v}{v\\cdot v}\\,v = ${tex(k)}\\,v$: the shadow of u on the line of v.`], "The projection is");
  } },
  { name: "conj", label: "z̄", arity: 1, kinds: ["complex"], run: (a) => { const z = Z(a); return out({ kind: "complex", z: [z[0], -z[1]] }, ["Flip the sign of the imaginary part: a reflection in the real axis."], "The conjugate is"); } },
  { name: "arg", label: "arg", arity: 1, kinds: ["complex"], run: (a) => { const z = Z(a); return out({ kind: "scalar", s: carg(z) }, ["The angle from the positive real axis, in degrees."], "The argument is"); } },
  { name: "polar", label: "polar", arity: 1, kinds: ["complex"], run: (a) => {
    const z = Z(a);
    return { value: { kind: "complex", z }, latex: `${tex(cabs(z))}\\,(\\cos ${num(carg(z))}^\\circ + i\\sin ${num(carg(z))}^\\circ) = ${tex(cabs(z))}\\,e^{i\\,${num(carg(z))}^\\circ}`,
      steps: [`Length $|z| = ${num(cabs(z))}$, angle $${num(carg(z))}°$.`], spoken: `In polar form, length ${num(cabs(z))} at angle ${num(carg(z))} degrees.` };
  } },
  { name: "pow", label: "zⁿ", arity: 1, kinds: ["complex"], run: (a, _b, n = 2) => {
    const z = Z(a), p = cpow(z, n);
    return out({ kind: "complex", z: p }, [`De Moivre: length to the power ${n} (${num(cabs(z))}^${n} = ${num(cabs(p))}), angle times ${n} (${num(carg(z))}° × ${n}).`], `z to the power ${n} is`);
  } },
  { name: "roots", label: "ⁿ√z", arity: 1, kinds: ["complex"], run: (a, _b, n = 3) => {
    const z = Z(a), zs = croots(z, n);
    return { value: { kind: "cxlist", zs }, latex: zs.map(texCx).join(",\\; "), spoken: `The ${n} roots are ${zs.map(spokenCx).join("; ")}.`,
      steps: [`All ${n} roots have length ${num(cabs(z) ** (1 / n))} and are spaced ${num(360 / n)}° apart: the corners of a regular ${n}-gon.`] };
  } },
];

export function opsFor(a?: Value, b?: Value): Op[] {
  if (!a) return [];
  const key = b ? `${a.kind}+${b.kind}` : a.kind;
  return OPS.filter((o) => (o.arity === 2) === !!b && o.kinds.includes(key));
}

export function runOp(name: string, items: Item[], args: string[], n?: number): Result {
  const op = OPS.find((o) => o.name === name);
  if (!op) throw new Error(`Unknown operation ${name}.`);
  const vals = args.map((a) => items.find((i) => i.name === a)?.value);
  if (vals.some((v) => !v)) throw new Error(`I don't have ${args.filter((_, i) => !vals[i]).join(", ")} yet.`);
  const key = op.arity === 2 ? `${vals[0]!.kind}+${vals[1]!.kind}` : vals[0]!.kind;
  if (!op.kinds.includes(key)) throw new Error(`${op.label} doesn't apply to ${args.map((a, i) => `${a} (a ${vals[i]!.kind})`).join(" and ")}.`);
  return { ...op.run(vals[0]!, vals[1], n), op: name, args };
}

// ── the command language (typed or spoken) ─────────────────────────────────
export type Command =
  | { set: Item }
  | { run: string; args: string[]; n?: number; into?: string };

const NUMS = (s: string) => (s.match(/-?\d+(?:\.\d+)?(?:\/\d+)?/g) || []).map((t) => (t.includes("/") ? Number(t.split("/")[0]) / Number(t.split("/")[1]) : Number(t)));

/** Spoken words to symbols the parser reads ("minus three" -> "-3", "row two" -> "row 2"). */
export function normalise(text: string): string {
  let s = wordsToNumbers(` ${text.toLowerCase()} `);
  s = s.replace(/\bnegative\s+/g, "-").replace(/\bminus\s+(?=\d)/g, "-").replace(/\bpoint\b/g, ".")
    .replace(/(\d)\s+\.\s+(\d)/g, "$1.$2").replace(/\bequals\b|\bis\b/g, "=").replace(/\bplus\b/g, "+").replace(/\bminus\b/g, "-")
    .replace(/\btimes\b|\bmultiplied by\b/g, "*").replace(/\bdivided by\b|\bover\b/g, "/").replace(/\bdot\b/g, " dot ")
    .replace(/\bto the power( of)?\b/g, "^").replace(/\bsquared\b/g, "^2").replace(/\bcubed\b/g, "^3");
  return s.replace(/\s+/g, " ").trim();
}

const NAME = "([a-z][a-z0-9]?)";
export function parseCommand(raw: string, items: Item[]): Command {
  const s = normalise(raw);
  const nm = (n: string) => items.find((i) => i.name.toLowerCase() === n.toLowerCase())?.name ?? n;
  let m: RegExpMatchArray | null;
  // matrix A row 1 2 1 row 2 1 3   |   A = [[2,1],[1,3]]   |   A = 2 1; 1 3
  if ((m = s.match(new RegExp(`^(?:matrix )?${NAME}\\s*=?\\s*(?:row|\\[)`))) && /row|\[\[/.test(s)) {
    const rows = s.includes("[[") ? s.slice(s.indexOf("[[")).split(/\]\s*,?\s*\[/).map(NUMS)
      : s.split(/\brow\b/).slice(1).map((part) => NUMS(part).slice(1));
    return { set: { name: m[1].toUpperCase(), value: { kind: "matrix", m: square(rows) } } };
  }
  if ((m = s.match(new RegExp(`^matrix ${NAME}\\s*=?\\s*(.+)$`))) || ((m = s.match(new RegExp(`^${NAME}\\s*=\\s*([-\\d.\\s]+;[-\\d.\\s;]+)$`))))) {
    return { set: { name: m[1].toUpperCase(), value: { kind: "matrix", m: square(m[2].split(";").map(NUMS)) } } };
  }
  // vector u 3 4   |   u = (3, 4)
  if ((m = s.match(new RegExp(`^vector ${NAME}\\s*=?\\s*(.+)$`))) || (m = s.match(new RegExp(`^${NAME}\\s*=\\s*\\(([^)]*)\\)$`)))) {
    const v = NUMS(m[2]);
    if (v.length < 2 || v.length > 4) throw new Error("A vector needs 2 to 4 numbers.");
    return { set: { name: m[1].toLowerCase(), value: { kind: "vector", v } } };
  }
  // z = 3 + 4i   |   complex z 3 4
  if ((m = s.match(new RegExp(`^complex ${NAME}\\s*=?\\s*(-?[\\d.]+)\\s+(-?[\\d.]+)$`)))) {
    return { set: { name: m[1].toLowerCase(), value: { kind: "complex", z: [Number(m[2]), Number(m[3])] } } };
  }
  if ((m = s.match(new RegExp(`^${NAME}\\s*=\\s*([-+\\d.\\s]*i?[-+\\d.\\s]*i?)$`))) && /i/.test(m[2])) {
    return { set: { name: m[1].toLowerCase(), value: { kind: "complex", z: parseCx(m[2]) } } };
  }
  // operations, optionally stored: "C = A times B"
  let into: string | undefined;
  let expr = s;
  if ((m = s.match(new RegExp(`^${NAME}\\s*=\\s*(.+)$`)))) {
    into = m[1];
    expr = m[2].trim();
  }
  const one = (re: string, op: string, n?: number): Command | null => {
    const mm = expr.match(new RegExp(re));
    return mm ? { run: op, args: [nm(mm[1])], n: n ?? (mm[2] ? Number(mm[2]) : undefined), into } : null;
  };
  const r1 = one(`^(?:determinant|det)(?: of)? ${NAME}$`, "det") || one(`^(?:inverse|invert)(?: of)? ${NAME}$`, "inv") || one(`^${NAME}\\s*\\^\\s*-1$`, "inv")
    || one(`^(?:transpose)(?: of)? ${NAME}$`, "T") || one(`^rank(?: of)? ${NAME}$`, "rank") || one(`^eigen ?values?(?: of)? ${NAME}$`, "eig")
    || one(`^(?:length|norm|magnitude|modulus|size)(?: of)? ${NAME}$`, "len") || one(`^\\|${NAME}\\|$`, "len")
    || one(`^(?:conjugate)(?: of)? ${NAME}$`, "conj") || one(`^(?:argument|arg|angle)(?: of)? ${NAME}$`, "arg") || one(`^polar(?: form)?(?: of)? ${NAME}$`, "polar")
    || one(`^${NAME}\\s*\\^\\s*(\\d+)$`, "pow");
  if (r1) return r1;
  if ((m = expr.match(new RegExp(`^(?:(\\d+)|square|cube)(?:th|st|nd|rd)? roots? of ${NAME}$`)))) return { run: "roots", args: [nm(m[2])], n: m[1] ? Number(m[1]) : expr.startsWith("square") ? 2 : 3, into };
  if ((m = expr.match(new RegExp(`^angle (?:between )?${NAME}(?: and)? ${NAME}$`)))) return { run: "angle", args: [nm(m[1]), nm(m[2])], into };
  if ((m = expr.match(new RegExp(`^(?:project|projection of) ${NAME} (?:onto|on) ${NAME}$`)))) return { run: "proj", args: [nm(m[1]), nm(m[2])], into };
  if ((m = expr.match(new RegExp(`^${NAME}\\s*(dot|cross|\\*|\\+|-|/)?\\s*${NAME}$`)))) {
    const op = { dot: "dot", cross: "cross", "*": "mul", "+": "add", "-": "sub", "/": "div" }[m[2] ?? "*"]!;
    return { run: op, args: [nm(m[1]), nm(m[3])], into };
  }
  throw new Error(`I didn't understand “${raw}”. Try “matrix A row 1 2 1 row 2 1 3”, “vector u 3 4”, “z = 3 + 4i”, “A times u”, “det A”, “u dot v”.`);
}

function square(rows: number[][]): Matrix {
  const rs = rows.filter((r) => r.length);
  const w = Math.max(...rs.map((r) => r.length));
  if (!rs.length || w > 4 || rs.length > 4) throw new Error("Matrices here are 1×1 up to 4×4.");
  return rs.map((r) => Array.from({ length: w }, (_, j) => r[j] ?? 0));
}
function parseCx(s: string): Cx {
  const t = s.replace(/\s+/g, "");
  const m = t.match(/^([+-]?[\d.]+)?(?:([+-])([\d.]*)i)?$/) || t.match(/^([+-]?[\d.]*)i$/);
  if (!m) throw new Error(`I couldn't read the complex number “${s}”. Try 3 + 4i.`);
  if (t.endsWith("i") && !/[+-]/.test(t.slice(1))) { const b = t.slice(0, -1); return [0, b === "" || b === "+" ? 1 : b === "-" ? -1 : Number(b)]; }
  const a = m[1] ? Number(m[1]) : 0;
  const b = m[2] ? (m[3] ? Number(m[3]) : 1) * (m[2] === "-" ? -1 : 1) : 0;
  return [a, b];
}

/** What the picture shows, in words (for screen readers and read-aloud). */
export function describeScene(items: Item[], focus?: Item, result?: Result): string {
  const parts: string[] = [];
  if (focus?.value.kind === "matrix" && focus.value.m.length === 2 && focus.value.m[0].length === 2) {
    const m = focus.value.m, d = det(m);
    parts.push(`${focus.name} sends the unit square to a parallelogram with corners (0, 0), (${num(m[0][0])}, ${num(m[1][0])}), (${num(m[0][0] + m[0][1])}, ${num(m[1][0] + m[1][1])}) and (${num(m[0][1])}, ${num(m[1][1])}): the first basis vector lands on column 1 and the second on column 2.`);
    parts.push(Math.abs(d) < EPS ? "Its area is 0: the plane collapses onto a line." : `Its area is ${num(Math.abs(d))}, the absolute value of the determinant${d < 0 ? ", and it is flipped over" : ""}.`);
  }
  for (const it of items) {
    if (it.value.kind === "vector" && it.value.v.length === 2) parts.push(`Vector ${it.name} points to (${num(it.value.v[0])}, ${num(it.value.v[1])}), length ${num(norm(it.value.v))}.`);
    if (it.value.kind === "complex") parts.push(`${it.name} = ${spokenCx(it.value.z)} sits at (${num(it.value.z[0])}, ${num(it.value.z[1])}): distance ${num(cabs(it.value.z))} from 0 at ${num(carg(it.value.z))}°.`);
  }
  if (result) parts.push(`Result: ${result.spoken}`);
  return parts.join(" ");
}
