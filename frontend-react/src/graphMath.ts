// What a line of maths means to the grapher, Desmos-style.
//
//   y = x^2 - 4            explicit function of x
//   x = y^2                explicit function of y
//   x^2 + y^2 = 25         implicit relation (drawn as a contour)
//   y < 2x + 1             inequality (region shaded)
//   (2, 3)                 a point
//   r = 2\sin(3\theta)     polar curve
//   (\cos t, \sin t)       parametric curve, t from 0 to 2π
//   m = 2                  a parameter (slider) used by other lines
//
// Expressions compile to closures over an environment of variables
// (never `eval`). Letters other than x, y, r, θ, t, e and π are parameters.

export type Env = Record<string, number>;
export type Expr = (env: Env) => number;

const FUNCS: Record<string, (v: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sec: (v) => 1 / Math.cos(v), csc: (v) => 1 / Math.sin(v),
  cot: (v) => 1 / Math.tan(v), ln: Math.log, log: Math.log10, exp: Math.exp, arcsin: Math.asin,
  arccos: Math.acos, arctan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt,
  floor: Math.floor, ceil: Math.ceil, abs: Math.abs,
};
const GREEK = new Set(["theta", "alpha", "beta", "gamma", "delta", "lambda", "mu", "phi", "omega", "sigma", "tau", "rho"]);
/** Variables the grapher supplies; every other letter is a parameter. */
export const PLOT_VARS = new Set(["x", "y", "r", "theta", "t"]);

type Tok = { t: "num"; v: number } | { t: "id"; v: string } | { t: "cmd"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  const s = src
    .replace(/\\left|\\right|\\,|\\!|\\;|\\:|\\ /g, "")
    .replace(/\\cdot|\\times/g, "*").replace(/\\div/g, "/")
    .replace(/\\dfrac|\\tfrac/g, "\\frac")
    .replace(/\\operatorname\{(\w+)\}/g, "\\$1")
    .replace(/\\placeholder\{\}|\\square/g, "?");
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
      if (GREEK.has(m[0])) out.push({ t: "id", v: m[0] });
      else out.push({ t: "cmd", v: m[0] });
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

class Parser {
  i = 0;
  vars = new Set<string>();
  constructor(private toks: Tok[]) {}
  peek() { return this.toks[this.i]; }
  isOp(v: string) { const k = this.peek(); return k?.t === "op" && k.v === v; }
  eat(v: string) { if (!this.isOp(v)) throw new Error(`expected "${v}"`); this.i++; }
  done() { return this.i >= this.toks.length; }

  expr(): Expr {
    let left = this.term();
    while (this.isOp("+") || this.isOp("-")) {
      const op = (this.toks[this.i++] as { v: string }).v;
      const right = this.term();
      const l = left;
      left = op === "+" ? (e) => l(e) + right(e) : (e) => l(e) - right(e);
    }
    return left;
  }

  term(): Expr {
    let left = this.unary();
    for (;;) {
      if (this.isOp("*") || this.isOp("/")) {
        const op = (this.toks[this.i++] as { v: string }).v;
        const right = this.unary();
        const l = left;
        left = op === "*" ? (e) => l(e) * right(e) : (e) => l(e) / right(e);
      } else if (this.startsFactor()) {
        const right = this.power(); // implicit multiplication: 2x, x(x+1), 3\sin x
        const l = left;
        left = (e) => l(e) * right(e);
      } else return left;
    }
  }

  startsFactor(): boolean {
    const k = this.peek();
    if (!k) return false;
    if (k.t === "num" || k.t === "id" || k.t === "cmd") return true;
    return k.t === "op" && (k.v === "(" || k.v === "{");
  }

  unary(): Expr {
    if (this.isOp("-")) { this.i++; const v = this.unary(); return (e) => -v(e); }
    if (this.isOp("+")) { this.i++; return this.unary(); }
    return this.power();
  }

  power(): Expr {
    const base = this.postfix();
    if (this.isOp("^")) {
      this.i++;
      const exp = this.isOp("{") ? this.group() : this.postfix();
      return (e) => Math.pow(base(e), exp(e));
    }
    return base;
  }

  postfix(): Expr {
    let v = this.primary();
    while (this.isOp("!")) {
      this.i++;
      const a = v;
      v = (e) => factorial(a(e));
    }
    return v;
  }

  group(): Expr {
    this.eat("{");
    const g = this.expr();
    this.eat("}");
    return g;
  }

  primary(): Expr {
    const k = this.peek();
    if (!k) throw new Error("the expression ends early");
    if (k.t === "num") { this.i++; const v = k.v; return () => v; }
    if (k.t === "id") {
      this.i++;
      if (k.v === "e" ) return () => Math.E;
      const name = k.v;
      // x_1 style subscripts name a parameter.
      if (this.isOp("_")) {
        this.i++;
        const sub = this.peek();
        this.i++;
        const full = `${name}_${sub && "v" in sub ? sub.v : ""}`;
        this.vars.add(full);
        return (e) => e[full] ?? NaN;
      }
      this.vars.add(name);
      return (e) => e[name] ?? NaN;
    }
    if (k.t === "op") {
      if (k.v === "(") { this.i++; const v = this.expr(); this.eat(")"); return v; }
      if (k.v === "{") return this.group();
      if (k.v === "|") { this.i++; const v = this.expr(); this.eat("|"); return (e) => Math.abs(v(e)); }
      if (k.v === "?") throw new Error("there's an empty box to fill in");
      throw new Error(`unexpected "${k.v}"`);
    }
    this.i++;
    if (k.v === "pi") return () => Math.PI;
    if (k.v === "infty") return () => Infinity;
    if (k.v === "frac") { const a = this.group(); const b = this.group(); return (e) => a(e) / b(e); }
    if (k.v === "sqrt") {
      let n: Expr = () => 2;
      if (this.isOp("[")) { this.i++; n = this.expr(); this.eat("]"); }
      const a = this.isOp("{") ? this.group() : this.postfix();
      return (e) => { const r = n(e), v = a(e); return v < 0 && r % 2 === 1 ? -Math.pow(-v, 1 / r) : Math.pow(v, 1 / r); };
    }
    if (k.v in FUNCS) {
      const f = FUNCS[k.v];
      let pow: Expr | null = null;
      if (this.isOp("^")) { this.i++; pow = this.isOp("{") ? this.group() : this.primary(); }
      const arg = this.power();
      return pow ? (e) => Math.pow(f(arg(e)), pow!(e)) : (e) => f(arg(e));
    }
    throw new Error(`can't graph \\${k.v} yet`);
  }
}

function factorial(n: number): number {
  if (n < 0 || !Number.isInteger(n)) return NaN;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

/** Compile one expression; `vars` is every letter it uses. */
export function compileExpr(latex: string): { f: Expr; vars: Set<string> } {
  const p = new Parser(tokenize(latex));
  const f = p.expr();
  if (!p.done()) throw new Error("couldn't read the whole expression");
  return { f, vars: p.vars };
}

export type Op = "=" | "<" | ">" | "<=" | ">=";

export type Plot =
  | { kind: "fx"; f: Expr; vars: Set<string> }                  // y = f(x)
  | { kind: "fy"; f: Expr; vars: Set<string> }                  // x = g(y)
  | { kind: "implicit"; F: Expr; op: Op; vars: Set<string> }    // F(x, y) op 0
  | { kind: "ineqY"; f: Expr; op: Op; vars: Set<string> }       // y op f(x)
  | { kind: "polar"; f: Expr; vars: Set<string> }               // r = f(θ)
  | { kind: "param"; X: Expr; Y: Expr; vars: Set<string> }      // (X(t), Y(t))
  | { kind: "point"; X: Expr; Y: Expr; vars: Set<string> }      // (a, b)
  | { kind: "define"; name: string; value: number };            // m = 2

const RELATIONS: [RegExp, Op][] = [[/\\le(?:q)?(?![a-zA-Z])|≤/, "<="], [/\\ge(?:q)?(?![a-zA-Z])|≥/, ">="], [/</, "<"], [/>/, ">"], [/=/, "="]];
const flip: Record<Op, Op> = { "=": "=", "<": ">", ">": "<", "<=": ">=", ">=": "<=" };
const union = (...sets: Set<string>[]) => new Set(sets.flatMap((s) => [...s]));

/** Split a top-level tuple "(a, b)" into its parts, or null. */
function tuple(src: string): [string, string] | null {
  const s = src.trim().replace(/^\\left\(/, "(").replace(/\\right\)$/, ")");
  if (!s.startsWith("(") || !s.endsWith(")")) return null;
  const inner = s.slice(1, -1);
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if ("({[".includes(c)) depth++;
    else if (")}]".includes(c)) depth--;
    else if (c === "," && depth === 0) return [inner.slice(0, i), inner.slice(i + 1)];
  }
  return null;
}

/** What a line means to the grapher; throws with a reason when it can't be drawn. */
export function classify(latex: string): Plot {
  const src = latex.trim();
  if (!src) throw new Error("the line is empty");
  const tup = tuple(src);
  if (tup) {
    const X = compileExpr(tup[0]), Y = compileExpr(tup[1]);
    const vars = union(X.vars, Y.vars);
    if (vars.has("t")) return { kind: "param", X: X.f, Y: Y.f, vars };
    return { kind: "point", X: X.f, Y: Y.f, vars };
  }
  let op: Op | null = null;
  let at = -1, len = 0;
  for (const [re, o] of RELATIONS) {
    const m = src.match(re);
    if (m && m.index !== undefined) { op = o; at = m.index; len = m[0].length; break; }
  }
  if (op === null) {
    // A bare expression graphs as y = expression, as in Desmos.
    const e = compileExpr(src);
    return { kind: "fx", f: e.f, vars: e.vars };
  }
  const lhs = src.slice(0, at).trim(), rhs = src.slice(at + len).trim();
  if (!lhs || !rhs) throw new Error("one side of the equation is empty");
  // m = 2: a definition (a slider), when the left is a lone parameter.
  if (op === "=" && /^[a-zA-Z](_\{?\w\}?)?$/.test(lhs) && !PLOT_VARS.has(lhs)) {
    const v = compileExpr(rhs);
    if (!v.vars.size) return { kind: "define", name: lhs.replace(/[{}]/g, ""), value: v.f({}) };
  }
  const L = compileExpr(lhs), R = compileExpr(rhs);
  if (op === "=" && (lhs === "y" || /^f\(x\)$/.test(lhs)) && !R.vars.has("y")) return { kind: "fx", f: R.f, vars: R.vars };
  if (op === "=" && rhs === "y" && !L.vars.has("y")) return { kind: "fx", f: L.f, vars: L.vars };
  if (op === "=" && lhs === "x" && !R.vars.has("x")) return { kind: "fy", f: R.f, vars: R.vars };
  if (op === "=" && lhs === "r") return { kind: "polar", f: R.f, vars: R.vars };
  if (op !== "=" && lhs === "y" && !R.vars.has("y")) return { kind: "ineqY", f: R.f, op, vars: R.vars };
  if (op !== "=" && rhs === "y" && !L.vars.has("y")) return { kind: "ineqY", f: L.f, op: flip[op], vars: L.vars };
  const vars = union(L.vars, R.vars);
  if (!vars.has("x") && !vars.has("y")) throw new Error("there's no x or y to graph");
  return { kind: "implicit", F: (e) => L.f(e) - R.f(e), op, vars };
}

/** The parameters a plot needs (letters that aren't plotting variables). */
export function params(p: Plot): string[] {
  if (p.kind === "define") return [];
  return [...p.vars].filter((v) => !PLOT_VARS.has(v));
}

export const holds = (op: Op, v: number): boolean =>
  op === "<" ? v < 0 : op === ">" ? v > 0 : op === "<=" ? v <= 0 : op === ">=" ? v >= 0 : Math.abs(v) < 1e-9;
