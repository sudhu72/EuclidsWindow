// Compass Room progress: problem id -> fewest moves. Kept on the learner's
// map on the server (each solve is evidence for the concepts it teaches, so
// Today, Learning paths and a teacher's class all see it, on any device),
// with this browser's copy as a fallback when the server can't be reached.
import { useEffect, useState } from "react";
import { CONCEPT_ROOMS, PROBLEMS } from "./roomProblems";

export type RoomProgress = Record<string, number>;
const STORE = "ew.compassRoom";

function local(): RoomProgress {
  try { return JSON.parse(localStorage.getItem(STORE) || "{}") as RoomProgress; } catch { return {}; }
}
function keepLocal(p: RoomProgress) {
  try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { /* the server copy still has it */ }
}
const merge = (a: RoomProgress, b: RoomProgress) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.min(v, out[k] ?? Infinity);
  return out;
};

/** Both copies, merged (the fewer moves wins). */
export async function loadRoomProgress(): Promise<RoomProgress> {
  const mine = local();
  try {
    const r = await fetch("/api/learning/constructions");
    if (r.ok) return merge(mine, (await r.json()) as RoomProgress);
  } catch { /* offline: this browser's copy */ }
  return mine;
}

/** The concepts a construction teaches (or the constructions concept itself). */
export function conceptsFor(problemId: string): string[] {
  const cs = Object.entries(CONCEPT_ROOMS).filter(([, ids]) => ids.includes(problemId)).map(([c]) => c);
  return cs.length ? cs : ["compass_straightedge"];
}

/** Record a solve: on the learner's map (one event per concept), and in this browser. */
export function recordSolve(problemId: string, moves: number): void {
  keepLocal(merge(local(), { [problemId]: moves }));
  if (!PROBLEMS.some((p) => p.id === problemId)) return;
  for (const concept_id of conceptsFor(problemId)) {
    void fetch("/api/learning/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ concept: "", concept_id, kind: "practice", score: 1, source_ref: `room:${problemId}:${moves}` }),
    }).catch(() => { /* kept locally; the map catches up next solve */ });
  }
}

export function useRoomProgress(): [RoomProgress, (p: RoomProgress) => void] {
  const [p, setP] = useState<RoomProgress>(local);
  useEffect(() => { void loadRoomProgress().then(setP); }, []);
  return [p, setP];
}
