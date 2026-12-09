// Every Compass Room problem: the givens don't already solve it, the reference
// construction does (under five different moves of the givens), and a point
// placed by eye fails. Run with: npm run test:room
import { build, ctx, apply } from "../src/roomCommands";
import { PROBLEMS } from "../src/roomProblems";
import { check, moves, solve } from "../src/construct";
let bad = 0;
for (const p of PROBLEMS) {
  const g = build(p.givens, { given: true });
  if (g.errors.length) { console.log("GIVENS", p.id, g.errors); bad++; continue; }
  const goal = (o: any, s: any) => p.goal(ctx(o, s));
  if (goal(g.objs, solve(g.objs))) { console.log("SOLVED BY GIVENS", p.id); bad++; }
  if (p.impossible) continue;
  const s = build(p.solution, { start: g.objs });
  if (s.errors.length) { console.log("SOLUTION", p.id, s.errors); bad++; continue; }
  const r = [1, 2, 3, 4, 5].map((seed) => check(s.objs, goal, { jiggle: p.jiggle ?? 0.2, seed })).find((x) => !x.ok) ?? { ok: true };
  const m = moves(s.objs);
  if (!r.ok || m !== p.classic) { console.log(p.id, "check", r, "moves", m, "classic", p.classic); bad++; }
}
// eyeballing must fail: put a free point where the apex of I.1 is and join it
const p1 = PROBLEMS[0];
let o = build(p1.givens, { given: true }).objs;
o = build(["point C at 50 19.019237886", "segment C A", "segment C B"], { start: o }).objs;
const r1 = check(o, (a: any, s: any) => p1.goal(ctx(a, s)));
console.log("eyeballed I.1:", r1);
// a point put exactly half-way "by choice" is a measurement in disguise: I.10 must fail it
const p10 = PROBLEMS.find((x) => x.id === "i10")!;
const half = build(["point M on segment A B 0.5"], { start: build(p10.givens, { given: true }).objs }).objs;
const r10 = check(half, (a: any, s: any) => p10.goal(ctx(a, s)));
console.log("half-way by choice, I.10:", r10);
if (r1.ok || r10.ok) bad++;
console.log("tool gate:", apply(build(PROBLEMS[1].givens, { given: true }).objs, "circle A radius B C", { allowed: new Set(["compass", "straightedge", "point"]) }).msg);
console.log(bad ? `${bad} PROBLEMS FAILED` : `all ${PROBLEMS.length} problems OK`);
// every Learning-paths stop that names a construction names a real one
import paths from "../../backend/data/learning_paths.json";
const rooms = (paths as any).tracks.flatMap((t: any) => t.stages.flatMap((s: any) => s.items.map((i: any) => i.room).filter(Boolean)));
const missing = rooms.filter((r: string) => !PROBLEMS.some((p) => p.id === r));
console.log(`learning paths: ${rooms.length} constructions linked${missing.length ? `, MISSING: ${missing.join(", ")}` : ""}`);
if (missing.length) bad++;
if (bad) process.exit(1);
// every concept the Concept Graph links to the room names real constructions
import { CONCEPT_ROOMS } from "../src/roomProblems";
const unknown = Object.values(CONCEPT_ROOMS).flat().filter((id) => !PROBLEMS.some((p) => p.id === id));
console.log(`concept graph: ${Object.keys(CONCEPT_ROOMS).length} concepts linked${unknown.length ? `, MISSING: ${unknown.join(", ")}` : ""}`);
if (unknown.length) process.exit(1);
// every "Now prove it" opens a proof exercise that exists
import proofData from "../../backend/data/proof_exercises.json";
const proofIds = new Set((proofData as any).exercises.map((e: any) => e.id));
const noProof = PROBLEMS.filter((p) => p.prove && !proofIds.has(p.prove)).map((p) => `${p.id} → ${p.prove}`);
console.log(`proof links: ${PROBLEMS.filter((p) => p.prove).length}${noProof.length ? `, MISSING: ${noProof.join(", ")}` : ""}`);
if (noProof.length) process.exit(1);
