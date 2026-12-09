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

// The Compass Room, opened on one construction (e.g. "i1") or on its menu.
const ROOM_KEY = "ew.room.pick";

export function openRoom(problemId = "", figure: string[] = []): void {
  try {
    sessionStorage.setItem(ROOM_KEY, problemId);
    if (figure.length) sessionStorage.setItem(`${ROOM_KEY}.figure`, JSON.stringify(figure));
  } catch { /* opens on the menu */ }
  window.location.hash = "compass";
}

/** A figure carried into free drawing, as Compass Room commands (read, then cleared with the pick). */
export function peekRoomFigure(): string[] {
  try { return JSON.parse(sessionStorage.getItem(`${ROOM_KEY}.figure`) || "[]") as string[]; } catch { return []; }
}

/** The construction asked for. Read during render (which may run twice), cleared afterwards by clearRoomPick. */
export function peekRoomPick(): string {
  try { return sessionStorage.getItem(ROOM_KEY) || ""; } catch { return ""; }
}
export function clearRoomPick(): void {
  try {
    sessionStorage.removeItem(ROOM_KEY);
    sessionStorage.removeItem(`${ROOM_KEY}.figure`);
  } catch { /* nothing to clear */ }
}
