// One language for the whole app, like the learner level: read-aloud speaks
// it, and the translation panel shows text in it. The app itself writes in
// English; text is translated on request (see translateApi.ts).
import { useEffect, useState, useSyncExternalStore } from "react";

export interface Language {
  code: string;
  name: string;    // in English
  native: string;  // in the language itself
  bcp47: string;   // for speech and the lang attribute
  voice: "app" | "browser";
}

const ENGLISH: Language = { code: "en", name: "English", native: "English", bcp47: "en-US", voice: "app" };
const KEY = "ew.lang";
const listeners = new Set<() => void>();

let current = (() => {
  try { return localStorage.getItem(KEY) || "en"; } catch { return "en"; }
})();

export function getLanguage(): string {
  return current;
}

export function setLanguage(code: string): void {
  if (code === current) return;
  current = code;
  try { localStorage.setItem(KEY, code); } catch { /* this visit only */ }
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useLanguage(): [string, (code: string) => void] {
  return [useSyncExternalStore(subscribe, getLanguage), setLanguage];
}

// Answers and lessons shown in the learner's language automatically (on by
// default once a language other than English is chosen; it can be turned off).
const AUTO_KEY = "ew.lang.auto";
let auto = (() => {
  try { return localStorage.getItem(AUTO_KEY) !== "off"; } catch { return true; }
})();
export function getAutoTranslate(): boolean {
  return auto;
}
export function setAutoTranslate(on: boolean): void {
  if (on === auto) return;
  auto = on;
  try { localStorage.setItem(AUTO_KEY, on ? "on" : "off"); } catch { /* this visit only */ }
  listeners.forEach((fn) => fn());
}
export function useAutoTranslate(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, getAutoTranslate), setAutoTranslate];
}

// The languages, and which voice speaks each, come from the server once.
let loaded: Promise<Language[]> | null = null;
export function languages(): Promise<Language[]> {
  loaded ??= fetch("/api/languages")
    .then((r) => (r.ok ? r.json() : { languages: [ENGLISH] }))
    .then((d: { languages: Language[] }) => d.languages)
    .catch(() => [ENGLISH]);
  return loaded;
}

export function useLanguages(): Language[] {
  const [list, setList] = useState<Language[]>([ENGLISH]);
  useEffect(() => { void languages().then(setList); }, []);
  return list;
}

export async function languageInfo(code: string): Promise<Language> {
  return (await languages()).find((l) => l.code === code) ?? ENGLISH;
}
