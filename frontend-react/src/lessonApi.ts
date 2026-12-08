// Lesson pipeline client — reuses the backend's parallel build endpoint
// (outline + all scenes in one call).
import { authHeaders } from "./auth";

export interface LessonSection {
  title: string;
  type: "explain" | "example" | "quiz";
  summary: string;
}

export interface LessonScene {
  type: string;
  narration?: string | null;
  classmate_question?: string | null;
  classmate_answer?: string | null;
  sources?: { title: string; page?: number | null }[];
  question?: string | null;
  choices?: string[] | null;
  correct_index?: number | null;
  explanation?: string | null;
}

export interface LessonBuild {
  title: string;
  topic: string;
  level: string;
  sections: LessonSection[];
  scenes: (LessonScene | null)[];
  conversation_id?: string;
}

export async function buildLesson(
  topic: string,
  level: string,
  priorKnowledge = "",
  signal?: AbortSignal
): Promise<LessonBuild> {
  const resp = await fetch("/api/ai/lesson/build", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ topic, level, prior_knowledge: priorKnowledge }),
  });
  if (!resp.ok) {
    const detail = (await resp.json().catch(() => ({}))).detail;
    throw new Error(detail || `HTTP ${resp.status}`);
  }
  return resp.json();
}

// Retry a single scene that failed to generate during the parallel build.
export async function fetchScene(
  topic: string,
  level: string,
  section: LessonSection
): Promise<LessonScene> {
  const resp = await fetch("/api/ai/lesson/scene", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      topic,
      level,
      section_title: section.title,
      section_type: section.type,
      summary: section.summary || "",
    }),
  });
  if (!resp.ok) {
    const detail = (await resp.json().catch(() => ({}))).detail;
    throw new Error(detail || `HTTP ${resp.status}`);
  }
  return resp.json();
}

// Audience probes: three quick checks of what the learner already knows,
// built from the topic's own material. Replaces guessing a level.
export interface Probe {
  id: string;
  kind: "prerequisite" | "picture" | "misconception" | string;
  tests: string;
  question: string;
  options: string[];
  answer_index: number;
}

export interface ProbeAssessment {
  level: string;
  score: number;
  total: number;
  known: string[];
  gaps: string[];
  misconceptions: string[];
  prior_knowledge: string;
  summary: string;
}

export async function fetchProbes(topic: string, level: string): Promise<Probe[]> {
  const resp = await fetch("/api/ai/probe", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ topic, level }),
  });
  if (!resp.ok) {
    const detail = (await resp.json().catch(() => ({}))).detail;
    throw new Error(detail || `HTTP ${resp.status}`);
  }
  return (await resp.json()).probes;
}

export async function assessProbes(
  topic: string,
  level: string,
  probes: Probe[],
  answers: Record<string, number>
): Promise<ProbeAssessment> {
  const resp = await fetch("/api/ai/probe/assess", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ topic, level, probes, answers }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}
