// Notebook cards: atomic claims and open questions the learner keeps, linked
// to concept-graph nodes and laid out by concept on the Notebook board.
import { authHeaders } from "./auth";

export type CardKind = "claim" | "question";
export type CardSource = "chat" | "lesson" | "polya" | "manual" | "story";

export interface Card {
  id: string;
  kind: CardKind;
  claim: string;
  evidence?: string | null;
  topic?: string | null;
  concept_id?: string | null;
  concept_name?: string | null;
  source: CardSource;
  source_ref?: string | null;
  status: "open" | "answered";
  due_at?: string | null;
  interval_days?: number;
  ease?: number;
  reviews?: number;
  last_grade?: number | null;
  created_at: string;
  updated_at: string;
}

export interface Distilled {
  claim: string;
  evidence: string;
  concept: string;
  concept_id?: string | null;
  concept_name?: string | null;
}

export interface Board {
  sections: { concept_id: string | null; name: string; cards: Card[] }[];
  questions: Card[];
  total: number;
}

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...authHeaders(), ...(init.headers || {}) },
  });
  if (!resp.ok) {
    const detail = (await resp.json().catch(() => ({}))).detail;
    throw new Error(detail || `HTTP ${resp.status}`);
  }
  return resp.json();
}

export function distillCard(question: string, answer: string, topic = ""): Promise<Distilled> {
  return call("/api/cards/distill", { method: "POST", body: JSON.stringify({ question, answer, topic }) });
}

export function createCard(input: {
  kind?: CardKind;
  claim: string;
  evidence?: string;
  topic?: string;
  concept_id?: string | null;
  source?: CardSource;
  source_ref?: string;
}): Promise<Card> {
  return call("/api/cards", { method: "POST", body: JSON.stringify(input) });
}

export function fetchBoard(): Promise<Board> {
  return call("/api/cards/board");
}

export function searchCards(q: string): Promise<Card[]> {
  return call(`/api/cards?q=${encodeURIComponent(q)}`);
}

export function patchCard(id: string, patch: Partial<Pick<Card, "kind" | "claim" | "evidence" | "topic" | "status">>): Promise<Card> {
  return call(`/api/cards/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteCard(id: string): Promise<{ ok: boolean }> {
  return call(`/api/cards/${id}`, { method: "DELETE" });
}

// Spaced review: claim cards due for recall, and self-grading.
export interface ReviewQueue {
  due: Card[];
  due_count: number;
  total: number;
  next_due_at?: string | null;
}

export function fetchReview(limit = 20): Promise<ReviewQueue> {
  return call(`/api/cards/review?limit=${limit}`);
}

/** 0 again, 1 hard, 2 good, 3 easy */
export function gradeCard(id: string, grade: 0 | 1 | 2 | 3): Promise<Card> {
  return call(`/api/cards/${id}/grade`, { method: "POST", body: JSON.stringify({ grade }) });
}
