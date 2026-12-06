// Two views of one idea: the geometry of an equation, and the algebra of a
// figure. Each insight names the bridge it rests on (backend
// data/bridges.json) and can offer an action that moves the work into the
// other panel (build a circle's equation as a figure, graph a figure's sides).

import type { Env, Plot } from "./graphMath";
import { angleAt, dist, radius, type Figure } from "./geometry";
import { nice } from "./graphProps";

export interface View {
  title: string;
  text: string;
  /** Typeset under the text. */
  latex?: string;
  /** The bridge this rests on (id in bridges.json). */
  bridge?: string;
  /** Geometry steps to build it, or equations to graph. */
  toGeometry?: string[];
  toGraph?: string[];
}

const fin = Number.isFinite;
const near = (a: number, b: number, tol = 1e-7) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
/** A number as LaTeX: integers, fractions, √n and π come out exactly. */
const tex = (v: number) => nice(v).replace(/−/g, "-").replace(/√(\d+)/g, "\\sqrt{$1}").replace(/π/g, "\\pi ").replace(/^(-?)(\d+)\/(\d+)$/, "$1\\frac{$2}{$3}");
/** Plain decimals for geometry steps, which read numbers, not fractions. */
const dec = (v: number) => String(Math.round(v * 1000) / 1000);
const signed = (v: number) => (v < 0 ? `- ${tex(-v)}` : `+ ${tex(v)}`);
const shift = (name: string, h: number) => (Math.abs(h) < 1e-12 ? name : `(${name} ${signed(-h)})`);

/** The geometry behind an equation the learner graphed. */
export function plotViews(latex: string, plot: Plot, env: Env): View[] {
  const out: View[] = [];
  const lx = latex.replace(/\\left|\\right/g, "");

  if (plot.kind === "implicit" && plot.op === "=") {
    // Read F(x, y) = Ax² + Bxy + Cy² + Dx + Ey + G off the curve itself.
    const F = (x: number, y: number) => plot.F({ ...env, x, y });
    const G = F(0, 0);
    const A = (F(1, 0) + F(-1, 0)) / 2 - G, D = (F(1, 0) - F(-1, 0)) / 2;
    const C = (F(0, 1) + F(0, -1)) / 2 - G, E = (F(0, 1) - F(0, -1)) / 2;
    const B = F(1, 1) - A - C - D - E - G;
    const Q = (x: number, y: number) => A * x * x + B * x * y + C * y * y + D * x + E * y + G;
    const isQuad = [[0.37, 1.9], [-2.2, 0.6], [3.1, -1.4]].every(([x, y]) => near(F(x, y), Q(x, y), 1e-6));
    if (isQuad && [A, B, C, D, E, G].every(fin)) {
      if (near(A, 0) && near(B, 0) && near(C, 0)) {
        if (!near(E, 0)) {
          const m = -D / E, b = -G / E;
          out.push({ title: "This equation is a straight line", text: `Rearranged for y it reads y = ${nice(m)}x ${b < 0 ? "−" : "+"} ${nice(Math.abs(b))}: slope ${nice(m)}, crossing the y-axis at ${nice(b)}.`, latex: `y = ${tex(m)}x ${signed(b)}`, bridge: "lines-linear-equations" });
        } else out.push({ title: "This equation is a vertical line", text: `Every point has x = ${nice(-G / D)}.`, bridge: "lines-linear-equations" });
      } else if (near(B, 0) && near(A, C)) {
        const h = -D / (2 * A), k = -E / (2 * A), r2 = (D * D + E * E) / (4 * A * A) - G / A;
        if (r2 > 1e-12) {
          const r = Math.sqrt(r2);
          out.push({
            title: `A circle: centre (${nice(h)}, ${nice(k)}), radius ${nice(r)}`,
            text: `The equation says "the distance from (${nice(h)}, ${nice(k)}) is ${nice(r)}". That distance is the hypotenuse of a right triangle with legs x − h and y − k, so by Pythagoras every point (x, y) on the circle satisfies:`,
            latex: `${shift("x", h)}^2 + ${shift("y", k)}^2 = ${tex(r2)}`,
            bridge: "distance-circle",
            toGeometry: [`point O at ${dec(h)} ${dec(k)}`, `circle O ${dec(r)}`],
          });
        } else out.push({ title: "No points at all", text: "Completing the squares gives a negative radius squared, so no point satisfies it." });
      } else {
        const disc = B * B - 4 * A * C;
        const name = disc < -1e-9 ? "an ellipse" : near(disc, 0) ? "a parabola" : "a hyperbola";
        out.push({ title: `A conic section: ${name}`, text: `An equation of degree 2 in x and y is always a circle, ellipse, parabola or hyperbola: the shapes you get by slicing a cone. Here B² − 4AC = ${nice(disc)}, which makes it ${name}.`, bridge: "distance-circle" });
      }
    }
  }

  if (plot.kind === "fx") {
    const f = (x: number) => plot.f({ ...env, x });
    const c = f(0), a = (f(1) + f(-1)) / 2 - c, b = (f(1) - f(-1)) / 2;
    const fits = [2, -3, 0.5].every((x) => near(f(x), a * x * x + b * x + c, 1e-6));
    if (fits && near(a, 0) && fin(b)) {
      const deg = (Math.atan(b) * 180) / Math.PI;
      out.push({
        title: "A straight line: slope is rise over run",
        text: `It rises ${nice(b)} for every 1 across. That's the tangent of the angle it makes with the x-axis, about ${Math.round(deg * 10) / 10}°.`,
        latex: `m = \\frac{\\text{rise}}{\\text{run}} = ${tex(b)} = \\tan\\theta`,
        bridge: "slope-tangent-angle",
      });
      if (!near(b, 0)) out.push({ title: "Its perpendiculars", text: `A line at right angles to it has slope ${nice(-1 / b)}, because perpendicular slopes multiply to −1.`, latex: `${tex(b)} \\times ${near(-1 / b, Math.round(-1 / b)) ? tex(-1 / b) : `\\left(${tex(-1 / b)}\\right)`} = -1`, bridge: "perpendicular-slopes" });
    } else if (fits && fin(a) && !near(a, 0)) {
      const h = -b / (2 * a), k = c - (b * b) / (4 * a), disc = b * b - 4 * a * c;
      const zeros = disc > 1e-12 ? `two x-intercepts, x = ${nice(h - Math.sqrt(disc) / (2 * Math.abs(a)))} and ${nice(h + Math.sqrt(disc) / (2 * Math.abs(a)))}` : near(disc, 0) ? `one x-intercept, touching at x = ${nice(h)}` : "no x-intercepts: the parabola never reaches the x-axis";
      out.push({
        title: "A parabola: completing the square finds the vertex",
        text: `Completing the square turns the equation into vertex form, with vertex (${nice(h)}, ${nice(k)}). It ${a > 0 ? "opens up" : "opens down"}.`,
        latex: `y = ${near(a, 1) ? "" : near(a, -1) ? "-" : tex(a)}${shift("x", h)}^2 ${near(k, 0) ? "" : signed(k)}`,
        bridge: "completing-square-area",
      });
      out.push({ title: "Solutions are crossings", text: `The discriminant b² − 4ac = ${nice(disc)}, so the equation ${lx.split("=").pop()} = 0 has ${disc > 1e-12 ? "two solutions" : near(disc, 0) ? "one solution" : "no real solutions"}, and the graph has ${zeros}.`, bridge: "quadratic-parabola" });
      out.push({ title: "As geometry", text: `A parabola is every point as far from a focus as from a line. Here the focus is (${nice(h)}, ${nice(k + 1 / (4 * a))}) and the directrix is y = ${nice(k - 1 / (4 * a))}.` });
    }
    if (/\\(sin|cos)/.test(lx)) out.push({ title: "Sine and cosine come from a circle", text: "A point walking round the circle of radius 1 is at (cos x, sin x) after turning x radians, so these graphs are that point's height and sideways position, unrolled.", bridge: "unit-circle-trig" });
    if (/\\tan/.test(lx)) out.push({ title: "Tangent is a slope", text: "tan x is the slope of the line at angle x, which is why it blows up at 90°: a vertical line has no slope.", bridge: "slope-tangent-angle" });
    if (/\\ln|\\log|e\^/.test(lx)) out.push({ title: "Logs and exponentials are mirror images", text: "Swapping x and y reflects a graph in the line y = x; doing that to eˣ gives ln x, its inverse.", bridge: "inverse-reflection" });
    if (/\|/.test(lx)) out.push({ title: "Absolute value is distance", text: "|x − a| is how far x is from a on the number line, so the graph is a V with its point at a." , bridge: "pythagoras-distance" });
  }
  if (plot.kind === "polar") out.push({ title: "Polar and x–y coordinates", text: "A point r away at angle θ is at x = r cos θ, y = r sin θ: the same point described two ways, joined by a right triangle.", latex: "x = r\\cos\\theta,\\quad y = r\\sin\\theta", bridge: "polar-coordinates" });
  if (plot.kind === "point") {
    const [x, y] = [plot.X(env), plot.Y(env)];
    out.push({ title: "How far from the origin", text: `By Pythagoras, (${nice(x)}, ${nice(y)}) is √(${nice(x)}² + ${nice(y)}²) = ${nice(Math.hypot(x, y))} from (0, 0). As a complex number it is ${nice(x)} ${y < 0 ? "−" : "+"} ${nice(Math.abs(y))}i.`, bridge: "complex-plane" });
  }
  return out;
}

/** Two graphs that meet: a crossing point solves both equations at once. */
export function systemsView(meets: { what: string; x: number; y: number }[]): View | null {
  const m = meets.filter((q) => q.what.includes(" meet"));
  if (!m.length) return null;
  return {
    title: "Where graphs cross, both equations are true",
    text: m.slice(0, 4).map((q) => `${q.what.replace(" meet", "")} cross at (${nice(q.x)}, ${nice(q.y)}): putting x = ${nice(q.x)} into either equation gives y = ${nice(q.y)}.`).join(" ") + " Solving the equations together by algebra lands on exactly these points.",
    bridge: "systems-intersections",
  };
}

/** The algebra of a geometry figure: lengths, slopes, equations, areas. */
export function figureViews(fig: Figure): View[] {
  const out: View[] = [];
  const P = (n: string) => fig.points[n];
  const has = (...ns: string[]) => ns.every((n) => n in fig.points);
  const slope = (a: string, b: string) => { const [p, q] = [P(a), P(b)]; return near(q[0], p[0]) ? Infinity : (q[1] - p[1]) / (q[0] - p[0]); };
  const lineEq = (a: string, b: string) => {
    const m = slope(a, b);
    if (!fin(m)) return `x = ${tex(P(a)[0])}`;
    const c = P(a)[1] - m * P(a)[0];
    return `y = ${near(m, 0) ? "" : `${near(m, 1) ? "" : near(m, -1) ? "-" : tex(m)}x`} ${near(m, 0) ? tex(c) : near(c, 0) ? "" : signed(c)}`.replace(/\s+/g, " ").trim();
  };
  const distTex = (a: string, b: string) => {
    const [[x1, y1], [x2, y2]] = [P(a), P(b)];
    return `${a}${b} = \\sqrt{(${tex(x2)} - ${tex(x1)})^2 + (${tex(y2)} - ${tex(y1)})^2} = ${tex(dist(fig, a, b))}`.replace(/- -/g, "+ ");
  };

  const sides: [string, string][] = [];
  for (const s of fig.shapes) {
    if (s.kind === "polygon" && has(...s.pts)) s.pts.forEach((p, i) => sides.push([p, s.pts[(i + 1) % s.pts.length]]));
    if (s.kind === "segment" && has(s.a, s.b)) sides.push([s.a, s.b]);
  }
  const uniq = sides.filter(([a, b], i) => sides.findIndex(([c, d]) => (c === a && d === b) || (c === b && d === a)) === i);
  if (uniq.length) {
    out.push({
      title: "Lengths by the distance formula",
      text: "Each length is the hypotenuse of a right triangle whose legs are the change in x and the change in y:",
      latex: uniq.slice(0, 4).map(([a, b]) => distTex(a, b)).join(" \\\\ "),
      bridge: "pythagoras-distance",
    });
    out.push({
      title: "Each side is a line with an equation",
      text: uniq.slice(0, 4).map(([a, b]) => { const m = slope(a, b); return `${a}${b}: slope ${fin(m) ? nice(m) : "undefined (vertical)"}`; }).join("; ") + ".",
      latex: uniq.slice(0, 4).map(([a, b]) => `${a}${b}:\\ ${lineEq(a, b)}`).join(" \\\\ "),
      bridge: "lines-linear-equations",
      toGraph: uniq.slice(0, 4).map(([a, b]) => lineEq(a, b)),
    });
  }

  for (const s of fig.shapes) {
    if (s.kind !== "polygon" || !has(...s.pts)) continue;
    const n = s.pts.length;
    // right angles, shown by slopes
    for (let i = 0; i < n; i++) {
      const [a, b, c] = [s.pts[(i - 1 + n) % n], s.pts[i], s.pts[(i + 1) % n]];
      if (Math.abs(angleAt(fig, a, b, c) - 90) > 1e-6) continue;
      const [m1, m2] = [slope(b, a), slope(b, c)];
      const why = fin(m1) && fin(m2) && !near(m1, 0) && !near(m2, 0)
        ? `the slopes ${nice(m1)} and ${nice(m2)} multiply to −1`
        : "one side is horizontal and the other vertical";
      out.push({ title: `Right angle at ${b}, proved with algebra`, text: `${b}${a} ⟂ ${b}${c} because ${why}.`, bridge: "perpendicular-slopes" });
      if (n === 3) {
        const [p, q, h] = [dist(fig, a, b), dist(fig, b, c), dist(fig, a, c)];
        out.push({ title: "And so Pythagoras holds", text: `In a right triangle the squares on the two shorter sides add up to the square on the longest.`, latex: `${b}${a}^2 + ${b}${c}^2 = ${tex(p * p)} + ${tex(q * q)} = ${tex(h * h)} = ${a}${c}^2`, bridge: "pythagoras-distance" });
      }
    }
    // parallel sides
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const [a, b, c, d] = [s.pts[i], s.pts[(i + 1) % n], s.pts[j], s.pts[(j + 1) % n]];
        if (b === c || d === a) continue;
        const [m1, m2] = [slope(a, b), slope(c, d)];
        if ((fin(m1) && fin(m2) && near(m1, m2)) || (!fin(m1) && !fin(m2))) out.push({ title: `${a}${b} ∥ ${c}${d}`, text: `Parallel because the slopes are equal (${fin(m1) ? nice(m1) : "both vertical"}).`, bridge: "lines-linear-equations" });
      }
    // area by the shoelace formula (a sum of 2×2 determinants)
    const pts = s.pts.map(P);
    let twice = 0;
    for (let i = 0; i < n; i++) twice += pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1];
    out.push({
      title: `Area of ${s.pts.join("")} from coordinates`,
      text: "The shoelace formula adds up 2×2 determinants of consecutive corners; half the total is the area.",
      latex: `\\text{Area} = \\tfrac12\\left|\\sum (x_i y_{i+1} - x_{i+1} y_i)\\right| = ${tex(Math.abs(twice) / 2)}`,
      bridge: "determinant-area",
    });
  }

  for (const s of fig.shapes) {
    if (s.kind === "circle" && has(s.c)) {
      const [h, k] = P(s.c), r = radius(fig, s);
      const eq = `${shift("x", h)}^2 + ${shift("y", k)}^2 = ${tex(r * r)}`;
      out.push({ title: `Circle about ${s.c} as an equation`, text: `Every point is ${nice(r)} from ${s.c}; writing that distance with Pythagoras gives:`, latex: eq, bridge: "distance-circle", toGraph: [eq] });
    }
  }
  return out;
}
