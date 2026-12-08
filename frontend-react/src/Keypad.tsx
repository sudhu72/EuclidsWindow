import { useCallback, useEffect, useRef, useState } from "react";
import { voice } from "./voice";
import { accessProfile, onAccessChange } from "./access";

/** What a key does: insert LaTeX at the cursor, run an editor command, or a writer action. */
export type KeyAction =
  | { insert: string }
  | { cmd: string }
  | { act: "newline" | "read" | "undo" | "clear" | "graph" };

export interface Key {
  label: string;
  /** What a screen reader (or auditory scanning) says. */
  name: string;
  action: KeyAction;
  wide?: boolean;
}

const k = (label: string, name: string, action: KeyAction, wide = false): Key => ({ label, name, action, wide });
const ins = (label: string, name: string, latex: string, wide = false) => k(label, name, { insert: latex }, wide);

const EDIT: Key[] = [
  k("←", "move left", { cmd: "moveToPreviousChar" }),
  k("→", "move right", { cmd: "moveToNextChar" }),
  k("⌫", "delete", { cmd: "deleteBackward" }),
  k("↶", "undo", { act: "undo" }),
  k("↵ New line", "new line", { act: "newline" }, true),
  k("🔊 Read", "read the line aloud", { act: "read" }, true),
];

const DIGITS: Key[][] = [
  ["7", "8", "9"].map((d) => ins(d, d, d)).concat([ins("÷", "divided by", "\\div "), ins("(", "open bracket", "("), ins(")", "close bracket", ")")]),
  ["4", "5", "6"].map((d) => ins(d, d, d)).concat([ins("×", "times", "\\times "), ins("=", "equals", "=")]),
  ["1", "2", "3"].map((d) => ins(d, d, d)).concat([ins("−", "minus", "-"), ins("a⁄b", "fraction", "\\frac{#0}{#?}")]),
  [ins("0", "0", "0"), ins(".", "point", "."), ins("+", "plus", "+"), ins("%", "percent", "\\%"), ins("$", "dollars", "\\$")],
];

const ALGEBRA: Key[] = [
  ins("x", "x", "x"), ins("y", "y", "y"), ins("n", "n", "n"), ins("a", "a", "a"), ins("b", "b", "b"),
  ins("x²", "squared", "^2"), ins("xⁿ", "to the power", "^{#?}"), ins("√", "square root", "\\sqrt{#0}"),
  ins("π", "pi", "\\pi "), ins("<", "less than", "<"), ins(">", "greater than", ">"), ins("≤", "less than or equal", "\\le "),
  ins("≥", "greater than or equal", "\\ge "), ins("≠", "not equal", "\\ne "), ins("|x|", "absolute value", "\\left|#0\\right|"),
  ins("±", "plus or minus", "\\pm "), ins("°", "degrees", "^{\\circ}"),
];

const ADVANCED: Key[] = [
  ins("sin", "sine", "\\sin\\left(#0\\right)"), ins("cos", "cosine", "\\cos\\left(#0\\right)"), ins("tan", "tangent", "\\tan\\left(#0\\right)"),
  ins("log", "log", "\\log\\left(#0\\right)"), ins("ln", "natural log", "\\ln\\left(#0\\right)"), ins("ⁿ√", "nth root", "\\sqrt[#?]{#0}"),
  ins("xₙ", "subscript", "_{#?}"), ins("θ", "theta", "\\theta "), ins("α", "alpha", "\\alpha "), ins("∞", "infinity", "\\infty "),
  ins("Σ", "sum", "\\sum_{#?}^{#?}"), ins("∫", "integral", "\\int_{#?}^{#?}#0\\,dx"), ins("lim", "limit", "\\lim_{#?\\to#?}"),
  ins("d/dx", "derivative", "\\frac{d}{dx}"), k("📈 Graph", "graph this line", { act: "graph" }, true),
];

/** Rows for a learner level: kids see arithmetic only, older learners more. */
export function keyRows(level: string): Key[][] {
  const rows = [...DIGITS];
  if (level !== "kids") {
    rows.push(ALGEBRA.slice(0, 9), ALGEBRA.slice(9));
  } else {
    rows.push([ins("x", "x", "x"), ins("?", "unknown box", "\\square "), ins("x²", "squared", "^2"), ins("<", "less than", "<"), ins(">", "greater than", ">")]);
  }
  if (level === "college" || level === "adult") rows.push(ADVANCED.slice(0, 8), ADVANCED.slice(8));
  rows.push(EDIT);
  return rows;
}

export type ScanMode = "off" | "auto" | "step";

/**
 * The on-screen maths keypad. Every key is a large button reachable by Tab,
 * mouse, touch, head pointer or eye gaze. For switch users there is scanning:
 *  - auto: the highlight moves row by row; any switch press (Space or Enter)
 *    picks the row, then the keys in it; one switch is enough;
 *  - step: Space moves the highlight, Enter picks (two switches).
 * "Speak while scanning" reads each highlighted row or key aloud, for
 * learners who scan by ear.
 */
export default function Keypad({ level, onKey, active = true }: {
  level: string;
  onKey: (key: Key) => void;
  /** False while the keypad's panel is hidden: no scanning timer, no switch listening. */
  active?: boolean;
}) {
  const rows = keyRows(level);
  // With app-wide switch scanning on, the whole page (keypad rows included)
  // is scanned by ./scan; the keypad's own scanner stands down.
  const [global, setGlobal] = useState(() => accessProfile().scan !== "off");
  useEffect(() => onAccessChange((p) => setGlobal(p.scan !== "off")), []);
  const [ownMode, setMode] = useState<ScanMode>(() => (localStorage.getItem("ew.scan") as ScanMode) || "off");
  const mode: ScanMode = global ? "off" : ownMode;
  const [speed, setSpeed] = useState(() => Number(localStorage.getItem("ew.scanSpeed")) || 1500);
  const [speakScan, setSpeakScan] = useState(() => localStorage.getItem("ew.scanSpeak") === "1");
  const [phase, setPhase] = useState<"row" | "key">("row");
  const [row, setRow] = useState(0);
  const [col, setCol] = useState(0);
  const idle = useRef(0); // full passes over a row's keys without a pick

  useEffect(() => {
    try {
      localStorage.setItem("ew.scan", ownMode);
      localStorage.setItem("ew.scanSpeed", String(speed));
      localStorage.setItem("ew.scanSpeak", speakScan ? "1" : "0");
    } catch { /* preferences just won't persist */ }
  }, [ownMode, speed, speakScan]);

  const say = useCallback((text: string) => {
    if (speakScan) { voice.cancel(); void voice.speak(text); }
  }, [speakScan]);

  const advance = useCallback(() => {
    if (phase === "row") {
      const next = (row + 1) % rows.length;
      setRow(next);
      say(`row ${next + 1}: ${rows[next].slice(0, 3).map((key) => key.name).join(", ")}`);
    } else {
      const keys = rows[row];
      const next = col + 1;
      if (next >= keys.length) {
        idle.current += 1;
        if (idle.current >= 2) { setPhase("row"); idle.current = 0; return; } // nothing picked: back to rows
        setCol(0);
        say(keys[0].name);
      } else {
        setCol(next);
        say(keys[next].name);
      }
    }
  }, [phase, row, col, rows, say]);

  const select = useCallback(() => {
    if (phase === "row") {
      setPhase("key");
      setCol(0);
      idle.current = 0;
      say(rows[row][0].name);
    } else {
      onKey(rows[row][col]);
      setPhase("row");
    }
  }, [phase, row, col, rows, onKey, say]);

  // Auto scanning: the highlight moves on a timer.
  useEffect(() => {
    if (mode !== "auto" || !active) return;
    const t = window.setInterval(advance, speed);
    return () => window.clearInterval(t);
  }, [mode, speed, advance, active]);

  // Switches arrive as Space / Enter (most switch interfaces send those keys).
  useEffect(() => {
    if (mode === "off" || !active) return;
    const onDown = (e: KeyboardEvent) => {
      if (e.key !== " " && e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      if (mode === "step" && e.key === " ") advance();
      else select();
    };
    window.addEventListener("keydown", onDown, true);
    return () => window.removeEventListener("keydown", onDown, true);
  }, [mode, advance, select, active]);

  useEffect(() => {
    setPhase("row");
    setRow(0);
    setCol(0);
  }, [mode, level]);

  return (
    <div className="keypad" aria-label="Maths keypad">
      {global ? (
        <p className="keypad-scan set-hint">Switch scanning is on for the whole app (Settings), keypad included.</p>
      ) : (
      <div className="keypad-scan">
        <label>
          Switch scanning{" "}
          <select value={ownMode} onChange={(e) => setMode(e.target.value as ScanMode)} aria-label="Switch scanning">
            <option value="off">Off</option>
            <option value="auto">One switch (auto scan)</option>
            <option value="step">Two switches (Space moves, Enter picks)</option>
          </select>
        </label>
        {mode === "auto" && (
          <label>
            Speed{" "}
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Scanning speed">
              <option value={800}>Fast</option>
              <option value={1500}>Medium</option>
              <option value={2500}>Slow</option>
              <option value={4000}>Very slow</option>
            </select>
          </label>
        )}
        {mode !== "off" && (
          <label className="keypad-check">
            <input type="checkbox" checked={speakScan} onChange={(e) => setSpeakScan(e.target.checked)} /> Speak while scanning
          </label>
        )}
      </div>
      )}
      {rows.map((keys, r) => (
        <div key={r} className={`keypad-row ${mode !== "off" && phase === "row" && r === row ? "scan-on" : ""}`} role="group" aria-label={`Row ${r + 1}`}>
          {keys.map((key, c) => (
            <button
              key={`${r}-${c}`}
              type="button"
              className={`key ${key.wide ? "wide" : ""} ${mode !== "off" && phase === "key" && r === row && c === col ? "scan-on" : ""}`}
              // The visible text is part of the name (WCAG 2.5.3), so voice-control
              // users can say "click x²"; screen readers still hear "squared".
              aria-label={key.name.toLowerCase().includes(key.label.toLowerCase()) ? key.name : `${key.label} ${key.name}`}
              title={key.name}
              tabIndex={mode === "off" ? 0 : -1}
              // Keep focus in the maths line: a pointer press must not steal it.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onKey(key)}
            >
              {key.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
