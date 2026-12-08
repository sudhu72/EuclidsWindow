// Open a proposition's axiomatic chain in the Euclid section from anywhere
// (a practice problem's "rests on Euclid I.47" chip, a lesson, a bridge).
const KEY = "ew.euclid.ref";

export function openEuclid(ref: string): void {
  try { sessionStorage.setItem(KEY, ref); } catch { /* the section opens on its default */ }
  window.location.hash = "euclid";
  window.dispatchEvent(new CustomEvent("ew:euclid", { detail: ref }));
}

/** Open Practice on one specific problem (e.g. "proof/I.32"). */
export function openPractice(source: string, problemId: string): void {
  try { sessionStorage.setItem("ew.practice.pick", problemId); } catch { /* opens on the stream instead */ }
  window.dispatchEvent(new CustomEvent("ew:practice", { detail: source }));
}

/** The problem asked for, once. */
export function takePracticePick(): string {
  try {
    const r = sessionStorage.getItem("ew.practice.pick") || "";
    sessionStorage.removeItem("ew.practice.pick");
    return r;
  } catch {
    return "";
  }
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
