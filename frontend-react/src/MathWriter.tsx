import { useEffect, useMemo, useRef, useState } from "react";
import MathLine, { type MathLineHandle } from "./MathLine";
import Keypad, { type Key } from "./Keypad";
import Grapher, { type GraphItem } from "./Grapher";
import { classify, params, type Env, type Plot } from "./graphMath";
import { graphCommand, spokenToLatex, voiceCommand } from "./spokenMath";
import { voice } from "./voice";
import { announce } from "./announce";
import { createCard } from "./cardsApi";
import Markdown from "./Markdown";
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
  onToGeometry,
  alsoGraph,
  visible = true,
}: {
  /** False while hidden behind another panel (its keypad stops listening). */
  visible?: boolean;
  /** Carry an equation's figure into the Geometry panel. */
  onToGeometry?: (steps: string[]) => void;
  /** Line ids to put on the graph (equations sent over from Geometry). */
  alsoGraph?: string[];
  level: string;
  lines: WriterLine[];
  onLines: (lines: WriterLine[]) => void;
  /** Where the working goes, e.g. Practice's Execute box. */
  onInsert?: (latexLines: string[]) => void;
  onAsk?: (question: string) => void;
}) {
  const [active, setActive] = useState(0);
  const refs = useRef<Record<string, MathLineHandle | null>>({});
  // Lines on the graph, by id: the curves follow the lines as they're edited.
  const [graphed, setGraphed] = useState<string[]>([]);
  const graphedRef = useRef(graphed);
  graphedRef.current = graphed;
  useEffect(() => {
    if (alsoGraph?.length) setGraphed((g) => [...g, ...alsoGraph.filter((id) => !g.includes(id))]);
  }, [alsoGraph]);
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

  /** Put lines (1-based numbers) on the graph; says which can't be graphed. */
  function addToGraph(nums: number[]) {
    const ls = linesRef.current;
    const ok: string[] = [];
    const bad: string[] = [];
    for (const n of nums) {
      const line = ls[n - 1];
      if (!line) { bad.push(`there's no line ${n}`); continue; }
      try {
        const p = classify(line.latex);
        if (p.kind === "define") { bad.push(`line ${n} sets ${p.name}; its slider is under the graph`); continue; }
        ok.push(line.id);
      } catch (e) {
        bad.push(`line ${n}: ${(e as Error).message}`);
      }
    }
    if (ok.length) setGraphed((g) => [...g, ...ok.filter((id) => !g.includes(id))]);
    const msg = [ok.length ? `Graphing line${ok.length > 1 ? "s" : ""} ${nums.filter((n) => ok.includes(ls[n - 1]?.id)).join(" and ")}.` : "", bad.length ? `Can't graph ${bad.join("; ")}` : ""].filter(Boolean).join(" ");
    setNote(bad.length ? msg : "");
    announce(msg, !ok.length);
  }
  function removeFromGraph(id: string) {
    setGraphed((g) => g.filter((x) => x !== id));
  }
  /** The current line on or off the graph (the keypad key, "graph it", the button). */
  function graphLine() {
    const line = linesRef.current[activeRef.current];
    if (!line) return;
    if (graphedRef.current.includes(line.id)) {
      removeFromGraph(line.id);
      announce(`Line ${activeRef.current + 1} removed from the graph.`);
    } else addToGraph([activeRef.current + 1]);
  }
  function graphAll() {
    const graphable = linesRef.current.map((l, i) => ({ l, i })).filter(({ l }) => { try { return classify(l.latex).kind !== "define"; } catch { return false; } });
    if (!graphable.length) { setNote("None of the lines can be graphed yet. Write one as y = …"); return; }
    addToGraph(graphable.map(({ i }) => i + 1));
  }
  function clearGraph() {
    setGraphed([]);
    announce("Graph cleared.");
  }

  // What every line means to the grapher (edits redraw the graph).
  const parsed = useMemo(() => lines.map((l) => { try { return classify(l.latex); } catch { return null; } }), [lines]);
  const items: GraphItem[] = useMemo(() => {
    const out: GraphItem[] = [];
    lines.forEach((l, i) => {
      const p = parsed[i];
      if (graphed.includes(l.id) && p && p.kind !== "define") out.push({ id: l.id, label: `Line ${i + 1}`, latex: l.latex, plot: p });
    });
    return out;
  }, [lines, parsed, graphed]);

  // Sliders, Desmos-style: every letter a graphed line needs (m and b in
  // y = mx + b). A line "m = 2" defines it, and its slider rewrites that line.
  const [sliderVals, setSliderVals] = useState<Env>({});
  const defined: Record<string, { value: number; index: number }> = {};
  parsed.forEach((p, i) => { if (p?.kind === "define") defined[p.name] = { value: p.value, index: i }; });
  const needed = [...new Set(items.flatMap((it) => params(it.plot as Plot)))].sort();
  const env: Env = {};
  for (const name of needed) env[name] = defined[name]?.value ?? sliderVals[name] ?? 1;
  function setParam(name: string, v: number) {
    const def = defined[name];
    if (def) refs.current[lines[def.index].id]?.set(`${name}=${v}`);
    else setSliderVals((s) => ({ ...s, [name]: v }));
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
    const g = graphCommand(text);
    if (g) {
      if ("clear" in g) return clearGraph();
      if ("all" in g) return graphAll();
      return addToGraph(g.lines);
    }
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
            <button
              className={`line-graph ${graphed.includes(l.id) ? "on" : ""}`}
              onClick={() => (graphed.includes(l.id) ? removeFromGraph(l.id) : addToGraph([i + 1]))}
              aria-pressed={graphed.includes(l.id)}
              aria-label={graphed.includes(l.id) ? `Remove line ${i + 1} from the graph` : `Graph line ${i + 1}`}
              title={graphed.includes(l.id) ? "On the graph: click to remove" : "Add to the graph"}
            >
              📈
            </button>
            <button className="link" onClick={() => deleteLine(i)} aria-label={`Delete line ${i + 1}`}>✕</button>
          </li>
        ))}
      </ol>

      <div className="writer-actions">
        <button className="btn" onClick={() => addLine()}>↵ New line</button>
        <button className="btn" onClick={readLine}>🔊 Read line</button>
        <button className="btn" onClick={graphLine}>
          {graphed.includes(lines[active]?.id) ? "Remove line from graph" : "📈 Graph line"}
        </button>
        {lines.length > 1 && <button className="btn" onClick={graphAll}>Graph all</button>}
        {graphed.length > 0 && <button className="btn" onClick={clearGraph}>Clear graph</button>}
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

      {items.length > 0 && needed.length > 0 && (
        <div className="sliders" aria-label="Sliders">
          {needed.map((name) => (
            <label key={name} className="slider-row">
              <span>
                <Markdown>{`$${name}=${env[name]}$`}</Markdown>
              </span>
              <input
                type="range" min={-10} max={10} step={0.1} value={env[name]}
                onChange={(e) => setParam(name, Number(e.target.value))}
                aria-label={`${name}, now ${env[name]}`}
              />
              <input
                type="number" step={0.1} value={env[name]} className="slider-num"
                onChange={(e) => e.target.value !== "" && setParam(name, Number(e.target.value))}
                aria-label={`${name} value`}
              />
            </label>
          ))}
          <span className="set-hint">{defined && Object.keys(defined).length ? "Sliders for letters set by a line (like m = 2) change that line." : "Write a line like m = 2 to keep a value."}</span>
        </div>
      )}
      {items.length > 0 && <Grapher items={items} env={env} onAsk={onAsk} onToGeometry={onToGeometry} />}

      <Keypad level={level} onKey={onKey} active={visible} />
    </div>
  );
}
