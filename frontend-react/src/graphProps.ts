// Properties of a graphed function, the way AP Precalculus / Calculus asks
// about them: type, domain and range, zeros, intercepts, holes, asymptotes
// (vertical, horizontal, slant), end behavior, symmetry, period, where it is
// positive / negative, increasing / decreasing, concave up / down, relative
// extrema and inflection points.
//
// Everything is found numerically from the function itself (no algebra
// system), so interval facts are stated for the x-range that was examined,
// and limits are checked far beyond it.

export type F = (x: number) => number;

export interface Property {
  /** Short heading: "Zeros", "Vertical asymptote". */
  name: string;
  /** The finding, in words and exact-looking numbers. */
  value: string;
}

const fin = Number.isFinite;

/** Readable numbers: integers, simple fractions, multiples of π. */
export function nice(v: number): string {
  if (!fin(v)) return v > 0 ? "∞" : v < 0 ? "−∞" : "undefined";
  if (Math.abs(v) < 1e-9) return "0";
  const sign = v < 0 ? "−" : "";
  const a = Math.abs(v);
  if (Math.abs(a - Math.round(a)) < 1e-6) return sign + String(Math.round(a));
  for (const d of [2, 3, 4, 6]) {
    const k = (a / Math.PI) * d;
    if (Math.abs(k - Math.round(k)) < 1e-6 && Math.round(k) > 0) {
      const n = Math.round(k);
      const g = gcd(n, d);
      const [nn, dd] = [n / g, d / g];
      return `${sign}${nn === 1 ? "" : nn}π${dd === 1 ? "" : `/${dd}`}`;
    }
  }
  const sq = a * a;
  if (Math.abs(sq - Math.round(sq)) < 1e-6 && Math.round(sq) <= 200 && !Number.isInteger(Math.sqrt(Math.round(sq)))) return `${sign}√${Math.round(sq)}`;
  for (const d of [2, 3, 4, 5, 6, 8]) {
    const n = a * d;
    if (Math.abs(n - Math.round(n)) < 1e-6) {
      const g = gcd(Math.round(n), d);
      return `${sign}${Math.round(n) / g}/${d / g}`;
    }
  }
  return sign + String(Math.round(a * 100) / 100);
}
function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; }

/** Snap a numerically found x to a nearby "nice" value if it is one. */
function snap(x: number): number {
  for (const cand of [Math.round(x), Math.round(x * 2) / 2, Math.round(x * 3) / 3, Math.round(x * 4) / 4,
    Math.round(x / Math.PI * 4) * Math.PI / 4, Math.round(x / Math.PI * 6) * Math.PI / 6]) {
    if (Math.abs(cand - x) < 2e-4) return cand;
  }
  return x;
}

const interval = (a: number, b: number) => `(${nice(a)}, ${nice(b)})`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

type Limit = { kind: "value"; v: number } | { kind: "inf"; sign: 1 | -1 } | { kind: "osc" } | { kind: "undef" };

/** How f behaves as x → ±∞: settles to a value, grows without bound (even
 *  slowly, like ln x), keeps oscillating, or isn't defined out there. */
function limitAtInfinity(f: F, sign: 1 | -1): Limit {
  const ys = [1e3, 1e4, 1e5, 1e6].map((v) => f(v * sign));
  if (ys.every((y) => Number.isNaN(y))) return { kind: "undef" };
  const last = ys[3];
  if (last === Infinity || last === -Infinity) return { kind: "inf", sign: last > 0 ? 1 : -1 };
  if (!ys.every(fin)) return { kind: "osc" };
  const d = [ys[1] - ys[0], ys[2] - ys[1], ys[3] - ys[2]];
  // settling: the steps shrink towards nothing
  if (Math.abs(d[2]) < 1e-3 * Math.max(1, Math.abs(last)) && Math.abs(d[2]) <= Math.abs(d[1])) return { kind: "value", v: snap(Math.round(last * 1e4) / 1e4) };
  // growing: every step goes the same way and they don't shrink away
  if (d.every((v) => Math.sign(v) === Math.sign(d[2]) && v !== 0) && Math.abs(d[2]) >= 0.5 * Math.abs(d[1])) return { kind: "inf", sign: d[2] > 0 ? 1 : -1 };
  return { kind: "osc" };
}

/** A slant asymptote y = mx + b: f gets ever closer to the line without being it. */
function slant(f: F, sign: 1 | -1): [number, number] | null {
  const [X1, X2] = [1e5 * sign, 1e6 * sign];
  const [m1, m2] = [f(X1) / X1, f(X2) / X2];
  if (!fin(m1) || !fin(m2) || Math.abs(m2) < 1e-6 || Math.abs(m1 - m2) > 1e-3 * Math.max(1, Math.abs(m2))) return null;
  const m = snap(m2);
  const [b1, b2] = [f(X1) - m * X1, f(X2) - m * X2];
  if (!fin(b2) || Math.abs(b1 - b2) > 1e-2 * Math.max(1, Math.abs(b2))) return null;
  const b = snap(b2);
  // the gap must close as x grows; a function that *is* the line (or a V of lines) has none
  const gap = (x: number) => Math.abs(f(x) - (m * x + b));
  if (gap(20 * sign) < 1e-9 || gap(200 * sign) >= gap(20 * sign)) return null;
  return [m, b];
}

const lineText = (m: number, b: number) =>
  `y = ${m === 1 ? "" : m === -1 ? "−" : nice(m)}x${Math.abs(b) < 1e-9 ? "" : ` ${b < 0 ? "−" : "+"} ${nice(Math.abs(b))}`}`;

/** Roots of g in [lo, hi] (sign changes, refined), skipping jumps across asymptotes. */
function roots(g: F, lo: number, hi: number, n = 2000): number[] {
  const out: number[] = [];
  let px = lo, pv = g(lo);
  for (let i = 1; i <= n; i++) {
    const x = lo + ((hi - lo) * i) / n;
    const v = g(x);
    if (fin(pv) && fin(v)) {
      if (v === 0 && !out.some((r) => Math.abs(r - x) < (hi - lo) / n)) out.push(snap(x));
      else if (pv !== 0 && Math.sign(v) !== Math.sign(pv)) {
        let [a, b] = [px, x];
        for (let k = 0; k < 50; k++) {
          const m = (a + b) / 2;
          if (Math.sign(g(m)) === Math.sign(g(a))) a = m; else b = m;
        }
        const r = (a + b) / 2;
        // a real root has a small value there; a jump across a pole doesn't
        if (Math.abs(g(r)) < 1e-3 * Math.max(1, Math.abs(pv), Math.abs(v)) && !out.some((q) => Math.abs(q - r) < 1e-6)) out.push(snap(r));
      }
    }
    px = x;
    pv = v;
  }
  return out;
}

/** Where f blows up (vertical asymptotes) in [lo, hi]. */
function poles(f: F, lo: number, hi: number, n = 4000): number[] {
  const out: number[] = [];
  const h = (hi - lo) / n;
  for (let i = 1; i < n; i++) {
    const x = lo + i * h;
    const [a, b] = [f(x - h), f(x + h)];
    // both sides defined (a domain edge, like ln x at 0, is handled apart)
    if (!fin(a) || !fin(b)) continue;
    if (!(Math.abs(a) > 1e3 || Math.abs(b) > 1e3 || Math.abs(a - b) > 50)) continue;
    let [l, r] = [x - h, x + h];
    for (let k = 0; k < 60; k++) {
      const m = (l + r) / 2;
      const [vl, vm, vr] = [Math.abs(f(l)), Math.abs(f(m)), Math.abs(f(r))];
      if (!fin(vm)) { l = m - 1e-12; r = m + 1e-12; break; }
      if (vl > vr) r = m; else l = m;
      void vm;
    }
    const c = snap((l + r) / 2);
    const near = [f(c - 1e-7), f(c + 1e-7)];
    if (near.every((v) => !Number.isNaN(v) && (!fin(v) || Math.abs(v) > 1e5)) && !out.some((q) => Math.abs(q - c) < 1e-4)) out.push(c);
  }
  return out;
}

/** Points where f is undefined but has a finite limit from both sides. */
function holes(f: F, lo: number, hi: number): [number, number][] {
  const out: [number, number][] = [];
  const step = 0.25;
  for (let x = Math.ceil(lo / step) * step; x <= hi; x += step) {
    const c = Math.round(x * 4) / 4;
    if (fin(f(c))) continue;
    const [l, r] = [f(c - 1e-7), f(c + 1e-7)];
    if (fin(l) && fin(r) && Math.abs(l - r) < 1e-4 * Math.max(1, Math.abs(l))) out.push([c, snap(Math.round(((l + r) / 2) * 1e6) / 1e6)]);
  }
  return out;
}

/** Is f a polynomial? Degree from finite differences on a grid, else null. */
function polyDegree(f: F): { degree: number; lead: number } | null {
  const xs = Array.from({ length: 10 }, (_, i) => i - 3 + 0.137); // off the integers, where holes usually sit
  let ys = xs.map(f);
  if (!ys.every(fin)) return null;
  for (let d = 0; d <= 7; d++) {
    const spread = Math.max(...ys) - Math.min(...ys);
    if (spread < 1e-6 * Math.max(1, ...ys.map(Math.abs))) {
      // ys now holds the d-th differences: constant means degree d, and the
      // leading coefficient is that constant divided by d!
      let fact = 1;
      for (let i = 2; i <= d; i++) fact *= i;
      return { degree: d, lead: ys[0] / fact };
    }
    ys = ys.slice(1).map((v, i) => v - ys[i]);
  }
  return null;
}

function period(f: F): number | null {
  const probe = [0.37, 1.1, 2.3, -1.7, 3.9, -2.6];
  if (probe.every((x) => Math.abs(f(x) - f(0.37)) < 1e-9)) return null; // constant
  for (const p of [Math.PI / 2, Math.PI, 2 * Math.PI, 1, 2, 3, 4, 4 * Math.PI, 6, 8, 10, 12]) {
    if (probe.every((x) => { const [a, b] = [f(x), f(x + p)]; return !fin(a) || !fin(b) ? !fin(a) && !fin(b) : Math.abs(a - b) < 1e-7 * Math.max(1, Math.abs(a)); })) return p;
  }
  return null;
}

interface Span { a: number; ac: boolean; b: number; bc: boolean }

/**
 * The range, piece by piece between vertical asymptotes: each piece runs
 * between its end behaviours (limits, not reached) and its turning values
 * (reached). Null when an end oscillates or isn't defined.
 */
function pieceRange(f: F, lo: number, hi: number, vas: number[], limL: Limit, limR: Limit): string | null {
  if ([limL, limR].some((l) => l.kind === "osc" || l.kind === "undef")) return null;
  const val = (l: Limit) => (l.kind === "value" ? l.v : l.kind === "inf" ? l.sign * Infinity : NaN);
  const cuts = [...new Set(vas)].sort((a, b) => a - b);
  const bounds = [-Infinity, ...cuts, Infinity];
  const spans: Span[] = [];
  const h = (hi - lo) / 4000;
  const d1 = (x: number) => (f(x + h) - f(x - h)) / (2 * h);
  for (let i = 0; i < bounds.length - 1; i++) {
    const [L, R] = [bounds[i], bounds[i + 1]];
    const left = L === -Infinity ? val(limL) : Math.sign(f(L + 1e-7)) * Infinity;
    const right = R === Infinity ? val(limR) : Math.sign(f(R - 1e-7)) * Infinity;
    const turns = roots(d1, Math.max(lo, L + 1e-3), Math.min(hi, R - 1e-3), 1500).map(f).filter(fin);
    const cands: [number, boolean][] = [[left, false], [right, false], ...turns.map((v): [number, boolean] => [v, true])];
    const min = cands.reduce((m, c) => (c[0] < m[0] || (c[0] === m[0] && c[1]) ? c : m));
    const max = cands.reduce((m, c) => (c[0] > m[0] || (c[0] === m[0] && c[1]) ? c : m));
    spans.push({ a: min[0], ac: min[1], b: max[0], bc: max[1] });
  }
  spans.sort((p, q) => p.a - q.a);
  const merged: Span[] = [];
  for (const sp of spans) {
    const last = merged[merged.length - 1];
    if (last && (sp.a < last.b || (sp.a === last.b && (sp.ac || last.bc)))) {
      if (sp.b > last.b || (sp.b === last.b && sp.bc)) { last.b = sp.b; last.bc = sp.bc; }
    } else merged.push({ ...sp });
  }
  if (merged.length === 2 && merged[0].a === -Infinity && merged[1].b === Infinity && merged[0].b === merged[1].a && !merged[0].bc && !merged[1].ac) return `y ≠ ${nice(merged[0].b)}`;
  const text = merged.map((m) => {
    if (m.a === -Infinity && m.b === Infinity) return "All real numbers";
    if (m.a === -Infinity) return `y ${m.bc ? "≤" : "<"} ${nice(snap(m.b))}`;
    if (m.b === Infinity) return `y ${m.ac ? "≥" : ">"} ${nice(snap(m.a))}`;
    return `${nice(snap(m.a))} ${m.ac ? "≤" : "<"} y ${m.bc ? "≤" : "<"} ${nice(snap(m.b))}`;
  });
  return text.join(" or ");
}

/** Everything worth noticing about f, examining intervals over [lo, hi]. */
export function analyze(f: F, lo: number, hi: number): Property[] {
  const props: Property[] = [];
  const add = (name: string, value: string) => props.push({ name, value });
  const where = `for x from ${nice(lo)} to ${nice(hi)}`;
  const n = 4000;
  const xsAt = (i: number) => lo + ((hi - lo) * i) / n;

  const poly = polyDegree(f);
  const per = period(f);
  const hs = holes(f, lo, hi);
  const vas = poles(f, lo, hi);
  const limR = limitAtInfinity(f, 1), limL = limitAtInfinity(f, -1);

  // Domain: everywhere, everywhere but some points, or from an edge onwards (√x, ln x)
  let edge: { x: number; closed: boolean; side: "left" | "right" } | null = null;
  const definedAt = Array.from({ length: n + 1 }, (_, i) => fin(f(xsAt(i))));
  const firstDef = definedAt.indexOf(true), lastDef = definedAt.lastIndexOf(true);
  const refine = (i: number, step: -1 | 1) => {
    let [a, b] = [xsAt(i + step), xsAt(i)]; // a undefined, b defined
    for (let k = 0; k < 60; k++) { const m = (a + b) / 2; if (fin(f(m))) b = m; else a = m; }
    const c = snap(b);
    return { x: c, closed: fin(f(c)) };
  };
  if (firstDef > n / 100 && definedAt.slice(firstDef).every(Boolean)) edge = { ...refine(firstDef, -1), side: "left" };
  else if (lastDef >= 0 && lastDef < n - n / 100 && definedAt.slice(0, lastDef + 1).every(Boolean)) edge = { ...refine(lastDef, 1), side: "right" };
  // ln x at 0: the values run off to infinity at the edge, a one-sided vertical asymptote
  if (edge) {
    const dir = edge.side === "left" ? 1 : -1;
    const [near, nearer] = [f(edge.x + dir * 1e-5), f(edge.x + dir * 1e-10)];
    if (fin(near) && (!fin(nearer) || Math.abs(nearer) > Math.abs(near) + 5)) vas.push(edge.x);
  }

  // Type
  const logBase = [Math.E, 10, 2].find((b) => [0.5, 2, 3.7].every((x) => { const d = f(b * x) - f(x); return fin(d) && Math.abs(d - (f(b * 2.3) - f(2.3))) < 1e-9 && Math.abs(d) > 1e-9; }));
  if (poly) {
    const holeNote = hs.length ? `, with a hole at ${hs.map(([x, y]) => `(${nice(x)}, ${nice(y)})`).join(", ")}` : "";
    if (poly.degree === 0) add("Type", `Constant function, y = ${nice(snap(f(0.5)))}${holeNote}`);
    else if (poly.degree === 1) add("Type", `Linear: slope ${nice(snap(poly.lead))}, y-intercept ${nice(snap(f(0.137) - poly.lead * 0.137))}${holeNote}`);
    else if (poly.degree === 2) {
      const h = -(f(1.137) - f(-0.863)) / 2 / (2 * poly.lead) + 0.137; // vertex x = −b / 2a
      add("Type", `Quadratic (a parabola) opening ${poly.lead > 0 ? "up" : "down"}; vertex (${nice(snap(h))}, ${nice(snap(f(h)))}); axis of symmetry x = ${nice(snap(h))}${holeNote}`);
    } else add("Type", `Polynomial of degree ${poly.degree}, leading coefficient ${poly.lead > 0 ? "positive" : "negative"}${holeNote}`);
  } else if (logBase) {
    add("Type", `Logarithmic${logBase === Math.E ? " (natural log)" : `, base ${logBase}`}: it grows ever more slowly`);
  } else {
    const r = f(1.5) / f(0.5);
    const isExp = fin(r) && r > 0 && Math.abs(r - 1) > 1e-6 && [-2, -1, 2, 3].every((x) => Math.abs(f(x + 1) / f(x) - r) < 1e-6 * r);
    if (isExp) add("Type", `Exponential ${r > 1 ? "growth" : "decay"}: each step of 1 in x multiplies y by ${nice(snap(r))}`);
    else if (per) add("Type", `Periodic, period ${nice(per)}`);
    else if (!edge && vas.length) add("Type", "Rational-type: it breaks where the denominator is zero");
  }

  if (edge) add("Domain", `x ${edge.side === "left" ? (edge.closed ? "≥" : ">") : (edge.closed ? "≤" : "<")} ${nice(edge.x)}`);
  else if (firstDef === -1) add("Domain", `Not defined anywhere ${where}`);
  else {
    const out = [...vas, ...hs.map(([x]) => x)].sort((a, b) => a - b).map(nice);
    add("Domain", out.length ? `All real numbers except x = ${list(out)}` : "All real numbers");
  }

  // Range
  const ys: number[] = [];
  for (let i = 0; i <= 2000; i++) { const y = f(lo + ((hi - lo) * i) / 2000); if (fin(y) && Math.abs(y) < 1e6) ys.push(y); }
  const ha = [limL, limR].filter((l): l is { kind: "value"; v: number } => l.kind === "value");
  if (poly?.degree === 2) {
    const h = -(f(1.137) - f(-0.863)) / 2 / (2 * poly.lead) + 0.137;
    add("Range", `y ${poly.lead > 0 ? "≥" : "≤"} ${nice(snap(f(h)))}`);
  } else if (poly && poly.degree % 2 === 1) add("Range", hs.length && poly.degree === 1 ? `All real numbers except y = ${list(hs.map(([, y]) => nice(y)))}` : "All real numbers");
  else if (!poly && !edge && pieceRange(f, lo, hi, vas, limL, limR)) add("Range", pieceRange(f, lo, hi, vas, limL, limR)!);
  else if (!poly && !edge && per && !vas.length && ys.length) add("Range", `${nice(snap(Math.min(...ys)))} ≤ y ≤ ${nice(snap(Math.max(...ys)))}`);
  else if (!poly && edge && vas.length && limR.kind === "inf") add("Range", "All real numbers");
  else if (!poly && edge && !vas.length) {
    const start = f(edge.x);
    const far = edge.side === "left" ? limR : limL;
    if (fin(start) && far.kind === "inf") add("Range", `y ${far.sign > 0 ? "≥" : "≤"} ${nice(snap(start))}`);
  } else if (!poly && !vas.length && ha.length === 1 && [limL, limR].some((l) => l.kind === "inf")) {
    const other = [limL, limR].find((l) => l.kind === "inf") as { kind: "inf"; sign: 1 | -1 };
    add("Range", `y ${other.sign > 0 ? ">" : "<"} ${nice(ha[0].v)}`);
  } else if (ys.length && !(poly && poly.degree === 0)) {
    add("Range (seen)", `${where}, y runs from ${nice(snap(Math.min(...ys)))} to ${nice(snap(Math.max(...ys)))}${vas.length ? ", and without bound near the vertical asymptotes" : ""}`);
  }

  // Intercepts and zeros
  const zs = roots(f, lo, hi);
  add("Zeros (x-intercepts)", zs.length ? `x = ${list(zs.map(nice))}` : `None ${where}`);
  const y0 = f(0);
  if (0 >= lo && 0 <= hi) add("y-intercept", fin(y0) ? `(0, ${nice(snap(y0))})` : "None (not defined at x = 0)");
  if (hs.length) add("Holes", hs.map(([x, y]) => `(${nice(x)}, ${nice(y)})`).join(", ") + ": removable discontinuities");

  // Asymptotes and end behavior
  if (vas.length) add(vas.length > 1 ? "Vertical asymptotes" : "Vertical asymptote", [...new Set(vas)].sort((a, b) => a - b).map((x) => `x = ${nice(x)}`).join(", "));
  if (ha.length && !poly) {
    const uniq = [...new Set(ha.map((l) => nice(l.v)))];
    add(uniq.length > 1 ? "Horizontal asymptotes" : "Horizontal asymptote", uniq.map((v) => `y = ${v}`).join(" and "));
  }
  if (!poly && (limR.kind === "inf" || limL.kind === "inf")) {
    const sl = slant(f, 1) ?? slant(f, -1);
    if (sl) add("Slant asymptote", lineText(sl[0], sl[1]));
  }
  const endWord = (l: Limit, side: string) =>
    l.kind === "value" ? nice(l.v) : l.kind === "inf" ? (l.sign > 0 ? "∞" : "−∞") : l.kind === "osc" ? "no single value (it keeps oscillating)" : `undefined (f isn't defined for large ${side} x)`;
  if (!(poly && poly.degree === 0)) add("End behavior", `As x → −∞, y → ${endWord(limL, "negative")}; as x → ∞, y → ${endWord(limR, "positive")}`);

  // Symmetry
  const probe = [0.3, 1.2, 2.7, 4.1, 0.85, 3.3];
  const both = probe.filter((x) => fin(f(x)) && fin(f(-x)));
  if (both.length >= 4) {
    if (both.every((x) => Math.abs(f(-x) - f(x)) < 1e-7 * Math.max(1, Math.abs(f(x))))) add("Symmetry", "Even: a mirror image in the y-axis, f(−x) = f(x)");
    else if (both.every((x) => Math.abs(f(-x) + f(x)) < 1e-7 * Math.max(1, Math.abs(f(x))))) add("Symmetry", "Odd: symmetric about the origin, f(−x) = −f(x)");
  }

  // Sign, monotonicity, concavity on the examined interval (pieces shorter
  // than 1% of the range are corners or noise, not intervals)
  const breaks = [...vas, ...hs.map(([x]) => x)];
  const minLen = (hi - lo) / 100;
  const pieceSets = (cuts: number[], pred: (x: number) => boolean | null) => {
    const pts = [lo, ...cuts.filter((c) => c > lo && c < hi).sort((a, b) => a - b), hi];
    const yes: string[] = [], no: string[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      if (pts[i + 1] - pts[i] < minLen) continue;
      const v = pred((pts[i] + pts[i + 1]) / 2);
      if (v !== null) (v ? yes : no).push(interval(pts[i], pts[i + 1]));
    }
    return { yes, no };
  };
  if (!(poly && poly.degree === 0)) {
    const sign = pieceSets([...zs, ...breaks, ...(edge ? [edge.x] : [])], (x) => (fin(f(x)) ? f(x) > 0 : null));
    if (sign.yes.length) add("Positive", sign.yes.join(" ∪ "));
    if (sign.no.length) add("Negative", sign.no.join(" ∪ "));
  }
  if (!(poly && poly.degree <= 1)) {
    const h = (hi - lo) / 4000;
    const d1 = (x: number) => (f(x + h) - f(x - h)) / (2 * h);
    const crit = roots(d1, lo + 2 * h, hi - 2 * h, 1500);
    // corners (|x|): the slope changes sign without passing through zero
    const corners: number[] = [];
    for (let i = 1; i < 1500; i++) {
      const x = lo + ((hi - lo) * i) / 1500, x2 = lo + ((hi - lo) * (i + 1)) / 1500;
      const [s1, s2] = [d1(x), d1(x2)];
      if (fin(s1) && fin(s2) && Math.sign(s1) !== Math.sign(s2) && Math.abs(s1) > 0.05 && Math.abs(s2) > 0.05 && Math.abs(f(x) - f(x2)) < 1) {
        let [a, b] = [x, x2];
        for (let k = 0; k < 50; k++) { const m = (a + b) / 2; if (Math.sign(d1(m)) === Math.sign(s1)) a = m; else b = m; }
        corners.push(snap((a + b) / 2));
      }
    }
    const turns = [...crit, ...corners].sort((a, b) => a - b);
    const inc = pieceSets([...turns, ...breaks, ...(edge ? [edge.x] : [])], (x) => (fin(d1(x)) && Math.abs(d1(x)) > 1e-9 ? d1(x) > 0 : null));
    if (inc.yes.length) add("Increasing", inc.yes.join(" ∪ "));
    if (inc.no.length) add("Decreasing", inc.no.join(" ∪ "));
    const kind = (x: number) => {
      const [l, r] = [f(x - (hi - lo) / 200), f(x + (hi - lo) / 200)];
      return fin(l) && fin(r) ? (f(x) >= l && f(x) >= r ? "maximum" : f(x) <= l && f(x) <= r ? "minimum" : null) : null;
    };
    const extrema = turns.filter((x) => fin(f(x)) && kind(x)).map((x) => `relative ${kind(x)} at (${nice(x)}, ${nice(snap(f(x)))})`);
    if (extrema.length) add("Turning points", extrema.slice(0, 5).join("; ") + (extrema.length > 5 ? `; and ${extrema.length - 5} more` : ""));
    // concavity from the second derivative at a coarser step (less noise)
    const H = (hi - lo) / 400;
    const d2 = (x: number) => (f(x + H) - 2 * f(x) + f(x - H)) / (H * H);
    const curved = (x: number) => fin(d2(x)) && Math.abs(d2(x)) > 1e-6;
    const infl = roots(d2, lo + 3 * H, hi - 3 * H, 800).filter((x) =>
      fin(f(x)) && !breaks.some((b) => Math.abs(b - x) < 1e-3) && !corners.some((c) => Math.abs(c - x) < 3 * H) &&
      curved(x - 3 * H) && curved(x + 3 * H) && Math.sign(d2(x - 3 * H)) !== Math.sign(d2(x + 3 * H)));
    const cu = pieceSets([...infl, ...breaks, ...corners, ...(edge ? [edge.x] : [])], (x) => (curved(x) ? d2(x) > 0 : null));
    if (cu.yes.length) add("Concave up", cu.yes.join(" ∪ "));
    if (cu.no.length) add("Concave down", cu.no.join(" ∪ "));
    if (infl.length) add("Inflection points", infl.slice(0, 6).map((x) => `(${nice(x)}, ${nice(snap(f(x)))})`).join(", ") + (infl.length > 6 ? ", …" : ""));
  }
  if (per) add("Period", nice(per));
  return props;
}

/** Sign pieces of g between its zeros (and given breaks), as intervals. */
function signIntervals(g: F, lo: number, hi: number, cuts: number[]): { pos: [number, number][]; neg: [number, number][] } {
  const pts = [lo, ...cuts.filter((c) => c > lo && c < hi).sort((a, b) => a - b), hi];
  const pos: [number, number][] = [], neg: [number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    if (pts[i + 1] - pts[i] < (hi - lo) / 400) continue;
    const v = g((pts[i] + pts[i + 1]) / 2);
    if (!fin(v) || Math.abs(v) < 1e-9) continue;
    (v > 0 ? pos : neg).push([pts[i], pts[i + 1]]);
  }
  return { pos, neg };
}
const ivs = (xs: [number, number][]) => xs.map(([a, b]) => interval(a, b)).join(" ∪ ");
function overlap(a: [number, number][], b: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [p, q] of a) for (const [r, s] of b) { const [x, y] = [Math.max(p, r), Math.min(q, s)]; if (y - x > 1e-9) out.push([x, y]); }
  return out;
}

/**
 * Reading the graph as f′ (the usual AP free-response set-up): what it says
 * about f, with the reason AP expects for each claim.
 */
export function analyzeAsDerivative(fp: F, lo: number, hi: number): Property[] {
  const props: Property[] = [];
  const add = (name: string, value: string) => props.push({ name, value });
  // zeros where f′ crosses, and where it only touches the axis (a double root)
  const zs = roots(fp, lo, hi);
  const hh = (hi - lo) / 4000;
  const slope = (x: number) => (fp(x + hh) - fp(x - hh)) / (2 * hh);
  for (const t of roots(slope, lo + 2 * hh, hi - 2 * hh, 1500)) {
    if (Math.abs(fp(t)) < 1e-6 && !zs.some((z) => Math.abs(z - t) < 1e-3)) zs.push(snap(t));
  }
  zs.sort((a, b) => a - b);
  const sign = signIntervals(fp, lo, hi, zs);
  if (sign.pos.length) add("f is increasing", `on ${ivs(sign.pos)}, because f′(x) > 0 there`);
  if (sign.neg.length) add("f is decreasing", `on ${ivs(sign.neg)}, because f′(x) < 0 there`);

  const ext: string[] = [];
  for (const z of zs) {
    const d = (hi - lo) / 400;
    const [l, r] = [fp(z - d), fp(z + d)];
    if (l > 0 && r < 0) ext.push(`relative maximum at x = ${nice(z)}, because f′ changes from positive to negative there`);
    else if (l < 0 && r > 0) ext.push(`relative minimum at x = ${nice(z)}, because f′ changes from negative to positive there`);
    else ext.push(`no relative extremum at x = ${nice(z)}: f′(${nice(z)}) = 0 but f′ doesn't change sign`);
  }
  if (ext.length) add("Relative extrema of f", ext.join("; "));

  // f'' is the slope of f′: f is concave up where f′ is increasing
  const h = (hi - lo) / 4000;
  const fpp = (x: number) => (fp(x + h) - fp(x - h)) / (2 * h);
  const turns = roots(fpp, lo + 2 * h, hi - 2 * h, 1500);
  const conc = signIntervals(fpp, lo, hi, turns);
  if (conc.pos.length) add("f is concave up", `on ${ivs(conc.pos)}, because f′ is increasing there (f″ > 0)`);
  if (conc.neg.length) add("f is concave down", `on ${ivs(conc.neg)}, because f′ is decreasing there (f″ < 0)`);
  const infl = turns.filter((x) => { const d = (hi - lo) / 400; return Math.sign(fpp(x - d)) !== Math.sign(fpp(x + d)); });
  if (infl.length) add("Inflection points of f", `at x = ${list(infl.map(nice))}, because f′ changes from increasing to decreasing (or the reverse) there: f′ has a relative extremum`);
  const decDown = overlap(sign.neg, conc.neg);
  if (decDown.length) add("f is decreasing and concave down", `on ${ivs(decDown)}: f′ < 0 and f′ is decreasing`);
  const incUp = overlap(sign.pos, conc.pos);
  if (incUp.length) add("f is increasing and concave up", `on ${ivs(incUp)}: f′ > 0 and f′ is increasing`);
  return props;
}

/** The candidates test: absolute extrema of f on [a, b] from critical points and endpoints. */
export function candidatesTest(f: F, a: number, b: number): Property[] {
  if (!(b > a)) return [];
  const h = (b - a) / 4000;
  const d1 = (x: number) => (f(x + h) - f(x - h)) / (2 * h);
  const crit = roots(d1, a + 2 * h, b - 2 * h, 1500);
  const cands = [a, ...crit, b].map((x) => [x, f(x)] as [number, number]).filter(([, y]) => fin(y));
  if (!cands.length) return [];
  const max = cands.reduce((m, c) => (c[1] > m[1] ? c : m));
  const min = cands.reduce((m, c) => (c[1] < m[1] ? c : m));
  const table = cands.map(([x, y]) => `f(${nice(x)}) = ${nice(snap(y))}`).join(", ");
  return [
    { name: `Candidates on [${nice(a)}, ${nice(b)}]`, value: `endpoints and critical points: ${table}` },
    { name: "Absolute maximum", value: `${nice(snap(max[1]))} at x = ${nice(max[0])}` },
    { name: "Absolute minimum", value: `${nice(snap(min[1]))} at x = ${nice(min[0])}` },
  ];
}
