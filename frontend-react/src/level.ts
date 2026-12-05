// One learner level for the whole app. Every tab's picker reads and writes
// this store, so choosing University in Learn is still University in Solve,
// Chat or a lab; it survives reloads via localStorage (best effort).
import { useSyncExternalStore } from "react";

export const LEVELS = ["kids", "teen", "college", "adult"] as const;
export type Level = (typeof LEVELS)[number];

const KEY = "ew.level";
const listeners = new Set<() => void>();

function read(): Level {
  try {
    const v = localStorage.getItem(KEY);
    if (v && (LEVELS as readonly string[]).includes(v)) return v as Level;
  } catch { /* storage blocked: fall back to the default */ }
  return "teen";
}

let current: Level = read();

export function getLevel(): Level {
  return current;
}

export function setLevel(level: string): void {
  if (!(LEVELS as readonly string[]).includes(level) || level === current) return;
  current = level as Level;
  try {
    localStorage.setItem(KEY, current);
  } catch { /* not persisted; still shared for this session */ }
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** `const [level, setLevel] = useLevel();`, a drop-in for a per-tab useState. */
export function useLevel(): [Level, (level: string) => void] {
  return [useSyncExternalStore(subscribe, getLevel), setLevel];
}
