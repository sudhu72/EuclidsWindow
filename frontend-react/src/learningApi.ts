// The learner's concept mastery and the Today screen's next steps.
import { authHeaders } from "./auth";

export interface ConceptMastery {
  key: string;
  concept_id?: string | null;
  name: string;
  mastery: number | null;
  status: "weak" | "shaky" | "solid" | "stale" | "studied" | "noted";
  checks: number;
  studied: number;
  last_seen: string;
  days_since: number;
  subject?: string | null;
}

export interface Step {
  kind: "review" | "relearn" | "practice" | "check" | "refresh" | "start" | "probe";
  title: string;
  detail: string;
  tab: string;
  topic?: string | null;
  source?: string | null;
}

export interface Today {
  steps: Step[];
  concepts: ConceptMastery[];
  due_cards: number;
  practice_today: number;
  practice_goal: number;
  streak_days: number;
  new_learner?: boolean;
}

export async function fetchToday(): Promise<Today> {
  const resp = await fetch("/api/learning/today", { headers: { ...authHeaders() } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

/** Best effort: evidence that fails to record must never break the lesson. */
export function recordEvent(concept: string, kind: "quiz", score: number, sourceRef = ""): void {
  fetch("/api/learning/event", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ concept, kind, score, source_ref: sourceRef }),
  }).catch(() => {});
}

/** true / false when a typed answer can be checked mechanically, else null. */
export async function checkRecall(answer: string, reference: string): Promise<boolean | null> {
  const resp = await fetch("/api/learning/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answer, reference }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()).correct;
}
