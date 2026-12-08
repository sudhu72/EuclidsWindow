// Branches of mathematics and the bridges between them (backend data/bridges.json).

/** An idea that joins two branches (see backend data/bridges.json). */
export interface Bridge {
  id: string;
  title: string;
  branches: string[];
  ends: { name: string; concept_id?: string | null; concept_name?: string | null }[];
  idea: string;
  example: string;
  ask: string;
}

// One colour per branch, so a cross-branch link is visible at a glance.
export const BRANCH_COLORS: Record<string, string> = {
  Algebra: "#4e79a7", Geometry: "#e15759", Trigonometry: "#f28e2b", Calculus: "#59a14f",
  "Linear Algebra": "#76b7b2", "Probability & Statistics": "#b07aa1", "Number Theory": "#9c755f",
  "Discrete Math": "#edc948", Arithmetic: "#ff9da7", Other: "#bab0ac",
};
