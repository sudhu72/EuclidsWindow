import { useEffect, useRef, useState } from "react";
import { speakInLanguage } from "./VoiceControls";
import { accessProfile, onAccessChange, type AccessProfile } from "./access";
import { announce } from "./announce";
import { spokenToLatex } from "./spokenMath";
import { voice } from "./voice";

const TEXT = "input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, math-field, [contenteditable=true]";

/** Put dictated text into a field the way typing would, so React sees it. */
function insertInto(el: Element, text: string) {
  if (el.tagName === "MATH-FIELD") {
    const mf = el as HTMLElement & { executeCommand?: (c: unknown) => void; insert?: (s: string) => void };
    mf.insert?.(spokenToLatex(text).latex);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if ((el as HTMLElement).isContentEditable) {
    document.execCommand("insertText", false, text);
    return;
  }
  const field = el as HTMLInputElement | HTMLTextAreaElement;
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  const before = field.value;
  const joined = before && !/\s$/.test(before) ? `${before} ${text}` : `${before}${text}`;
  set?.call(field, joined);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** What "Read" reads: the selection, else the text on screen in the main area. */
function readable(): string {
  const sel = window.getSelection()?.toString().trim();
  if (sel) return sel;
  const main = document.querySelector("main") ?? document.body;
  const parts: string[] = [];
  for (const el of main.querySelectorAll("h1,h2,h3,h4,p,li,.katex-display")) {
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight || el.closest(".access-dock, li li")) continue;
    const t = (el as HTMLElement).innerText.trim();
    if (t) parts.push(t);
  }
  return parts.join(". ").slice(0, 2000);
}

/**
 * The access dock: voice in and voice out on every page, not only where a
 * page put a microphone. Dictate types into the last text field used (a
 * maths line gets spoken maths turned into notation); Read reads the
 * selection or what's on screen. Shown when the access profile asks for it.
 */
export default function AccessDock() {
  const [p, setP] = useState<AccessProfile>(accessProfile);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const lastField = useRef<Element | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => onAccessChange(setP), []);
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const t = e.target as Element | null;
      if (t?.matches?.(TEXT) && !t.closest(".access-dock")) lastField.current = t;
    };
    document.addEventListener("focusin", onFocus);
    const onDictate = () => void dictate();
    window.addEventListener("ew:dictate", onDictate);
    return () => {
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("ew:dictate", onDictate);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function dictate() {
    if (stopRef.current) { stopRef.current(); return; }
    const field = lastField.current && document.contains(lastField.current) ? lastField.current : null;
    if (!field) {
      announce("Pick a text box first, then press Dictate.", true);
      return;
    }
    stopRef.current = await voice.startDictation(
      (text) => {
        insertInto(field, text);
        (field as HTMLElement).focus();
        announce(`Typed: ${text}`);
      },
      (on) => {
        setListening(on);
        if (!on) stopRef.current = null;
      },
      (m) => announce(m, true),
    );
  }

  async function read() {
    if (speaking) { voice.cancel(); setSpeaking(false); return; }
    const t = readable();
    if (!t) return;
    setSpeaking(true);
    try { await speakInLanguage(t); } finally { setSpeaking(false); }
  }

  if (!p.voice && !p.listen) return null;
  return (
    <div className="access-dock" role="group" aria-label="Access tools">
      {p.voice && (
        <button type="button" className={listening ? "on" : ""} onClick={() => void dictate()} title="Speak into the last text box you used">
          {listening ? "⏹ Stop" : "🎤 Dictate"}
        </button>
      )}
      <button type="button" className={speaking ? "on" : ""} onClick={() => void read()} title="Read the selection, or what's on screen">
        {speaking ? "⏹ Stop" : "🔊 Read"}
      </button>
    </div>
  );
}
