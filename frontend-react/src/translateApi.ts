// Text into the learner's language, through the server (which caches it).
const memo = new Map<string, Promise<string>>();

export function translate(text: string, lang: string): Promise<string> {
  if (lang === "en" || !text.trim()) return Promise.resolve(text);
  const key = `${lang}\u0000${text}`;
  let p = memo.get(key);
  if (!p) {
    p = fetch("/api/translate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, lang }) })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.detail || `HTTP ${r.status}`);
        return d.text as string;
      });
    p.catch(() => memo.delete(key)); // a failure can be retried
    memo.set(key, p);
  }
  return p;
}

// ── the translation panel's store: what to show, from any component ───────
type Shown = { text: string; title?: string } | null;
let shown: Shown = null;
const listeners = new Set<() => void>();
export const panel = {
  show(text: string, title?: string) { shown = { text, title }; listeners.forEach((f) => f()); },
  close() { shown = null; listeners.forEach((f) => f()); },
  get: () => shown,
  subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
};
