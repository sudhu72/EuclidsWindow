// "How I use the app": one profile that switches on the access tools a
// learner needs everywhere, instead of a setting per tab. Each choice maps to
// concrete tools:
//   voice    -> the access dock (dictate into any field, read aloud) and
//               answers read aloud as they arrive
//   switches -> switch scanning over the whole app (./scan)
//   pointer  -> dwell to click (./dwell), for eye gaze and head pointers
//   listen   -> answers read aloud, and the dock's Read button
// Stored per browser; every part fails soft when storage is unavailable.

import { installDwell, setDwell, dwellEnabled } from "./dwell";

export type ScanMode = "off" | "auto" | "step";

export interface AccessProfile {
  voice: boolean;
  listen: boolean;
  scan: ScanMode;
  /** Auto-scan step, ms. */
  scanSpeed: number;
  /** Speak each highlighted group or control. */
  scanSpeak: boolean;
}

const KEY = "ew.access";
const DEFAULT: AccessProfile = { voice: false, listen: false, scan: "off", scanSpeed: 1500, scanSpeak: false };

export function accessProfile(): AccessProfile {
  try {
    return { ...DEFAULT, ...(JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<AccessProfile>) };
  } catch {
    return { ...DEFAULT };
  }
}

const listeners = new Set<(p: AccessProfile) => void>();

/** Change the profile; open pages (the dock, the scanner, the keypad) follow at once. */
export function setAccessProfile(patch: Partial<AccessProfile>): AccessProfile {
  const next = { ...accessProfile(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    // The Learn tab's own "Read answers aloud" box reads this key.
    if ("listen" in patch || "voice" in patch) localStorage.setItem("ew.readAloud", next.listen || next.voice ? "1" : "0");
  } catch { /* this visit only */ }
  listeners.forEach((fn) => fn(next));
  return next;
}

export function onAccessChange(fn: (p: AccessProfile) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The four ways in, as the learner would describe them. */
export const WAYS = [
  { id: "voice", label: "My voice", hint: "Speak into any box; answers are read to me." },
  { id: "switches", label: "Switches", hint: "One or two switches (or Space and Enter) step through every control." },
  { id: "pointer", label: "Eye gaze or a head pointer", hint: "Rest the pointer on a control to press it." },
  { id: "listen", label: "Listening", hint: "Answers and lessons are read aloud." },
] as const;
export type Way = (typeof WAYS)[number]["id"];

export function waysOn(p: AccessProfile = accessProfile()): Set<Way> {
  const on = new Set<Way>();
  if (p.voice) on.add("voice");
  if (p.scan !== "off") on.add("switches");
  if (dwellEnabled().on) on.add("pointer");
  if (p.listen) on.add("listen");
  return on;
}

export function setWay(way: Way, on: boolean): void {
  if (way === "pointer") {
    setDwell(on, dwellEnabled().ms);
    setAccessProfile({});
  } else if (way === "switches") setAccessProfile({ scan: on ? "auto" : "off", scanSpeak: on || accessProfile().scanSpeak });
  else setAccessProfile({ [way]: on } as Partial<AccessProfile>);
}

export { installDwell };
