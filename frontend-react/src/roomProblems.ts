// The Compass Room's problems. Each one starts from givens (written in the
// room's own command language), says what to make, and checks the result by
// moving the givens: only a real construction keeps its promise.
//
// `solution` is a reference construction, replayed by the tests (every goal
// must accept it) and by "Show me" in the room. `classic` is its number of
// moves, the par to beat or match.

import { angleAt, dist, near, perpendicular, parallel, type XY } from "./construct";
import type { Ctx, Tool } from "./roomCommands";

/** Free drawing: every tool, ruler and protractor marks included, no goal. */
export const FREE_TOOLS: Tool[] = ["point", "straightedge", "compass", "carry", "mid", "perp", "parallel", "bisector", "ruler", "protractor", "mark"];
export const EUCLID_TOOLS: Tool[] = ["point", "straightedge", "compass", "carry", "mid", "perp", "parallel", "bisector", "ruler", "protractor"];

export interface RoomProblem {
  id: string;
  group: string;
  title: string;
  /** what to make, in plain words */
  task: string;
  euclid?: string;
  givens: string[];
  /** tools this problem allows (before earned ones are added); omitted = all Euclid's */
  tools?: Tool[];
  goal: (c: Ctx) => boolean;
  solution: string[];
  classic: number;
  hints: string[];
  /** why it works, from the postulates up */
  why: string;
  /** where it leads: algebra, calculus, other mathematics */
  links?: { algebra?: string; calculus?: string; more?: string };
  /** how far the checker moves the givens (fraction of the figure's size) */
  jiggle?: number;
  /** a famous impossibility: explore, then read why */
  impossible?: boolean;
  /** solving this one earns a tool */
  earns?: Tool;
  /** tools lent for this problem only, earned or not */
  grant?: Tool[];
  /**
   * A step-by-step proof exercise (Practice, "proofs") that justifies this
   * construction: its own proposition when there is one, else the theorem it
   * rests on.
   */
  prove?: string;
  /** other propositions the construction relies on, so practice problems citing them can link here */
  uses?: string[];
  /** the postulate or axiom the problem is about, shown on its card */
  axiom?: string;
}

export const GROUPS = [
  "The postulates",
  "Euclid's first constructions",
  "Congruence and similarity",
  "Circles",
  "Regular polygons",
  "Algebra with a compass",
  "Towards calculus",
  "Fewest tools",
  "The impossible three (and one more)",
];

// ── goal helpers ───────────────────────────────────────────────────────────
const eq = (a: number, b: number) => near(a, b, 1e-6);
const same = (a: XY, b: XY) => dist(a, b) < 1e-6 * Math.max(1, Math.hypot(a[0], a[1]));
const far = (a: XY, b: XY) => !same(a, b);
const between = (a: XY, b: XY, x: XY) => eq(dist(a, x) + dist(x, b), dist(a, b));
const onRay = (o: XY, through: XY, x: XY) => far(x, o) && (between(o, through, x) || between(o, x, through));
const rotate = (o: XY, p: XY, th: number): XY => {
  const [dx, dy] = [p[0] - o[0], p[1] - o[1]];
  return [o[0] + dx * Math.cos(th) - dy * Math.sin(th), o[1] + dx * Math.sin(th) + dy * Math.cos(th)];
};
const lineDist = (o: XY, L: { p: XY; q: XY }) =>
  Math.abs((L.q[0] - L.p[0]) * (L.p[1] - o[1]) - (L.p[0] - o[0]) * (L.q[1] - L.p[1])) / dist(L.p, L.q);

/** A regular n-gon inscribed in the circle centre O radius r, all sides drawn. */
function regularIn(c: Ctx, O: XY, r: number, n: number): boolean {
  const on = c.pts.filter((p) => eq(dist(O, p), r));
  return on.some((v) => {
    const vs = Array.from({ length: n }, (_, k) => rotate(O, v, (2 * Math.PI * k) / n));
    return vs.every((x) => on.some((p) => same(p, x))) && vs.every((x, k) => c.drawn(x, vs[(k + 1) % n]));
  });
}

const NOT_POSSIBLE = () => false;

/** The construction that does a given entry of the Elements ("I.1", "I.Post.3"), if the room has one. */
export function problemForRef(ref: string): RoomProblem | undefined {
  return PROBLEMS.find((p) => p.euclid === ref && !p.impossible);
}

/** Constructions that do `ref` or rely on it: the exact one first. */
export function problemsForRef(ref: string): RoomProblem[] {
  const exact = problemForRef(ref);
  return [...(exact ? [exact] : []), ...PROBLEMS.filter((p) => p !== exact && !p.impossible && p.uses?.includes(ref))];
}

/**
 * Concept-graph ids → the constructions that teach them, best first. A
 * concept listed with no problems opens the room's menu.
 */
export const CONCEPT_ROOMS: Record<string, string[]> = {
  compass_straightedge: ["i1", "i2", "mohr"],
  euclids_elements: ["post1", "i1"],
  axioms: ["post1", "post5", "pasch"],
  proof_and_axiomatic_method: ["post1", "cn2", "sas"],
  geometry: [],
  parallel_postulate: ["post5", "i31"],
  non_euclidean_geometry: ["post5"],
  angles: ["i9", "post4", "trisect90"],
  triangles: ["i1", "sss", "i22"],
  congruent_triangles: ["sss", "ssa", "sas"],
  similar_triangles: ["vi2", "vi9", "mult"],
  pythagorean_theorem: ["i46", "sqrt2"],
  sqrt2_story: ["sqrt2"],
  circles: ["post3", "iii1", "iv5"],
  circle_theorems: ["iii17", "iv5", "vi13"],
  polygons: ["iv15", "iv6", "iv11"],
  pi: ["archimedes", "circle"],
  fibonacci_rhythm: ["ii11"],
};

/** The constructions for a concept, or null if the room has nothing on it. */
export function roomsForConcept(id: string): RoomProblem[] | null {
  const ids = CONCEPT_ROOMS[id];
  return ids ? ids.map((x) => PROBLEMS.find((p) => p.id === x)!).filter(Boolean) : null;
}

/** A sentence under each group's heading. */
export const GROUP_INTRO: Record<string, string> = {
  "The postulates":
    "Every proof rests on a few things granted without proof. Euclid granted five postulates (what you may draw, and how lines behave) and five common notions (how equals behave). Later mathematicians found the gaps and added more. Here you do what each one allows, and see why it is needed.",
  "The impossible three (and one more)": "Problems that defeated everyone for two thousand years, and the algebra that finally proved why.",
};

const measuredBoth = (c: Ctx, a: string[], b: string[]) => {
  const ms = c.objs.filter((o) => o.kind === "measure").map((o) => [...(o as { pts: string[] }).pts].sort().join(""));
  return ms.includes([...a].sort().join("")) && ms.includes([...b].sort().join(""));
};

export const PROBLEMS: RoomProblem[] = [
  // ── The postulates ───────────────────────────────────────────────────────
  {
    id: "post1", group: "The postulates", euclid: "I.Post.1", axiom: "Postulate 1", title: "Postulate 1: join two points",
    task: "Draw the straight line from A to B.",
    givens: ["point A at 25 40", "point B at 75 30"],
    tools: ["point", "straightedge"],
    goal: (c) => c.drawn(c.P("A"), c.P("B")),
    solution: ["segment A B"], classic: 1,
    hints: ["Choose the straightedge, then A, then B."],
    why: "Postulate 1: \"to draw a straight line from any point to any point\". It grants that the line exists; Euclid also assumes, without saying so, that there is only one (two lines can't enclose a space). Hilbert's first axiom (1899) states both: two points determine exactly one line.",
    links: { algebra: "In coordinates, the line through (x₁, y₁) and (x₂, y₂) is the solution set of one linear equation: two points fix both of its unknowns." },
  },
  {
    id: "post2", group: "The postulates", euclid: "I.Post.2", axiom: "Postulate 2", title: "Postulate 2: extend a line",
    task: "Produce the segment AB beyond B, as far as you like.",
    givens: ["point A at 15 45", "point B at 45 40", "segment A B"],
    tools: ["point", "straightedge"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.drawn(B, [2 * B[0] - A[0], 2 * B[1] - A[1]]);
    },
    solution: ["ray A B"], classic: 1,
    hints: ["The straightedge can draw a ray: from A, through B, and on."],
    why: "Postulate 2: \"to produce a finite straight line continuously in a straight line\". Lines can always be made longer, so space has no edge. Riemann noticed that \"no edge\" is not the same as \"infinite\": on a sphere, great circles go on forever without end, yet have finite length.",
    links: { calculus: "Extending without end is the first glimpse of the infinite in geometry; limits make \"as far as you like\" precise." },
  },
  {
    id: "post3", group: "The postulates", euclid: "I.Post.3", axiom: "Postulate 3", title: "Postulate 3: draw a circle",
    task: "Draw the circle with centre A that passes through B.",
    givens: ["point A at 45 35", "point B at 65 35"],
    tools: ["point", "compass"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.circles.some((k) => same(k.c, A) && eq(k.r, dist(A, B)));
    },
    solution: ["circle A B"], classic: 1,
    hints: ["Compass: the centre first, then the point it passes through."],
    why: "Postulate 3: \"to describe a circle with any centre and distance\". With Definition 15 (every point of a circle is the same distance from its centre) this is Euclid's only way of comparing lengths. Notice what it does not grant: carrying a distance to a different centre. That is proved, in I.2.",
    links: { algebra: "The circle centre (a, b) radius r is (x − a)² + (y − b)² = r². Every compass crossing solves a quadratic." },
  },
  {
    id: "post4", group: "The postulates", euclid: "I.Post.4", axiom: "Postulate 4", title: "Postulate 4: all right angles are equal",
    task: "Construct the perpendicular to AB at C and the perpendicular at D. Then measure both angles with the protractor.",
    givens: ["point A at 10 50", "point B at 90 50", "line A B", "point C on line A B 0.3", "point D on line A B 0.7"],
    goal: (c) => {
      const [A, B, C, D] = ["A", "B", "C", "D"].map(c.P);
      const perp = (X: XY) => c.lines.some((L) => lineDist(X, L) < 1e-6 && perpendicular(L, { p: A, q: B }));
      return perp(C) && perp(D);
    },
    solution: ["point E on line A B 0.2", "circle C E", "meet circle C E / line A B as F right", "circle E F", "circle F E", "meet circle E F / circle F E as G upper", "line C G",
               "point H on line A B 0.8", "circle D H", "meet circle D H / line A B as I left", "circle H I", "circle I H", "meet circle H I / circle I H as J upper", "line D J"],
    classic: 8,
    hints: ["Build each one as in I.11: two points equally far either side, then two circles.", "Then pick the protractor and measure the angle at C and the angle at D."],
    why: "Postulate 4: \"all right angles are equal to one another\". Euclid defines a right angle locally, as one of two equal angles side by side (Definition 10), so nothing yet says a right angle at C matches a right angle at D. The postulate makes space the same everywhere: it is what lets a single protractor, or the number 90°, mean anything. Hilbert later proved it from his other axioms.",
  },
  {
    id: "post5", prove: "I.32", group: "The postulates", euclid: "I.Post.5", axiom: "Postulate 5", title: "Postulate 5: the parallel postulate",
    task: "The transversal PR crosses two lines. Measure the two inside angles on the right (at P and at R). They add up to less than two right angles, so the postulate says the lines meet on that side. Mark where.",
    givens: ["point P at 20 55", "point S at 80 40", "line P S", "point R at 20 20", "point T at 80 35", "line R T", "segment P R"],
    goal: (c) => {
      const [P, S, R, T] = ["P", "S", "R", "T"].map(c.P);
      return c.pts.some((x) => lineDist(x, { p: P, q: S }) < 1e-6 && lineDist(x, { p: R, q: T }) < 1e-6);
    },
    solution: ["meet line P S / line R T as X"], classic: 0,
    hints: ["Protractor: S, P, R gives the angle at P; P, R, T gives the angle at R.", "Their crossing is marked like any other: choose it under Crossings, or say “meet line P S / line R T”."],
    why: "Postulate 5: if a line falling on two lines makes the inside angles on one side less than two right angles, the two lines, produced, meet on that side. It is long and unlike the others, and for 2,000 years people tried to prove it from them. In the 1820s Lobachevsky and Bolyai showed it can't be: drop it and you get hyperbolic geometry, as consistent as Euclid's, where a triangle's angles add to less than 180°. Its everyday form is Playfair's axiom: through a point off a line there is exactly one parallel (see I.31).",
    links: {
      more: "Wiggle the givens and watch the crossing slide away as the angle sum nears 180°: at exactly 180° the lines are parallel and never meet. Einstein's general relativity uses curved, non-Euclidean geometry.",
      algebra: "Two lines y = m₁x + c₁ and y = m₂x + c₂ meet unless m₁ = m₂. Equal slopes are the coordinate version of the angle sum being exactly 180°.",
    },
    jiggle: 0.1,
  },
  {
    id: "cn2", group: "The postulates", euclid: "I.CN.2", axiom: "Common notion 2", title: "Equals added to equals",
    task: "On the ray from E, mark G so that EG equals AB and CD put end to end.",
    givens: ["point A at 10 10", "point B at 35 10", "segment A B", "point C at 10 20", "point D at 30 20", "segment C D", "point E at 15 50", "point F at 90 50", "ray E F"],
    grant: ["carry"], jiggle: 0.1,
    goal: (c) => {
      const [A, B, C, D, E, F] = ["A", "B", "C", "D", "E", "F"].map(c.P);
      return c.pts.some((G) => onRay(E, F, G) && eq(dist(E, G), dist(A, B) + dist(C, D)));
    },
    solution: ["circle E radius A B", "meet circle E radius A B / ray E F as H", "circle H radius C D", "meet circle H radius C D / ray E F as G right"],
    classic: 2,
    hints: ["The carrying compass is lent to you here (Euclid would use I.2). Lay off AB from E, then CD from where it ends."],
    why: "Common notion 2: \"if equals are added to equals, the wholes are equal\". The common notions are not about geometry at all but about equality and size, which is why Euclid calls them common: they hold for lengths, areas, numbers, anything. The other four: things equal to the same thing are equal (used in I.1); equals subtracted from equals leave equals (I.2, I.3); things that coincide are equal (superposition, I.4); the whole is greater than the part (next).",
    links: { algebra: "This is the rule a = b and c = d ⇒ a + c = b + d, which you use every time you add the same thing to both sides of an equation." },
  },
  {
    id: "cn5", group: "The postulates", euclid: "I.CN.5", axiom: "Common notion 5", title: "The whole is greater than the part",
    task: "Measure the whole segment AB and its part AE with the ruler.",
    givens: ["point A at 15 50", "point B at 85 50", "segment A B", "point E on segment A B 0.6"],
    tools: ["point", "ruler"],
    goal: (c) => measuredBoth(c, ["A", "B"], ["A", "E"]),
    solution: ["measure A B", "measure A E"], classic: 0,
    hints: ["Ruler: A then B; then A then E."],
    why: "Common notion 5: \"the whole is greater than the part\". Euclid leans on it for proofs by contradiction (I.6, I.7). It is true of lengths, but not of how many points there are: project AB from a point above it onto AE and every point of the whole is matched with exactly one point of the part. Galileo noticed the puzzle; Cantor turned it into the mathematics of infinite sets, where a set is infinite exactly when it can match a part of itself.",
  },
  {
    id: "sas", group: "The postulates", euclid: "I.4", axiom: "Hilbert's congruence axiom", title: "Side-angle-side, an axiom after all",
    task: "On the ray from D, build triangle DEF with DE = AB, DF = AC and angle EDF equal to angle BAC.",
    givens: ["point A at 12 55", "point B at 40 58", "point C at 22 30", "segment A B", "segment B C", "segment C A", "point D at 55 60", "point G at 95 55", "ray D G"],
    grant: ["carry"], jiggle: 0.1,
    goal: (c) => {
      const [A, B, C, D, G] = ["A", "B", "C", "D", "G"].map(c.P);
      return c.pts.some((E) => onRay(D, G, E) && eq(dist(D, E), dist(A, B)) && c.pts.some((F) =>
        eq(dist(D, F), dist(A, C)) && eq(angleAt(E, D, F), angleAt(B, A, C)) && c.drawn(D, F) && c.drawn(E, F)));
    },
    solution: ["circle D radius A B", "meet circle D radius A B / ray D G as E", "circle D radius A C", "circle E radius B C", "meet circle D radius A C / circle E radius B C as F upper", "segment D F", "segment E F"],
    classic: 5,
    hints: ["Lay off AB along the ray to get E.", "F is AC from D. Where else does the copied triangle tell you F must be?"],
    why: "Euclid's I.4 proves SAS by picking up one triangle and laying it on the other (\"superposition\", common notion 4). But none of his postulates allows moving a figure, and critics from Peletier (1557) to Russell objected. Hilbert's answer (1899) was to stop proving it: a form of SAS is one of his axioms of congruence. In the room you built the copy from three lengths instead, which already relies on the compass.",
    links: { more: "Which facts to take as axioms is a choice. Different choices give the same geometry, the way different coordinate systems describe the same plane." },
  },
  {
    id: "pasch", group: "The postulates", axiom: "Pasch's axiom", title: "A line that enters a triangle must leave it",
    task: "Draw the line through P (on side AB) and Q, and mark where it leaves the triangle.",
    givens: ["point A at 15 60", "point B at 75 60", "point C at 40 15", "segment A B", "segment B C", "segment C A", "point P on segment A B 0.4", "point Q at 90 20"],
    goal: (c) => {
      const [A, B, C, P] = ["A", "B", "C", "P"].map(c.P);
      return c.pts.some((X) => far(X, P) && far(X, A) && far(X, B) && far(X, C) && (between(B, C, X) || between(C, A, X)) && c.drawn(P, X));
    },
    solution: ["line P Q", "meet line P Q / segment B C as X"], classic: 1,
    hints: ["Straightedge: line through P and Q. Then mark the crossing with a side."],
    why: "Obvious from the picture, and that is the trouble: Euclid used it without stating it. Moritz Pasch (1882) showed it can't be proved from Euclid's postulates and made it an axiom about order (\"betweenness\"). Without it you can't even prove that the bisector of an angle of a triangle meets the opposite side.",
    links: { more: "Pasch's insight, that proofs must not borrow from pictures, started the modern habit of fully explicit axioms, which computers now check." },
  },
  {
    id: "continuity", group: "The postulates", axiom: "Continuity (Dedekind)", title: "When must two circles cross?", impossible: true,
    task: "Build a triangle with a corner at D whose sides equal PQ, RS and TU. Try it: the circles never meet.",
    givens: ["point P at 10 8", "point Q at 20 8", "segment P Q", "point R at 10 16", "point S at 22 16", "segment R S",
             "point T at 10 24", "point U at 45 24", "segment T U", "point D at 30 55", "point E at 90 55", "ray D E"],
    goal: NOT_POSSIBLE, solution: [], classic: 0,
    hints: ["Lay TU along the ray, then draw circles for the other two sides at each end."],
    why: "Two sides together must be longer than the third (I.20, the triangle inequality); here 1 + 1.2 < 3.5, so the circles miss. But even when the lengths are right, nothing in Euclid's postulates says the circles actually cross: I.1 has this gap. The fix is an axiom of continuity (Dedekind, 1872; in Hilbert's list): a line or circle has no holes, so a circle that passes from inside another to outside must cross it. With only rational points, the circles of I.1 would pass through each other without meeting.",
    links: { calculus: "The same completeness of the real numbers is what makes the intermediate value theorem true: a continuous function that changes sign must cross zero." },
  },
  {
    id: "ruler", group: "The postulates", axiom: "The ruler postulate", title: "The ruler postulate",
    task: "With the ruler, mark the point P on the ray AB exactly 3 units from A.",
    givens: ["point A at 15 50", "point B at 85 50", "ray A B"],
    tools: ["point", "straightedge", "ruler", "mark"], grant: ["mark"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.pts.some((x) => onRay(A, B, x) && eq(dist(A, x), 30));
    },
    solution: ["mark P at 3 from A toward B"], classic: 0,
    hints: ["Choose “Ruler & protractor marks”, set the length to 3, then choose A and B."],
    why: "Euclid never measures: lengths are compared, never numbered. In 1932 G. D. Birkhoff built geometry the other way, starting from real numbers. His ruler postulate says the points of a line can be numbered so that distance is the difference of the numbers. School geometry (SMSG, 1960s) took it up, which is why textbooks begin with rulers and protractors. Same theorems, different foundations: Euclid's version shows what you can do without numbers; Birkhoff's says real numbers are built into the line.",
    links: { algebra: "The ruler postulate is the number line, and two of them at right angles make coordinates. Analytic geometry is geometry built on this postulate." },
  },
  {
    id: "protractor", group: "The postulates", axiom: "The protractor postulate", title: "The protractor postulate",
    task: "With the protractor, draw the ray AC so that angle BAC is exactly 50°.",
    givens: ["point A at 20 55", "point B at 85 55", "ray A B"],
    tools: ["point", "straightedge", "protractor", "mark"], grant: ["mark"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.pts.some((x) => far(x, A) && c.drawn(A, x) && eq(angleAt(B, A, x), 50));
    },
    solution: ["turn C at A from B by 50 length 3", "ray A C"], classic: 1,
    hints: ["Choose “Ruler & protractor marks”, pick angle, set 50 degrees, choose A then B. Then draw the ray from A."],
    why: "Birkhoff's protractor postulate: the rays from a point can be numbered from 0 to 180 on each side of a line, so that angles are differences of numbers. With it, a 50° angle is one move. With Euclid's tools a 50° angle can't be constructed at all (cos 50° isn't built from square roots); a 45° or 60° angle can. Postulates decide what counts as a legal step.",
    links: { more: "The protractor postulate makes angle measure additive: angles side by side add their degrees, which Euclid had to prove piece by piece." },
  },

  // ── Euclid's first constructions ─────────────────────────────────────────
  {
    id: "i1", prove: "I.1", group: GROUPS[1], euclid: "I.1", title: "An equilateral triangle",
    task: "On the segment AB, build a triangle with all three sides equal, using only a straightedge and a compass.",
    givens: ["point A at 35 45", "point B at 65 45", "segment A B"],
    tools: ["point", "straightedge", "compass"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.pts.some((x) => far(x, A) && far(x, B) && eq(dist(x, A), dist(A, B)) && eq(dist(x, B), dist(A, B)) && c.drawn(x, A) && c.drawn(x, B));
    },
    solution: ["circle A B", "circle B A", "meet circle A B / circle B A as C upper", "segment C A", "segment C B"],
    classic: 4,
    hints: [
      "Every point on a circle centred at A through B is exactly AB away from A.",
      "You want a point that is AB from A and also AB from B. Which two circles hold all such points?",
      "Draw both circles; where they cross is your third corner. Join it to A and B.",
    ],
    why: "C lies on the circle centred A through B, so CA = AB (definition of a circle, Def. 15). C also lies on the circle centred B through A, so CB = BA. Things equal to the same thing are equal to each other (Common Notion 1), so CA = CB = AB. Euclid's very first proposition, and its first gap: nothing in the postulates says the two circles must cross. Mathematicians fixed that 2,200 years later with continuity axioms.",
    links: {
      algebra: "Put A = (0, 0) and B = (1, 0). The corner C solves x² + y² = 1 and (x − 1)² + y² = 1, so x = ½ and y = √3⁄2: the compass has just built your first irrational length, √3.",
      more: "The two circles are Euclid's way of solving two equations at once: every compass crossing is a pair of simultaneous quadratics.",
    },
  },
  {
    id: "i2", group: GROUPS[1], euclid: "I.2", title: "Carry a length with a collapsing compass",
    task: "At the point A, place a segment equal to BC. Your compass collapses when lifted, so you can't just copy the width.",
    givens: ["point A at 25 40", "point B at 55 30", "point C at 70 50", "segment B C"],
    tools: ["point", "straightedge", "compass"],
    goal: (c) => {
      const [A, B, C] = [c.P("A"), c.P("B"), c.P("C")];
      return c.pts.some((x) => far(x, A) && eq(dist(A, x), dist(B, C)) && c.drawn(A, x));
    },
    solution: [
      "circle A B", "circle B A", "meet circle A B / circle B A as D upper",
      "ray D A", "ray D B",
      "circle B C", "meet circle B C / ray D B as G near 74 47",
      "circle D G", "meet circle D G / ray D A as L near 20 64",
      "segment A L",
    ],
    classic: 7,
    hints: [
      "First build an equilateral triangle DAB on AB (that's I.1).",
      "Extend DA and DB beyond A and B. The circle centred B through C cuts DB extended at G, so BG = BC.",
      "Now DG = DB + BC. The circle centred D through G cuts DA extended at L, so DL = DG. Take away the equal sides DA and DB.",
    ],
    why: "DL = DG (same circle) and DA = DB (equilateral triangle). Subtract equals from equals (Common Notion 3): AL = BG. And BG = BC (same circle), so AL = BC. This is why the room's carrying compass is legal: Euclid proves, once, that a collapsing compass can do everything a rigid one can.",
    links: { more: "A proof that a weaker tool is as strong as a stronger one. Mathematicians still do this: showing two systems of axioms prove the same things." },
    earns: "carry",
  },
  {
    id: "i3", group: GROUPS[1], euclid: "I.3", title: "Cut off the lesser from the greater",
    task: "Mark the point E on AB so that AE equals CD.",
    givens: ["point A at 20 50", "point B at 80 50", "segment A B", "point C at 30 20", "point D at 55 15", "segment C D"],
    goal: (c) => {
      const [A, B, C, D] = [c.P("A"), c.P("B"), c.P("C"), c.P("D")];
      return c.pts.some((x) => far(x, A) && between(A, B, x) && eq(dist(A, x), dist(C, D)));
    },
    solution: ["circle A radius C D", "meet circle A radius C D / segment A B as E"],
    classic: 1,
    hints: ["You have the carrying compass now (from I.2): set it to CD and put its point on A."],
    why: "With I.2 in hand, the circle centred A with radius CD exists; every point on it is CD from A. Where it crosses AB is the point E with AE = CD. Euclid uses I.2 to draw exactly this circle.",
    links: { algebra: "Subtraction of lengths: AB − CD = EB. With addition (extend instead of cut), lengths already make a little arithmetic." },
  },
  {
    id: "i9", prove: "I.9", uses: ["I.8"], group: GROUPS[1], euclid: "I.9", title: "Bisect an angle",
    task: "Draw the line that cuts angle BAC exactly in half.",
    givens: ["point A at 25 55", "point B at 80 55", "point C at 70 15", "ray A B", "ray A C"],
    goal: (c) => {
      const [A, B, C] = [c.P("A"), c.P("B"), c.P("C")];
      const whole = angleAt(B, A, C);
      return c.pts.some((x) => far(x, A) && c.drawn(A, x) && eq(angleAt(B, A, x), angleAt(x, A, C)) && eq(2 * angleAt(B, A, x), whole));
    },
    solution: ["circle A B", "meet circle A B / ray A C as D", "circle B D", "circle D B", "meet circle B D / circle D B as E near 41 49", "ray A E"],
    classic: 4,
    hints: [
      "Mark two points, one on each arm, the same distance from A.",
      "On the segment joining them, build an equilateral triangle (I.1).",
      "Join A to the triangle's far corner.",
    ],
    why: "AB = AD (same circle), EB = ED (equilateral triangle) and AE is shared, so triangles ABE and ADE have all three sides equal. By I.8 (side-side-side) their angles at A are equal: AE bisects the angle.",
    links: { more: "Bisect again and again and you can split an angle into 2, 4, 8, … equal parts. Into 3? See the impossible problems." },
    earns: "bisector",
  },
  {
    id: "i10", prove: "I.10", group: GROUPS[1], euclid: "I.10", title: "Bisect a segment",
    task: "Find the midpoint M of AB, exactly.",
    givens: ["point A at 35 40", "point B at 65 40", "segment A B"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.pts.some((x) => between(A, B, x) && eq(dist(A, x), dist(x, B)));
    },
    solution: ["circle A B", "circle B A", "meet circle A B / circle B A as C upper", "meet circle A B / circle B A as D lower", "segment C D", "meet segment C D / segment A B as M"],
    classic: 3,
    hints: ["The two circles of I.1 cross twice, once on each side of AB.", "Join the two crossings. Where does that line cut AB?"],
    why: "C and D are each equidistant from A and B, so the line CD is the set of all such points: the perpendicular bisector. Euclid does it with I.1 and I.9 (bisect the angle at the apex of an equilateral triangle); the two-circle version is shorter and proved by the same SSS argument.",
    links: { algebra: "The midpoint is the average: M = (A + B) / 2. Averages, centres of mass and the centroid all start here." },
    earns: "mid",
  },
  {
    id: "i11", group: GROUPS[1], euclid: "I.11", title: "Perpendicular at a point on a line",
    task: "At the point C on line AB, draw the line at right angles to AB.",
    givens: ["point A at 15 45", "point B at 85 45", "line A B", "point C on line A B 0.43"],
    goal: (c) => {
      const [A, B, C] = [c.P("A"), c.P("B"), c.P("C")];
      return c.lines.some((L) => lineDist(C, L) < 1e-6 && perpendicular(L, { p: A, q: B }));
    },
    solution: ["point D on line A B 0.25", "circle C D", "meet circle C D / line A B as E right", "circle D E", "circle E D", "meet circle D E / circle E D as F upper", "line C F"],
    classic: 4,
    hints: ["Mark two points on the line, equally far from C on either side.", "Now C is the midpoint of DE. What did I.10 draw through a midpoint?"],
    why: "CD = CE, and F is equidistant from D and E, so triangles DCF and ECF have three equal sides (I.8) and the angles at C are equal. Equal adjacent angles on a straight line are right angles (Definition 10).",
    earns: "perp",
  },
  {
    id: "i12", group: GROUPS[1], euclid: "I.12", title: "Drop a perpendicular",
    task: "From the point C, off the line AB, draw the line through C at right angles to AB.",
    givens: ["point A at 15 55", "point B at 85 55", "line A B", "point C at 45 20"],
    goal: (c) => {
      const [A, B, C] = [c.P("A"), c.P("B"), c.P("C")];
      return c.lines.some((L) => lineDist(C, L) < 1e-6 && perpendicular(L, { p: A, q: B }));
    },
    solution: ["circle A C", "circle B C", "meet circle A C / circle B C as D lower", "line C D"],
    classic: 3,
    hints: ["Euclid takes a point on the far side and a circle through it. There's a quicker way using A and B themselves.", "Circles centred at A and B through C cross again at C's mirror image."],
    why: "Both circles pass through C, and the figure is symmetric about AB, so they also pass through C's reflection D. A and B are each equidistant from C and D, so AB is the perpendicular bisector of CD: CD is at right angles to AB. Three moves; Euclid's own version takes four.",
    earns: "perp",
  },
  {
    id: "i31", prove: "I.27", uses: ["I.27", "I.29"], group: GROUPS[1], euclid: "I.31", title: "A parallel through a point",
    task: "Through C, draw the line parallel to AB.",
    givens: ["point A at 15 50", "point B at 85 50", "line A B", "point C at 40 20"],
    goal: (c) => {
      const [A, B, C] = [c.P("A"), c.P("B"), c.P("C")];
      return c.lines.some((L) => lineDist(C, L) < 1e-6 && parallel(L, { p: A, q: B }));
    },
    solution: ["point D on line A B 0.4", "circle D C", "meet circle D C / line A B as E right", "circle E radius D C", "circle C radius D C", "meet circle E radius D C / circle C radius D C as F upper", "line C F"],
    classic: 4,
    hints: ["A rhombus has opposite sides parallel. Can you make one with corners C, D and E on the line?", "Make all four sides equal to DC."],
    why: "DCFE has four equal sides, so it is a rhombus; its diagonal splits it into two triangles congruent by SSS, which gives equal alternate angles, and equal alternate angles make lines parallel (I.27). Euclid's I.31 copies an angle instead. Either way, the uniqueness of this parallel is the fifth postulate in disguise (Playfair's axiom).",
    links: { more: "Drop the fifth postulate and you get geometries with many parallels or none: hyperbolic and spherical geometry, which Einstein's gravity uses." },
    earns: "parallel",
  },
  {
    id: "i46", prove: "I.47", uses: ["I.11", "I.31"], group: GROUPS[1], euclid: "I.46", title: "A square on a segment",
    task: "Build the square ABCD on the side AB.",
    givens: ["point A at 35 55", "point B at 65 55", "segment A B"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.pts.some((D) => far(D, A) && eq(dist(A, D), dist(A, B)) && eq(angleAt(B, A, D), 90) && c.drawn(D, A) && c.pts.some((C) =>
        same(C, [B[0] + D[0] - A[0], B[1] + D[1] - A[1]]) && c.drawn(B, C) && c.drawn(C, D)));
    },
    solution: ["perpendicular through A to A B", "circle A B", "meet perpendicular A A B / circle A B as D upper", "perpendicular through B to A B", "circle B A", "meet perpendicular B A B / circle B A as C upper", "segment C D"],
    classic: 5,
    hints: ["Use your perpendicular tool at both ends.", "Make the new sides equal to AB with circles."],
    why: "Two right angles at A and B, two sides equal to AB, so the figure has four right angles and four equal sides (Euclid uses the parallel postulate through I.29 and I.34). I.46 exists to set up I.47, Pythagoras, which is about squares on the sides.",
    links: { algebra: "The area of a square of side a is a²: that's why we say \"a squared\". Euclid's algebra was literally about squares and rectangles." },
  },

  // ── Congruence and similarity ────────────────────────────────────────────
  {
    id: "i22", group: GROUPS[2], euclid: "I.22", title: "A triangle from three lengths",
    task: "Build a triangle with a corner at D whose sides equal the three segments PQ, RS and TU.",
    givens: ["point P at 10 8", "point Q at 35 8", "segment P Q", "point R at 10 16", "point S at 40 16", "segment R S",
             "point T at 10 24", "point U at 45 24", "segment T U", "point D at 30 55", "point E at 90 55", "ray D E"],
    jiggle: 0.06,
    goal: (c) => {
      const want = [dist(c.P("P"), c.P("Q")), dist(c.P("R"), c.P("S")), dist(c.P("T"), c.P("U"))].sort((a, b) => a - b);
      const D = c.P("D");
      return c.pts.some((X) => far(X, D) && c.drawn(D, X) && c.pts.some((Y) => far(Y, D) && far(Y, X) && c.drawn(D, Y) && c.drawn(X, Y) &&
        [dist(D, X), dist(D, Y), dist(X, Y)].sort((a, b) => a - b).every((v, k) => eq(v, want[k]))));
    },
    solution: ["circle D radius T U", "meet circle D radius T U / ray D E as X", "circle D radius R S", "circle X radius P Q", "meet circle D radius R S / circle X radius P Q as Y upper", "segment D X", "segment D Y", "segment X Y"],
    classic: 6,
    hints: ["Lay the longest length along the ray from D.", "The third corner is a set distance from both ends: two circles."],
    why: "Every side equals its given segment by the definition of a circle. Euclid adds a condition: any two lengths must together exceed the third (I.20), or the circles never meet. Try it with lengths that fail and watch the circles miss.",
    links: { algebra: "The triangle inequality |a − b| < c < a + b is exactly the condition for two circles to cross. It reappears as the rule for distances everywhere in mathematics." },
  },
  {
    id: "sss", uses: ["I.22"], group: GROUPS[2], euclid: "I.8", title: "Why side-side-side decides a triangle",
    task: "Copy triangle ABC onto DE: find F so that DEF has the same three sides as ABC.",
    givens: ["point A at 15 55", "point B at 40 55", "point C at 25 30", "segment A B", "segment B C", "segment C A",
             "point D at 55 60", "point E shift D A B", "segment D E"],
    goal: (c) => {
      const [A, B, C, D, E] = ["A", "B", "C", "D", "E"].map(c.P);
      return c.pts.some((F) => eq(dist(D, F), dist(A, C)) && eq(dist(E, F), dist(B, C)) && c.drawn(D, F) && c.drawn(E, F));
    },
    solution: ["circle D radius A C", "circle E radius B C", "meet circle D radius A C / circle E radius B C as F upper", "segment D F", "segment E F"],
    classic: 4,
    hints: ["F must be AC from D and BC from E."],
    why: "Two circles meet in at most two points, mirror images across DE. So three sides leave no freedom: the triangle is fixed up to reflection. That is the whole content of the SSS test (I.8). Compare with the next problem, where two sides and an angle do leave freedom.",
    links: { more: "Rigidity: a triangle of rods can't flex, a square can. That's why bridges and cranes are made of triangles." },
  },
  {
    id: "ssa", group: GROUPS[2], title: "Why side-side-angle fails",
    task: "With the angle at A and the side AC fixed, find two different points X and Y on the ray AB with CX and CY both equal to PQ. Two different triangles, same SSA.",
    givens: ["point A at 12 55", "point B at 90 55", "ray A B", "point C at 55 25", "segment A C", "point P at 10 12", "point Q at 45 12", "segment P Q"],
    jiggle: 0.04,
    goal: (c) => {
      const [A, B, C, P, Q] = ["A", "B", "C", "P", "Q"].map(c.P);
      const a = dist(P, Q);
      const hits = c.pts.filter((x) => onRay(A, B, x) && eq(dist(C, x), a) && c.drawn(C, x));
      return hits.length >= 2 && far(hits[0], hits[hits.length - 1]);
    },
    solution: ["circle C radius P Q", "meet circle C radius P Q / ray A B as X left", "meet circle C radius P Q / ray A B as Y right", "segment C X", "segment C Y"],
    classic: 3,
    hints: ["The third side swings from C like a pendulum: a circle.", "That circle cuts the ray twice."],
    why: "Triangles ACX and ACY share angle A, side AC and a side of length PQ opposite A, yet one is obtuse and one is acute. A line meets a circle in two points, so SSA is ambiguous. SAS (I.4) and ASA (I.26) are not: in each, the last corner is pinned by a line crossing a line, which happens at most once.",
    links: { algebra: "The ambiguous case is a quadratic with two roots: the law of cosines gives a quadratic in the unknown side." },
  },
  {
    id: "vi2", uses: ["VI.4", "I.29"], group: GROUPS[2], euclid: "VI.2", title: "A similar triangle",
    task: "Find E on AC so that DE is parallel to BC. Triangle ADE is then similar to ABC.",
    givens: ["point A at 15 60", "point B at 85 60", "point C at 40 15", "segment A B", "segment B C", "segment C A", "point D on segment A B 0.55"],
    goal: (c) => {
      const [A, B, C, D] = ["A", "B", "C", "D"].map(c.P);
      return c.pts.some((E) => far(E, A) && between(A, C, E) && c.lines.some((L) => lineDist(D, L) < 1e-6 && lineDist(E, L) < 1e-6 && parallel(L, { p: B, q: C })));
    },
    solution: ["parallel through D to B C", "meet parallel D B C / segment C A as E"],
    classic: 1,
    hints: ["You have earned the parallel tool. Use it through D."],
    why: "A line parallel to one side cuts the other two in the same ratio (VI.2): AD/AB = AE/AC. The triangles have equal angles (corresponding angles, I.29), and equal angles force proportional sides (VI.4). That's AA similarity.",
    links: {
      algebra: "Equal ratios are fractions: this one picture is how the next problems multiply and divide lengths.",
      calculus: "The slope of a line is the same ratio wherever you measure it, because the little triangles are similar. A derivative is that ratio for a curve, on triangles that shrink to a point.",
    },
  },
  {
    id: "vi9", uses: ["VI.2", "I.31"], group: GROUPS[2], euclid: "VI.9", title: "Divide a segment into three equal parts",
    task: "Mark P and Q on AB so that AP = PQ = QB.",
    givens: ["point A at 15 50", "point B at 85 50", "segment A B", "point C at 30 35", "ray A C"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      const L = dist(A, B);
      const on = c.pts.filter((x) => between(A, B, x));
      return on.some((x) => eq(dist(A, x), L / 3)) && on.some((x) => eq(dist(A, x), (2 * L) / 3));
    },
    solution: ["circle C A", "meet circle C A / ray A C as D", "circle D C", "meet circle D C / ray A C as E near 60 5",
               "segment E B", "parallel through D to E B", "meet parallel D E B / segment A B as Q", "parallel through C to E B", "meet parallel C E B / segment A B as P"],
    classic: 5,
    hints: ["Step off three equal lengths along the ray AC with the compass.", "Join the last step to B, then draw parallels through the other steps."],
    why: "The parallels cut AB in the same ratio as they cut the ray (VI.2), and the ray was cut into equal thirds. Folding paper into thirds is hard; this is exact.",
    links: { algebra: "Division by a whole number, by construction. Any fraction m/n of a length is now constructible." },
  },

  // ── Circles ──────────────────────────────────────────────────────────────
  {
    id: "iii1", uses: ["I.10"], group: GROUPS[3], euclid: "III.1", title: "Find the centre of a circle",
    task: "Someone drew a circle and lost its centre. Find it.",
    givens: ["point O at 50 35", "point K at 72 40", "circle O K", "call circle O K the circle", "hide O K"],
    goal: (c) => c.pts.some((x) => same(x, c.P("O"))),
    solution: ["point P on the circle 3.5", "point Q on the circle 5", "point R on the circle 0.8", "midpoint M of P Q", "perpendicular through M to P Q", "midpoint N of Q R", "perpendicular through N to Q R", "meet perpendicular M P Q / perpendicular N Q R as C"],
    classic: 4,
    hints: ["Take any three points on the circle.", "The centre is equally far from all of them. Where are the points equally far from two of them?"],
    why: "The centre is equidistant from P and Q, so it lies on the perpendicular bisector of the chord PQ; likewise for QR. Two lines meet in one point (they aren't parallel, because P, Q, R aren't in a line).",
    links: { more: "Engineers find the centre of a broken wheel or a round archaeological sherd exactly this way." },
  },
  {
    id: "iv5", uses: ["I.10", "I.11"], group: GROUPS[3], euclid: "IV.5", title: "The circle through three points",
    task: "Draw the circle that passes through all three corners of triangle ABC.",
    givens: ["point A at 20 55", "point B at 75 50", "point C at 40 20", "segment A B", "segment B C", "segment C A"],
    goal: (c) => {
      const [A, B, C] = ["A", "B", "C"].map(c.P);
      return c.circles.some((k) => eq(dist(k.c, A), k.r) && eq(dist(k.c, B), k.r) && eq(dist(k.c, C), k.r));
    },
    solution: ["midpoint M of A B", "perpendicular through M to A B", "midpoint N of B C", "perpendicular through N to B C", "meet perpendicular M A B / perpendicular N B C as O", "circle O A"],
    classic: 5,
    hints: ["It's the last problem again: the centre is equidistant from A, B and C."],
    why: "The perpendicular bisectors of AB and BC meet at a point equally far from all three corners. The third bisector passes through it too, which is a theorem in its own right: the three bisectors are concurrent.",
    links: { more: "GPS works the same way in three dimensions: your position is the point at known distances from several satellites." },
  },
  {
    id: "iv4", uses: ["I.9", "I.12", "I.26"], group: GROUPS[3], euclid: "IV.4", title: "The circle inside a triangle",
    task: "Draw the circle inside triangle ABC that touches all three sides.",
    givens: ["point A at 15 60", "point B at 85 60", "point C at 45 15", "segment A B", "segment B C", "segment C A"],
    goal: (c) => {
      const [A, B, C] = ["A", "B", "C"].map(c.P);
      const [a, b, cc] = [dist(B, C), dist(C, A), dist(A, B)], s = a + b + cc;
      const I: XY = [(a * A[0] + b * B[0] + cc * C[0]) / s, (a * A[1] + b * B[1] + cc * C[1]) / s];
      const r = lineDist(I, { p: A, q: B });
      return c.circles.some((k) => same(k.c, I) && eq(k.r, r));
    },
    solution: ["bisector at A of B C", "bisector at B of A C", "meet bisector A B C / bisector B A C as I", "perpendicular through I to A B", "meet perpendicular I A B / segment A B as T", "circle I T"],
    classic: 4,
    hints: ["The centre is equally far from all three sides. Points equally far from two sides lie on an angle bisector.", "Once you have the centre, drop a perpendicular to a side to find the radius."],
    why: "Points on the bisector of angle A are equally far from AB and AC (two triangles congruent by AAS, I.26). The bisectors at A and B meet at a point equally far from all three sides; the perpendicular to a side gives that distance, the radius.",
    links: { algebra: "Area = r × s, where s is half the perimeter. Combined with Heron's formula, that gives r from the three sides alone." },
  },
  {
    id: "iii17", prove: "III.31", uses: ["III.31", "III.16"], group: GROUPS[3], euclid: "III.17", title: "A tangent from a point",
    task: "Draw a line through P that just touches the circle, meeting it at exactly one point.",
    givens: ["point O at 40 35", "point A at 60 35", "circle O A", "point P at 85 35"],
    goal: (c) => {
      const [O, A, P] = ["O", "A", "P"].map(c.P);
      return c.lines.some((L) => lineDist(P, L) < 1e-6 && eq(lineDist(O, L), dist(O, A)));
    },
    solution: ["midpoint M of O P", "circle M O", "meet circle M O / circle O A as T upper", "line P T"],
    classic: 3,
    hints: ["At the touching point T, the radius OT is at right angles to the tangent.", "Which points T see OP at a right angle? (III.31: the angle in a semicircle.)"],
    why: "T lies on the circle with diameter OP, so angle OTP is right (III.31). A line at right angles to a radius at its end touches the circle (III.16).",
    links: {
      algebra: "A line touches a circle when the quadratic for their crossing has a double root: discriminant zero.",
      calculus: "The tangent is the line the curve leans on at a point. Calculus finds it for any curve; for a circle, Euclid already could.",
    },
  },

  // ── Regular polygons ─────────────────────────────────────────────────────
  {
    id: "iv15", group: GROUPS[4], euclid: "IV.15", title: "A regular hexagon",
    task: "Inscribe a regular hexagon in the circle, all six sides drawn.",
    givens: ["point O at 50 35", "point A at 75 35", "circle O A"],
    goal: (c) => regularIn(c, c.P("O"), dist(c.P("O"), c.P("A")), 6),
    solution: ["circle A O", "meet circle A O / circle O A as B upper", "meet circle A O / circle O A as F lower", "circle B O", "meet circle B O / circle O A as C left", "circle C O",
               "meet circle C O / circle O A as D left", "circle D O", "meet circle D O / circle O A as E lower",
               "segment A B", "segment B C", "segment C D", "segment D E", "segment E F", "segment F A"],
    classic: 10,
    hints: ["The side of the hexagon equals the radius.", "Step the compass, set to the radius, around the circle."],
    why: "Each triangle O-A-B with OA = OB = AB is equilateral, so each central angle is 60°, and six of them go round exactly. The radius fits around its own circle six times: that is why there are 360 degrees, six times sixty, in the Babylonian base-60 system.",
  },
  {
    id: "iv6", uses: ["III.29"], group: GROUPS[4], euclid: "IV.6", title: "A square in a circle",
    task: "Inscribe a square in the circle, all four sides drawn.",
    givens: ["point O at 50 35", "point A at 75 35", "circle O A"],
    goal: (c) => regularIn(c, c.P("O"), dist(c.P("O"), c.P("A")), 4),
    solution: ["line A O", "meet line A O / circle O A as C left", "perpendicular through O to A O", "meet perpendicular O A O / circle O A as B upper", "meet perpendicular O A O / circle O A as D lower",
               "segment A B", "segment B C", "segment C D", "segment D A"],
    classic: 6,
    hints: ["Two diameters at right angles."],
    why: "Two perpendicular diameters cut the circle into four equal arcs; equal arcs have equal chords (III.29).",
    links: { algebra: "The side is r√2: the diagonal of a square again." },
  },
  {
    id: "iv2", group: GROUPS[4], euclid: "IV.2", title: "An equilateral triangle in a circle",
    task: "Inscribe an equilateral triangle in the circle, all three sides drawn.",
    givens: ["point O at 50 35", "point A at 75 35", "circle O A"],
    goal: (c) => regularIn(c, c.P("O"), dist(c.P("O"), c.P("A")), 3),
    solution: ["line A O", "meet line A O / circle O A as D left", "circle D O", "meet circle D O / circle O A as B upper", "meet circle D O / circle O A as C lower", "segment A B", "segment B C", "segment C A"],
    classic: 5,
    hints: ["Every other vertex of the hexagon.", "Opposite A, the radius circle at D marks two of them."],
    why: "B and C are hexagon vertices two steps from A in each direction, so the arcs AB, BC and CA are each 120°.",
  },
  {
    id: "iv11", group: GROUPS[4], euclid: "IV.11", title: "A regular pentagon (challenge)",
    task: "Inscribe a regular pentagon in the circle with A as one corner, all five sides drawn.",
    givens: ["point O at 50 38", "point A at 50 13", "circle O A"],
    goal: (c) => regularIn(c, c.P("O"), dist(c.P("O"), c.P("A")), 5),
    solution: ["perpendicular through O to O A", "meet perpendicular O O A / circle O A as Q right", "midpoint M of O Q", "circle M A",
               "meet circle M A / perpendicular O O A as N left", "circle A N", "meet circle A N / circle O A as B right", "meet circle A N / circle O A as E left",
               "circle B A", "meet circle B A / circle O A as C lower", "circle E A", "meet circle E A / circle O A as D lower",
               "segment A B", "segment B C", "segment C D", "segment D E", "segment E A"],
    classic: 11,
    hints: ["The side of the pentagon is the hypotenuse of a triangle with legs r and r(√5 − 1)/2.",
            "Draw the diameter at right angles to OA, take the midpoint M of one half, and swing the circle centre M through A down to the diameter.",
            "That crossing N gives AN, the side. Step it around."],
    why: "Euclid's own route (IV.10–11) goes through an isosceles triangle with base angles twice its apex angle (36°, 72°, 72°), built from the golden section (II.11). The side works out as r·√((5 − √5)/2): only square roots, so it is constructible.",
    links: { algebra: "cos 72° = (√5 − 1)/4. The golden ratio φ = (1 + √5)/2 is the ratio of a regular pentagon's diagonal to its side." },
  },

  // ── Algebra with a compass ───────────────────────────────────────────────
  {
    id: "mult", uses: ["VI.2", "VI.4"], group: GROUPS[5], euclid: "VI.12", title: "Multiply two lengths",
    task: "OU is one unit. OA = a and OB = b. Find X on the ray OY with OX = a × b.",
    givens: ["point O at 15 60", "point W at 95 60", "ray O W", "point Y at 70 10", "ray O Y",
             "point U on ray O W 0.1875", "point A on ray O W 0.4375", "point B on ray O Y 0.3"],
    goal: (c) => {
      const [O, U, A, B, Y] = ["O", "U", "A", "B", "Y"].map(c.P);
      return c.pts.some((X) => onRay(O, Y, X) && eq(dist(O, X) * dist(O, U), dist(O, A) * dist(O, B)));
    },
    solution: ["segment U B", "parallel through A to U B", "meet parallel A U B / ray O Y as X"],
    classic: 2,
    hints: ["Similar triangles: OU : OB = OA : OX.", "Join U to B, then draw the parallel through A."],
    why: "Triangles OUB and OAX are similar (VI.2), so OX/OB = OA/OU = a/1. Hence OX = a·b. Descartes opened La Géométrie (1637) with exactly this picture: choose a unit, and lengths become numbers you can multiply.",
    links: { algebra: "Swap roles (join A to B, parallel through U) and you divide: OX = b / a. With +, −, × and ÷ by construction, every rational expression in the givens is constructible." },
  },
  {
    id: "vi13", prove: "III.31", uses: ["III.31", "VI.8"], group: GROUPS[5], euclid: "VI.13", title: "A square root",
    task: "B splits AC into AB and BC. Construct the length √(AB × BC), as a segment from B. (If AB is one unit, that is √BC.)",
    givens: ["point A at 15 55", "point C at 85 55", "segment A C", "point B on segment A C 0.2"],
    goal: (c) => {
      const [A, B, C] = ["A", "B", "C"].map(c.P);
      return c.pts.some((H) => far(H, B) && c.drawn(B, H) && eq(dist(B, H) ** 2, dist(A, B) * dist(B, C)));
    },
    solution: ["midpoint M of A C", "circle M A", "perpendicular through B to A C", "meet perpendicular B A C / circle M A as H upper", "segment B H"],
    classic: 4,
    hints: ["Draw the circle with diameter AC.", "Go straight up from B to the circle."],
    why: "The angle AHC is right because it stands in a semicircle (III.31). The altitude BH splits the right triangle into two similar triangles (VI.8), so AB/BH = BH/BC, which says BH² = AB·BC: BH is the mean proportional.",
    links: { algebra: "With square roots added to +, −, ×, ÷, you can solve any quadratic equation by construction. And that is all a compass and straightedge can do, which is the key to the impossible problems." },
  },
  {
    id: "sqrt2", prove: "I.47", group: GROUPS[5], euclid: "I.47", title: "Build √2",
    task: "With AB as one unit, draw a segment of length √2.",
    givens: ["point A at 35 50", "point B at 60 50", "segment A B"],
    goal: (c) => {
      const L = dist(c.P("A"), c.P("B"));
      return c.pts.some((X) => c.pts.some((Y) => far(X, Y) && c.drawn(X, Y) && eq(dist(X, Y), Math.SQRT2 * L)));
    },
    solution: ["perpendicular through A to A B", "circle A B", "meet perpendicular A A B / circle A B as D upper", "segment B D"],
    classic: 3,
    hints: ["Pythagoras: 1² + 1² = ?"],
    why: "Triangle DAB has a right angle at A and two legs of one unit, so DB² = 1 + 1 = 2 (I.47). Legend says the Pythagoreans were shaken to find that this length is not a ratio of whole numbers.",
    links: { algebra: "Proof that √2 is irrational: if √2 = p/q in lowest terms, then p² = 2q², so p is even, so q is even. Contradiction." },
  },
  {
    id: "ii11", uses: ["I.47"], group: GROUPS[5], euclid: "II.11", title: "The golden section",
    task: "Find G on AB so that AB × GB = AG² (the larger part is the mean proportional of the whole and the smaller).",
    givens: ["point A at 20 55", "point B at 70 55", "segment A B"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.pts.some((G) => between(A, B, G) && far(G, A) && eq(dist(A, G) ** 2, dist(A, B) * dist(G, B)));
    },
    solution: ["midpoint M of A B", "perpendicular through B to A B", "circle B M", "meet perpendicular B A B / circle B M as C upper", "segment A C",
               "circle C B", "meet circle C B / segment A C as D", "circle A D", "meet circle A D / segment A B as G"],
    classic: 6,
    hints: ["Stand a segment of half AB upright at B, and join its top C to A.", "Take BC off AC (circle centred C), then swing what's left down onto AB."],
    why: "With AB = 1, AC = √5⁄2 by Pythagoras, so AD = AG = (√5 − 1)/2 ≈ 0.618, and (0.618)² = 1 × 0.382. Euclid's own construction (II.11) uses areas instead; it is the step that makes the pentagon possible.",
    links: { algebra: "AG = x solves x² + x − 1 = 0. The ratio AB/AG is the golden ratio φ ≈ 1.618, the limit of ratios of consecutive Fibonacci numbers." },
  },

  // ── Towards calculus ─────────────────────────────────────────────────────
  {
    id: "archimedes", group: GROUPS[6], title: "Archimedes doubles the sides",
    task: "AB is a side of the regular hexagon in the circle. Find M on the circle halfway between A and B and draw AM and MB: two sides of the 12-gon.",
    givens: ["point O at 50 40", "point A at 75 40", "circle O A", "circle A O", "meet circle O A / circle A O as B upper", "hide circle A O", "segment A B"],
    goal: (c) => {
      const [O, A, B] = ["O", "A", "B"].map(c.P);
      const r = dist(O, A);
      return c.pts.some((M) => eq(dist(O, M), r) && eq(dist(M, A), dist(M, B)) && dist(M, A) < dist(A, B) && c.drawn(A, M) && c.drawn(M, B));
    },
    solution: ["circle B O", "meet circle A O / circle B O as X", "line O X", "meet line O X / circle O A as M near 72 28", "segment A M", "segment M B"],
    classic: 4,
    hints: ["The point halfway round the arc is on the bisector of angle AOB.", "Circles through O centred at A and at B meet again on that bisector."],
    why: "OAXB is a rhombus, so OX bisects angle AOB and meets the arc at its midpoint. Doubling again and again gives the 24-gon, 48-gon, 96-gon: Archimedes stopped at 96 sides and proved 3 10⁄71 < π < 3 1⁄7.",
    links: {
      algebra: "In a circle of radius 1, if s is the side of the n-gon, the side of the 2n-gon is √(2 − √(4 − s²)). Only square roots: every step is constructible.",
      calculus: "Half-perimeters 3, 3.1058, 3.1326, 3.1394, 3.1410 … creep up on π but never reach it. A limit, 1,900 years before calculus named it; the method of exhaustion became the integral.",
    },
  },

  // ── Fewest tools ─────────────────────────────────────────────────────────
  {
    id: "mohr", group: GROUPS[7], title: "Double a segment with a compass alone",
    task: "No straightedge at all. Find the point C so that B is the midpoint of AC.",
    givens: ["point A at 30 40", "point B at 45 40"],
    tools: ["point", "compass"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      return c.pts.some((C) => between(A, C, B) && eq(dist(A, C), 2 * dist(A, B)));
    },
    solution: ["circle B A", "circle A B", "meet circle A B / circle B A as P upper", "circle P B", "meet circle P B / circle B A as Q", "circle Q B", "meet circle Q B / circle B A as C"],
    classic: 4,
    hints: ["The radius steps around its own circle six times (the hexagon).", "Three steps from A take you to the opposite end of the diameter."],
    why: "Three hexagon steps make 180°, so C is diametrically opposite A on the circle centred B. Mohr (1672) and Mascheroni (1797) proved that every point a straightedge and compass can find, a compass alone can find. The straightedge is a convenience, not a necessity.",
    links: { more: "Steiner showed the opposite trade too: a straightedge plus a single circle drawn once is enough." },
  },
  {
    id: "trisect90", uses: ["I.1"], group: GROUPS[7], title: "Trisect a right angle",
    task: "Split the right angle BAC into three equal angles of 30°.",
    givens: ["point A at 20 60", "point B at 65 60", "ray A B", "point C rot A B A", "ray A C"],
    goal: (c) => {
      const [A, B] = [c.P("A"), c.P("B")];
      const rays = c.pts.filter((x) => far(x, A) && c.drawn(A, x));
      return rays.some((x) => eq(angleAt(B, A, x), 30)) && rays.some((x) => eq(angleAt(B, A, x), 60));
    },
    solution: ["circle A B", "circle B A", "meet circle A B / circle B A as P upper", "ray A P", "circle C A", "meet circle C A / circle A B as Q right", "ray A Q"],
    classic: 5,
    hints: ["An equilateral triangle has 60° angles.", "Build one on AB and one on AC."],
    why: "60° and 30° come from equilateral triangles, so the right angle can be trisected. Some angles can be trisected; the impossible problem says not every angle can, using the same two tools.",
  },

  // ── The impossible ───────────────────────────────────────────────────────
  {
    id: "trisect", group: GROUPS[8], title: "Trisect any angle", impossible: true,
    task: "Split angle BAC (60°) into three equal parts. Try it, then read why no one ever will with these tools.",
    givens: ["point A at 20 60", "point B at 85 60", "ray A B", "circle A B", "circle B A", "meet circle A B / circle B A as C upper", "hide circle A B", "hide circle B A", "ray A C"],
    goal: NOT_POSSIBLE, solution: [], classic: 0,
    hints: ["Bisecting is easy. Trisecting looks as if it should be too."],
    why: "Every length you can construct comes from the givens by +, −, ×, ÷ and square roots: each new crossing solves at most a quadratic. To trisect 60° you need cos 20°, a root of 8x³ − 6x − 1 = 0, a cubic with no rational roots, whose roots cannot be written with square roots alone. Pierre Wantzel proved this in 1837, ending a 2,000-year search.",
    links: { more: "Archimedes trisected angles with a marked straightedge (neusis), and origami can do it too: they're stronger tools than Euclid's." },
  },
  {
    id: "cube", group: GROUPS[8], title: "Double the cube", impossible: true,
    task: "With AB as the edge of a cube, construct the edge of a cube with twice the volume (∛2 times AB).",
    givens: ["point A at 30 45", "point B at 55 45", "segment A B"],
    goal: NOT_POSSIBLE, solution: [], classic: 0,
    hints: ["Doubling a square was easy (√2). Doubling a cube needs ∛2."],
    why: "∛2 is a root of x³ − 2 = 0, which can't be factored over the rationals; a constructible number must lie in a tower of quadratic extensions, so its degree is a power of 2, but ∛2 has degree 3. The legend: the oracle at Delos demanded an altar twice the size.",
  },
  {
    id: "circle", group: GROUPS[8], title: "Square the circle", impossible: true,
    task: "Build a square with exactly the same area as the circle.",
    givens: ["point O at 50 35", "point A at 70 35", "circle O A"],
    goal: NOT_POSSIBLE, solution: [], classic: 0,
    hints: ["The square's side would have to be r√π."],
    why: "Lindemann proved in 1882 that π is transcendental: it is not a root of any polynomial with whole-number coefficients, let alone one built from square roots. So √π can't be constructed. \"Squaring the circle\" has meant attempting the impossible ever since.",
    links: { calculus: "π itself comes from a limit (see Archimedes' polygons). Constructions reach every step of that limit, but never the limit." },
  },
  {
    id: "heptagon", group: GROUPS[8], title: "The regular heptagon", impossible: true,
    task: "Inscribe a regular 7-sided polygon in the circle.",
    givens: ["point O at 50 35", "point A at 75 35", "circle O A"],
    goal: NOT_POSSIBLE, solution: [], classic: 0,
    hints: ["3, 4, 5, 6, 8, 10 and 12 sides are all possible. What's special about 7?"],
    why: "At 19, Gauss showed that a regular n-gon is constructible exactly when n is a power of 2 times distinct Fermat primes (3, 5, 17, 257, 65537). So the 17-gon is possible, which he asked to have carved on his tombstone, and the 7-gon is not: cos(2π/7) solves an irreducible cubic.",
  },
];

