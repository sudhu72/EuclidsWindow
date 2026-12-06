// LaTeX expression -> a function of x, for graphing a line the learner wrote.
//
// A small recursive-descent parser (never `eval`) over the LaTeX MathLive
// produces: numbers, x and constants, + - \times \cdot \div, implicit
// multiplication (2x, 3\sin x, (x+1)(x-1)), ^ and ^{...}, \frac{}{}, \sqrt{},
// \sqrt[n]{}, \left( \right), |...|, \sin \cos \tan \ln \log \exp, \pi, e.
// "y = ..." or "f(x) = ..." graphs the right-hand side.

export type Fn = (x: number) => number;

const FUNCS: Record<string, (v: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, ln: Math.log, log: Math.log10, exp: Math.exp,
  arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan, sqrt: Math.sqrt,
};

type Tok = { t: "num"; v: number } | { t: "id"; v: string } | { t: "cmd"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  const s = src
    .replace(/\\left|\\right|\\,|\\!|\\;|\\:|\\ /g, "")
    .replace(/\\cdot|\\times/g, "*").replace(/\\div/g, "/")
    .replace(/\\dfrac|\\tfrac/g, "\\frac")
    .replace(/\\operatorname\{(\w+)\}/g, "\\$1");
  const out: Tok[] = [];
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = s.slice(i).match(/^\d*\.?\d+/)!;
      out.push({ t: "num", v: parseFloat(m[0]) });
      i += m[0].length;
    } else if (c === "\\") {
      const m = s.slice(i + 1).match(/^[a-zA-Z]+/);
      if (!m) { i += 2; continue; }
      out.push({ t: "cmd", v: m[0] });
      i += m[0].length + 1;
    } else if (/[a-zA-Z]/.test(c)) {
      out.push({ t: "id", v: c });
      i++;
    } else {
      out.push({ t: "op", v: c });
      i++;
    }
  }
  return out;
}

type Node = (x: number) => number;

class P {
  i = 0;
  constructor(private toks: Tok[]) {}
  peek() { return this.toks[this.i]; }
  isOp(v: string) { const k = this.peek(); return k?.t === "op" && k.v === v; }
  eat(v: string) { if (!this.isOp(v)) throw new Error(`expected ${v}`); this.i++; }

  expr(): Node {
    let left = this.term();
    while (this.isOp("+") || this.isOp("-")) {
      const op = (this.toks[this.i++] as { v: string }).v;
      const right = this.term();
      const l = left;
      left = op === "+" ? (x) => l(x) + right(x) : (x) => l(x) - right(x);
    }
    return left;
  }

  term(): Node {
    let left = this.unary();
    for (;;) {
      if (this.isOp("*") || this.isOp("/")) {
        const op = (this.toks[this.i++] as { v: string }).v;
        const right = this.unary();
        const l = left;
        left = op === "*" ? (x) => l(x) * right(x) : (x) => l(x) / right(x);
      } else if (this.startsFactor()) {
        // implicit multiplication: 2x, x(x+1), 3\sin x
        const right = this.power();
        const l = left;
        left = (x) => l(x) * right(x);
      } else return left;
    }
  }

  startsFactor(): boolean {
    const k = this.peek();
    if (!k) return false;
    if (k.t === "num" || k.t === "id") return true;
    if (k.t === "cmd") return k.v !== "right";
    return k.t === "op" && (k.v === "(" || k.v === "{");
  }

  unary(): Node {
    if (this.isOp("-")) { this.i++; const v = this.unary(); return (x) => -v(x); }
    if (this.isOp("+")) { this.i++; return this.unary(); }
    return this.power();
  }

  power(): Node {
    const base = this.primary();
    if (this.isOp("^")) {
      this.i++;
      const exp = this.isOp("{") ? this.group() : this.primary();
      return (x) => Math.pow(base(x), exp(x));
    }
    return base;
  }

  group(): Node {
    this.eat("{");
    const e = this.expr();
    this.eat("}");
    return e;
  }

  primary(): Node {
    const k = this.peek();
    if (!k) throw new Error("unexpected end");
    if (k.t === "num") { this.i++; const v = k.v; return () => v; }
    if (k.t === "id") {
      this.i++;
      if (k.v === "x") return (x) => x;
      if (k.v === "e") return () => Math.E;
      throw new Error(`unknown variable ${k.v}`);
    }
    if (k.t === "op") {
      if (k.v === "(") { this.i++; const e = this.expr(); this.eat(")"); return e; }
      if (k.v === "{") return this.group();
      if (k.v === "|") { this.i++; const e = this.expr(); this.eat("|"); return (x) => Math.abs(e(x)); }
      throw new Error(`unexpected ${k.v}`);
    }
    // commands
    this.i++;
    if (k.v === "pi") return () => Math.PI;
    if (k.v === "frac") { const a = this.group(); const b = this.group(); return (x) => a(x) / b(x); }
    if (k.v === "sqrt") {
      let n: Node = () => 2;
      if (this.isOp("[")) { this.i++; n = this.expr(); this.eat("]"); }
      const a = this.isOp("{") ? this.group() : this.primary();
      return (x) => Math.pow(a(x), 1 / n(x));
    }
    if (k.v in FUNCS) {
      const f = FUNCS[k.v];
      // \sin^2 x
      let pow: Node | null = null;
      if (this.isOp("^")) { this.i++; pow = this.isOp("{") ? this.group() : this.primary(); }
      const arg = this.power();
      return pow ? (x) => Math.pow(f(arg(x)), pow!(x)) : (x) => f(arg(x));
    }
    throw new Error(`can't graph \\${k.v}`);
  }
}

/** A function of x from "y = ...", "f(x) = ..." or a bare expression; throws with a reason. */
export function compileGraph(latex: string): { fn: Fn; label: string } {
  let src = latex.trim();
  const eq = src.indexOf("=");
  if (eq !== -1) {
    const lhs = src.slice(0, eq).replace(/\s/g, "");
    if (!/^(y|f\(x\)|f\\left\(x\\right\)|g\(x\))$/.test(lhs)) throw new Error("Write it as y = … to graph it.");
    src = src.slice(eq + 1);
  }
  // \le / \ge / \ne as whole commands only: "\left" must not count as "\le".
  if (/[<>]|\\(?:le|ge|ne|leq|geq|neq)(?![a-zA-Z])/.test(src)) throw new Error("Inequalities can't be graphed yet.");
  const p = new P(tokenize(src));
  const fn = p.expr();
  if (p.peek()) throw new Error("Couldn't read the whole expression.");
  return { fn, label: `y = ${src}` };
}

/** Plain-language summary of a graph over [lo, hi], for screen readers. */
export function describeGraph(fn: Fn, lo = -10, hi = 10): string {
  const n = 400;
  const xs = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
  const ys = xs.map(fn);
  const ok = (v: number) => Number.isFinite(v);
  const parts: string[] = [];
  const y0 = fn(0);
  if (ok(y0)) parts.push(`crosses the y-axis at ${round(y0)}`);
  const roots: number[] = [];
  for (let i = 1; i < xs.length; i++) {
    if (ok(ys[i - 1]) && ok(ys[i]) && Math.sign(ys[i - 1]) !== Math.sign(ys[i]) && Math.abs(ys[i] - ys[i - 1]) < 50) {
      roots.push(round(xs[i - 1] - ys[i - 1] * (xs[i] - xs[i - 1]) / (ys[i] - ys[i - 1])));
    }
  }
  if (roots.length) parts.push(`crosses the x-axis at x = ${[...new Set(roots)].slice(0, 5).join(", ")}`);
  else parts.push("doesn't cross the x-axis between " + lo + " and " + hi);
  // straight line? constant slope
  const slopes = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i])).filter(ok);
  const linear = slopes.length > 10 && Math.max(...slopes) - Math.min(...slopes) < 1e-6;
  if (linear) {
    const m = round(slopes[0]);
    parts.unshift(m === 0 ? "a horizontal straight line" : `a straight line with slope ${m}, ${m > 0 ? "rising" : "falling"} to the right`);
  } else {
    const turns: string[] = [];
    for (let i = 1; i < ys.length - 1; i++) {
      if ([ys[i - 1], ys[i], ys[i + 1]].every(ok)) {
        if (ys[i] < ys[i - 1] && ys[i] <= ys[i + 1]) turns.push(`a low point near (${round(xs[i])}, ${round(ys[i])})`);
        if (ys[i] > ys[i - 1] && ys[i] >= ys[i + 1]) turns.push(`a high point near (${round(xs[i])}, ${round(ys[i])})`);
      }
    }
    parts.unshift("a curve");
    if (turns.length) parts.push(`with ${turns.slice(0, 4).join(" and ")}`);
    if (ys.some((v) => !ok(v))) parts.push("and is undefined for some x in view");
  }
  return `The graph is ${parts.join(", ")}.`;
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Where two graphs meet in [lo, hi]: sign changes of f - g, refined by bisection. */
export function intersections(f: Fn, g: Fn, lo = -10, hi = 10): [number, number][] {
  const n = 800;
  const d = (x: number) => f(x) - g(x);
  const out: [number, number][] = [];
  let px = lo, pv = d(lo);
  for (let i = 1; i <= n; i++) {
    const x = lo + ((hi - lo) * i) / n;
    const v = d(x);
    if (Number.isFinite(pv) && Number.isFinite(v)) {
      if (v === 0 || Math.sign(v) !== Math.sign(pv)) {
        // Jumps across an asymptote aren't crossings.
        if (Math.abs(f(x) - f(px)) < 100 && Math.abs(g(x) - g(px)) < 100) {
          let [a, b] = [px, x];
          for (let k = 0; k < 40; k++) {
            const m = (a + b) / 2;
            if (Math.sign(d(m)) === Math.sign(d(a))) a = m; else b = m;
          }
          const xr = round((a + b) / 2);
          if (!out.some(([ox]) => Math.abs(ox - xr) < 0.02)) out.push([xr, round(f(xr))]);
        }
      }
    }
    px = x;
    pv = v;
  }
  return out;
}
