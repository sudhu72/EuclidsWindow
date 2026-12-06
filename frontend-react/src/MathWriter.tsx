import { useEffect, useRef, useState } from "react";
import MathLine, { type MathLineHandle } from "./MathLine";
import Keypad, { type Key } from "./Keypad";
import { GraphView } from "./Diagrams";
import { compileGraph, type Fn } from "./mathEval";
import { spokenToLatex, voiceCommand } from "./spokenMath";
import { voice } from "./voice";
import { announce } from "./announce";
import { createCard } from "./cardsApi";
import { newLineId as newId, type WriterLine } from "./writerLines";


/**
 * Write maths without a pen: lines of working edited by voice, an on-screen
 * keypad (with switch scanning) or the keyboard. Each line can be read aloud,
 * graphed, saved as a card, sent to the tutor, or inserted somewhere else.
 */
export default function MathWriter({
  level,
  lines,
  onLines,
  onInsert,
  onAsk,
}: {
  level: string;
  lines: WriterLine[];
  onLines: (lines: WriterLine[]) => void;
  /** Where the working goes, e.g. Practice's Execute box. */
  onInsert?: (latexLines: string[]) => void;
  onAsk?: (question: string) => void;
}) {
  const [active, setActive] = useState(0);
  const refs = useRef<Record<string, MathLineHandle | null>>({});
  const [graph, setGraph] = useState<{ fn: Fn; label: string } | null>(null);
  const [heard, setHeard] = useState("");
  const [note, setNote] = useState("");
  const [listening, setListening] = useState(false);
  const listeningRef = useRef(false);
  const [keepListening, setKeepListening] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const keepRef = useRef(keepListening);
  keepRef.current = keepListening;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const activeRef = useRef(active);
  activeRef.current = active;

  const current = () => refs.current[linesRef.current[activeRef.current]?.id];

  function setLine(i: number, latex: string) {
    const next = linesRef.current.slice();
    if (!next[i]) return;
    next[i] = { ...next[i], latex };
    onLines(next);
  }

  function addLine(after = activeRef.current) {
    const next = linesRef.current.slice();
    const line = { id: newId(), latex: "" };
    next.splice(after + 1, 0, line);
    onLines(next);
    setActive(after + 1);
    window.setTimeout(() => refs.current[line.id]?.focus(), 50);
    announce(`Line ${after + 2}.`);
  }

  function deleteLine(i: number) {
    if (linesRef.current.length === 1) { refs.current[linesRef.current[0].id]?.set(""); return; }
    onLines(linesRef.current.filter((_, j) => j !== i));
    setActive(Math.max(0, i - 1));
    announce(`Line ${i + 1} deleted.`);
  }

  function readLine() {
    const spoken = current()?.spoken() || "";
    const text = spoken ? `Line ${activeRef.current + 1}: ${spoken}` : `Line ${activeRef.current + 1} is empty.`;
    voice.cancel();
    void voice.speak(text);
    announce(text);
  }

  function graphLine() {
    const latex = linesRef.current[activeRef.current]?.latex || "";
    try {
      const g = compileGraph(latex);
      setGraph(g);
      setNote("");
    } catch (e) {
      setGraph(null);
      setNote(`Can't graph line ${activeRef.current + 1}: ${(e as Error).message}`);
      announce(`Can't graph that: ${(e as Error).message}`, true);
    }
  }

  function onKey(key: Key) {
    const a = key.action;
    if ("insert" in a) current()?.insert(a.insert);
    else if ("cmd" in a) current()?.command(a.cmd);
    else if (a.act === "newline") addLine();
    else if (a.act === "read") readLine();
    else if (a.act === "undo") current()?.command("undo");
    else if (a.act === "graph") graphLine();
    else if (a.act === "clear") current()?.set("");
  }

  async function handleSpeech(text: string) {
    setHeard(text);
    const cmd = voiceCommand(text);
    if (/^stop listening\.?$/i.test(text.trim())) { setKeepListening(false); announce("Stopped listening."); return; }
    if (cmd === "newline") return addLine();
    if (cmd === "undo") return current()?.command("undo");
    if (cmd === "read") return readLine();
    if (cmd === "delete") return deleteLine(activeRef.current);
    if (cmd === "clear") return current()?.set("");
    if (cmd === "graph") return graphLine();
    if (cmd === "send" && onInsert) return insertAll();
    const parsed = spokenToLatex(text);
    let latex = parsed.latex;
    // Words the parser didn't know: ask the tutor model instead of guessing.
    if (parsed.unknown.length && parsed.unknown.length * 3 >= text.split(/\s+/).length) {
      try {
        const r = await fetch("/api/ai/speech-to-math", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        if (r.ok) latex = (await r.json()).latex;
      } catch { /* keep what the parser understood */ }
    }
    if (!latex) {
      setNote(`Didn't find any maths in "${text}". Try "x squared plus one".`);
      announce("Didn't find any maths in that.", true);
      return;
    }
    current()?.insert(latex);
    setNote("");
    announce(`Wrote: ${text}`);
  }

  async function listen() {
    if (listeningRef.current) { stopRef.current?.(); return; }
    setNote("");
    stopRef.current = await voice.startDictation(
      (t) => void handleSpeech(t),
      (on) => {
        listeningRef.current = on;
        setListening(on);
        // Hands-free: start again after each phrase until told to stop.
        if (!on && keepRef.current) window.setTimeout(() => keepRef.current && void listen(), 400);
      },
      (msg) => { setNote(msg); announce(msg, true); }
    );
  }

  useEffect(() => () => stopRef.current?.(), []);

  function insertAll() {
    const filled = linesRef.current.map((l) => l.latex).filter((l) => l.trim());
    if (!filled.length || !onInsert) return;
    onInsert(filled);
    announce(`Inserted ${filled.length} line${filled.length === 1 ? "" : "s"}.`);
  }

  async function saveCard() {
    const latex = linesRef.current[activeRef.current]?.latex;
    if (!latex) return;
    await createCard({ kind: "claim", claim: `$${latex}$`, source: "manual" });
    setNote("Saved to your Notebook.");
    announce("Saved to your Notebook.");
  }

  const working = lines.map((l) => l.latex).filter(Boolean);

  return (
    <div className="writer">
      <div className="writer-voice">
        <button
          className={`say ${listening ? "on" : ""}`}
          onClick={() => void listen()}
          aria-pressed={listening}
          title="Say it: maths ('x squared plus one') or a command ('new line', 'read it', 'graph it', 'undo')"
        >
          {listening ? "■ Listening… (stops when you pause)" : "🎤 Say it"}
        </button>
        <label className="keypad-check">
          <input type="checkbox" checked={keepListening} onChange={(e) => setKeepListening(e.target.checked)} />
          Keep listening (hands-free; say &ldquo;stop listening&rdquo; to end)
        </label>
      </div>
      {heard && <p className="writer-heard">Heard: &ldquo;{heard}&rdquo;</p>}
      {note && <p className="writer-note" role="status">{note}</p>}

      <ol className="writer-lines" aria-label="Your working">
        {lines.map((l, i) => (
          <li key={l.id} className={i === active ? "active" : ""}>
            <span className="line-no" aria-hidden="true">{i + 1}</span>
            <MathLine
              ref={(h) => { refs.current[l.id] = h; }}
              value={l.latex}
              label={`Line ${i + 1} of your working`}
              onChange={(v) => setLine(i, v)}
              onFocus={() => setActive(i)}
            />
            <button className="link" onClick={() => deleteLine(i)} aria-label={`Delete line ${i + 1}`}>✕</button>
          </li>
        ))}
      </ol>

      <div className="writer-actions">
        <button className="btn" onClick={() => addLine()}>↵ New line</button>
        <button className="btn" onClick={readLine}>🔊 Read line</button>
        <button className="btn" onClick={graphLine}>📈 Graph line</button>
        <button className="btn" onClick={() => void saveCard()}>Save line as card</button>
        <button className="btn" onClick={() => void navigator.clipboard?.writeText(working.join("\n"))}>Copy as LaTeX</button>
        {onAsk && working.length > 0 && (
          <button className="btn" onClick={() => onAsk(`Can you check my working?\n\n${working.map((w) => `$${w}$`).join("\n\n")}`)}>
            Ask the tutor
          </button>
        )}
        {onInsert && (
          <button className="send" onClick={insertAll} disabled={!working.length}>Insert into my working</button>
        )}
      </div>

      {graph && <GraphView fn={graph.fn} label={graph.label} />}

      <Keypad level={level} onKey={onKey} />
    </div>
  );
}
