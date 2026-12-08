// Practice tab client: a stream of web problems, the four-box tutor review,
// prerequisites to know before starting, and day-by-day progress.
import { authHeaders } from "./auth";

export type Area = "want" | "have" | "plan" | "execute";

export interface Problem {
  id: string;
  source: string;
  source_label: string;
  source_url: string;
  subject: string;
  difficulty: string;
  text: string;
  /** Set when this is a second try at a problem missed earlier. */
  note?: string;
  /** Propositions of Euclid's Elements the problem rests on. */
  elements?: string[];
  /** A problem-specific prompt for the Plan box. */
  plan_hint?: string;
  /** Library sources a problem written from the learner's books was modelled on. */
  based_on?: { title: string; page?: number | null }[];
  /** Proof exercises: Execute becomes a step-by-step proof. */
  proof?: import("./ProofSteps").ProofSpec | null;
}

export interface Boxes {
  want: string;
  have: string;
  plan: string;
  work: string;
  answer: string;
  check: string;
  /** What the learner's figure shows (geometry), measured by the app. */
  figure?: string;
}

export interface AreaReview {
  score: number;
  feedback: string;
  hint: string;
}

export interface Review {
  areas: Partial<Record<Area, AreaReview>>;
  summary: string;
  missing_givens: string[];
  answer_correct?: boolean | null;
  reference_answer?: string | null;
  solution?: string | null;
  model_grid?: { want: string; have: string[]; plan: string } | null;
}

export interface Prereq {
  concept: string;
  refresher: string;
  concept_id?: string | null;
  concept_name?: string | null;
}

export interface Progress {
  total: number;
  today: number;
  daily_goal: number;
  streak_days: number;
  correct_rate: number | null;
  areas: Record<Area, { recent: number | null; previous: number | null }>;
  focus: Area | null;
  history: { date: string; count: number; score: number | null }[];
}

export async function fetchSources(): Promise<{ sources: Record<string, string>; difficulties: string[] }> {
  return get("/api/practice/sources");
}

export async function nextProblem(source: string, level: string, difficulty: string, exclude: string[], pick = ""): Promise<Problem> {
  const q = new URLSearchParams({ source, level, difficulty, exclude: exclude.slice(-50).join(","), ...(pick ? { pick } : {}) });
  return get(`/api/practice/next?${q}`);
}

export async function fetchPrereqs(problemId: string, level: string, text = ""): Promise<Prereq[]> {
  return get(`/api/practice/prereqs?${new URLSearchParams({ problem_id: problemId, level, text })}`);
}

/** The learner's own problem, solved in the same grid (no answer key). */
export function ownProblem(text: string): Problem {
  const id = `custom/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return { id, source: "custom", source_label: "Your own problem", source_url: "", subject: "", difficulty: "", text };
}

export async function fetchProgress(): Promise<Progress> {
  return get("/api/practice/progress");
}

export async function review(args: {
  problem_id: string;
  problem_text?: string;
  area: Area | "all";
  boxes: Boxes;
  level: string;
  mode: "tutor" | "drill";
  seconds?: number;
}): Promise<Review> {
  const resp = await fetch("/api/practice/review", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(args),
  });
  return unwrap(resp);
}

async function get<T>(url: string): Promise<T> {
  return unwrap(await fetch(url, { headers: { ...authHeaders() } }));
}

async function unwrap<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    const detail = (await resp.json().catch(() => ({}))).detail;
    throw new Error(typeof detail === "string" ? detail : `HTTP ${resp.status}`);
  }
  return resp.json();
}
