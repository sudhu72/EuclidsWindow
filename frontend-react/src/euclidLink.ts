// Open a proposition's axiomatic chain in the Euclid section from anywhere
// (a practice problem's "rests on Euclid I.47" chip, a lesson, a bridge).
const KEY = "ew.euclid.ref";

export function openEuclid(ref: string): void {
  try { sessionStorage.setItem(KEY, ref); } catch { /* the section opens on its default */ }
  window.location.hash = "euclid";
  window.dispatchEvent(new CustomEvent("ew:euclid", { detail: ref }));
}

/** The proposition asked for, once (cleared as it is read). */
export function takeEuclidRef(): string | null {
  try {
    const r = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return r;
  } catch {
    return null;
  }
}
