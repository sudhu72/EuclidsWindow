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

// A lab opened on one section (e.g. the Logic Lab's fallacy field guide).
const LAB_KEY = "ew.lab.pick";

export function openLab(lab: string, section = ""): void {
  try { sessionStorage.setItem(LAB_KEY, section ? `${lab}:${section}` : lab); } catch { /* opens on the list of labs */ }
  window.location.hash = "labs";
  window.dispatchEvent(new CustomEvent("ew:lab"));
}

/** The lab (and section) asked for, without clearing it (StrictMode renders twice). */
export function peekLabPick(): { lab: string; section: string } | null {
  try {
    const v = sessionStorage.getItem(LAB_KEY);
    if (!v) return null;
    const [lab, section = ""] = v.split(":");
    return { lab, section };
  } catch {
    return null;
  }
}

export function clearLabPick(): void {
  try { sessionStorage.removeItem(LAB_KEY); } catch { /* nothing to clear */ }
}

// "Where it's used", opened on one concept (or on the index of fields).
const USES_KEY = "ew.uses.pick";

export function openUses(conceptId = "", index = -1): void {
  const pick = conceptId ? `${conceptId}#${index}` : "";
  try { sessionStorage.setItem(USES_KEY, pick); } catch { /* opens on the index */ }
  window.location.hash = "uses";
  window.dispatchEvent(new CustomEvent("ew:uses", { detail: pick }));
}

/** Read an openUses pick: the concept and which use to open (-1 for none). */
export function parseUsesPick(pick: string): { id: string; index: number } | null {
  if (!pick) return null;
  const [id, index = "-1"] = pick.split("#");
  return { id, index: Number(index) || (index === "0" ? 0 : -1) };
}

/** The concept asked for, without clearing it (StrictMode renders twice). */
export function peekUsesPick(): string {
  try { return sessionStorage.getItem(USES_KEY) || ""; } catch { return ""; }
}

export function clearUsesPick(): void {
  try { sessionStorage.removeItem(USES_KEY); } catch { /* nothing to clear */ }
}

// Settings, opened on one section: "local-model", "routing" or "tuning".
const SETTINGS_KEY = "ew.settings.pick";

export function openSettings(section: string): void {
  try { sessionStorage.setItem(SETTINGS_KEY, section); } catch { /* opens at the top */ }
  window.location.hash = "settings";
}

export function peekSettingsPick(): string {
  try { return sessionStorage.getItem(SETTINGS_KEY) ?? ""; } catch { return ""; }
}

export function clearSettingsPick(): void {
  try { sessionStorage.removeItem(SETTINGS_KEY); } catch { /* nothing to clear */ }
}
