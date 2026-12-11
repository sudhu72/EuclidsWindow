// Where each idea is used: real applications per concept, written and
// checked offline (backend/app/ai/applications.py), served from the graph API.

export interface Use {
  field: string;
  title: string;
  what: string;
  kids: string;
  deeper: string;
  try: { question: string; answer: string };
  related: { id: string; name: string }[];
}

export interface ConceptUses {
  concept_id: string;
  name: string;
  uses: Use[];
}

export interface FieldGroup {
  field: string;
  uses: { concept_id: string; concept: string; index: number; title: string; what: string }[];
}

const cache = new Map<string, Promise<ConceptUses | null>>();

/** One concept's uses, or null when none are written (cached per session). */
export function usesFor(concept: string): Promise<ConceptUses | null> {
  if (!cache.has(concept)) {
    cache.set(concept, fetch(`/api/graph/uses?concept=${encodeURIComponent(concept)}`)
      .then((r) => (r.ok ? (r.json() as Promise<ConceptUses>) : null))
      .catch(() => { cache.delete(concept); return null; }));
  }
  return cache.get(concept)!;
}

let fields: Promise<FieldGroup[]> | null = null;

export function usesByField(): Promise<FieldGroup[]> {
  fields ??= fetch("/api/graph/uses/fields")
    .then((r) => (r.ok ? (r.json() as Promise<FieldGroup[]>) : []))
    .catch(() => { fields = null; return []; });
  return fields;
}

/** An icon per field, for scanning the index. */
export const FIELD_ICONS: Record<string, string> = {
  "Engineering & building": "🏗",
  "Physics & space": "🪐",
  "Computing & AI": "💻",
  "Medicine & biology": "🩺",
  "Money & economics": "₹",
  "Maps & navigation": "🧭",
  "Art, music & design": "🎨",
  "Earth & environment": "🌍",
  "Society & reasoning": "⚖",
  "Games & sport": "🏏",
  "Everyday life": "🏠",
};

/** One use for today, the same all day, from the whole index. */
export async function todaysUse(): Promise<FieldGroup["uses"][number] & { field: string } | null> {
  const all = (await usesByField()).flatMap((g) => g.uses.map((u) => ({ ...u, field: g.field })));
  if (!all.length) return null;
  return all[Math.floor(Date.now() / 86_400_000) % all.length];
}
