import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { MathfieldElement } from "mathlive";
import { latexToSpeech } from "./mathSpeech";

/** What the writer can do to a line: insert at the cursor, edit, read it. */
export interface MathLineHandle {
  insert: (latex: string) => void;
  command: (name: string) => void;
  focus: () => void;
  latex: () => string;
  spoken: () => string;
  set: (latex: string) => void;
}

let ready: Promise<typeof import("mathlive")> | null = null;

/** MathLive loads on first use (it's large) and serves its fonts from the app. */
function loadMathLive() {
  if (!ready) {
    ready = import("mathlive").then((ml) => {
      ml.MathfieldElement.fontsDirectory = "/app/mathlive/fonts";
      ml.MathfieldElement.soundsDirectory = "/app/mathlive/sounds";
      return ml;
    });
  }
  return ready;
}

/**
 * One line of maths, edited with MathLive: structured editing with the arrow
 * keys, typed shortcuts (/ for a fraction, ^ for a power), and built-in
 * screen-reader support. The app's own keypad and voice input replace
 * MathLive's virtual keyboard, so that is turned off.
 */
const MathLine = forwardRef<MathLineHandle, {
  value: string;
  onChange: (latex: string) => void;
  onFocus?: () => void;
  label: string;
}>(function MathLine({ value, onChange, onFocus, label }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const mf = useRef<MathfieldElement | null>(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const focusRef = useRef(onFocus);
  focusRef.current = onFocus;

  useEffect(() => {
    let cancelled = false;
    void loadMathLive().then(({ MathfieldElement }) => {
      if (cancelled || !host.current) return;
      const el = new MathfieldElement();
      el.mathVirtualKeyboardPolicy = "manual";
      el.smartFence = true;
      el.value = value;
      el.setAttribute("aria-label", label);
      el.addEventListener("input", () => changeRef.current(el.value));
      el.addEventListener("focusin", () => focusRef.current?.());
      host.current.appendChild(el);
      mf.current = el;
    });
    return () => {
      cancelled = true;
      mf.current?.remove();
      mf.current = null;
    };
    // The field owns its value after mount; `set` replaces it explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    insert: (latex) => {
      const el = mf.current;
      if (!el) return;
      el.focus();
      el.insert(latex, { format: "latex", selectionMode: "placeholder", focus: true });
      changeRef.current(el.value);
    },
    command: (name) => {
      const el = mf.current;
      if (!el) return;
      el.focus();
      el.executeCommand(name as never);
      changeRef.current(el.value);
    },
    focus: () => mf.current?.focus(),
    latex: () => mf.current?.value ?? "",
    // Read the way learners say it ("x squared plus the fraction a over b"),
    // the same words the voice input understands.
    spoken: () => latexToSpeech(mf.current?.value ?? ""),
    set: (latex) => {
      if (mf.current) {
        mf.current.value = latex;
        changeRef.current(latex);
      }
    },
  }));

  return <div className="mline-field" ref={host} />;
});

export default MathLine;
