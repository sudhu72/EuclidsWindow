import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import MathWriter from "./MathWriter";
import { blankLines, newLineId, type WriterLine } from "./writerLines";
import TwoViews from "./TwoViews";
import { figureViews } from "./crossViews";
import GridPaper, { newGrid, type GridHandle, type GridState } from "./GridPaper";
import Keypad, { type Key } from "./Keypad";
import { GeometryView } from "./Diagrams";
import { applyCommand, buildFigure, fmt, placedPoints, toRoomCommands, type Figure } from "./geometry";
import { openRoom } from "./euclidLink";
import { useLevel } from "./level";
import { voice } from "./voice";
import { announce } from "./announce";

const LinAlgPanel = lazy(() => import("./LinAlgPanel"));

type Panel = "working" | "grid" | "geometry" | "linalg";
const DRAFT_KEY = "ew.write.v1";

interface Draft {
  lines: WriterLine[];
  grid: GridState;
  commands: string[];
}

function loadDraft(): Draft {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
    if (d?.lines?.length && d?.grid?.cells) return { lines: d.lines, grid: d.grid, commands: d.commands ?? [] };
  } catch { /* a fresh page */ }
  return { lines: blankLines(), grid: newGrid(), commands: [] };
}

const GEO_EXAMPLES = ["point A at 0 0", "point B at 4 0", "point C at 0 3", "triangle A B C", "angle B A C", "circle A 2", "midpoint M of B C", "move C to 1 4"];
const GRID_CHAR: Record<string, string> = { "\\times ": "×", "\\div ": "÷", "-": "−" };

/**
 * Write: maths without a pen. Lines of working (voice, keypad with switch
 * scanning, or keyboard), grid paper for column arithmetic, and geometry
 * built from spoken or typed commands. The draft stays in this browser.
 */
export default function Write({ onAsk }: { onAsk: (q: string) => void }) {
  const [level] = useLevel();
  const [panel, setPanel] = useState<Panel>("working");
  const initial = useMemo(loadDraft, []);
  const [lines, setLines] = useState<WriterLine[]>(initial.lines);
  const [grid, setGrid] = useState<GridState>(initial.grid);
  const [commands, setCommands] = useState<string[]>(initial.commands);
  const gridRef = useRef<GridHandle>(null);
  const [alsoGraph, setAlsoGraph] = useState<string[]>([]);

  // The two panels hand work to each other: an equation's figure to
  // Geometry, a figure's sides and circles to the graph.
  function toGeometry(steps: string[]) {
    setCommands((c) => [...c, ...steps]);
    setPanel("geometry");
    announce("Built in the Geometry panel.");
  }
  function toGraph(equations: string[]) {
    const added = equations.map((latex) => ({ id: newLineId(), latex }));
    setLines((ls) => [...ls.filter((l) => l.latex.trim()), ...added]);
    setAlsoGraph(added.map((l) => l.id));
    setPanel("working");
    announce(`Added ${added.length} equation${added.length > 1 ? "s" : ""} and graphed ${added.length > 1 ? "them" : "it"}.`);
  }

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ lines, grid, commands }));
    } catch { /* draft just isn't kept */ }
  }, [lines, grid, commands]);

  return (
    <div className="lesson write">
      <div className="lesson-bar">
        <strong style={{ flex: 1 }}>Write maths, no pen needed</strong>
        <div className="pr-mode" role="tablist" aria-label="Writing tools">
          {([["working", "Working"], ["grid", "Grid paper"], ["geometry", "Geometry"], ["linalg", "Vectors, matrices, ℂ"]] as [Panel, string][]).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={panel === id} className={panel === id ? "on" : ""} onClick={() => setPanel(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="lesson-body">
        {/* Kept mounted while hidden, so the graph and its sliders survive a trip to Geometry. */}
        <div hidden={panel !== "working"}>
          <>
            <p className="dsub">
              Say it (&ldquo;x squared plus three x equals ten&rdquo;), use the keypad, or type. Say &ldquo;new
              line&rdquo;, &ldquo;read it&rdquo;, &ldquo;undo&rdquo;, or &ldquo;graph one and two&rdquo; to plot several
              lines together.
            </p>
            <MathWriter level={level} lines={lines} onLines={setLines} onAsk={onAsk} onToGeometry={toGeometry} alsoGraph={alsoGraph} visible={panel === "working"} />
          </>
        </div>
        {panel === "grid" && (
          <>
            <p className="dsub">
              Every digit gets its own square, so columns stay lined up. Use the arrow keys and digits, the keypad,
              or say the digits.
            </p>
            <GridPaper ref={gridRef} grid={grid} onChange={setGrid} />
            <GridVoice onDigits={(s) => { for (const ch of s) gridRef.current?.type(ch); }} />
            <Keypad
              level="kids"
              onKey={(key: Key) => {
                const a = key.action;
                if ("insert" in a && a.insert.length <= 6 && !a.insert.includes("#")) gridRef.current?.type(GRID_CHAR[a.insert] ?? a.insert);
                else if ("cmd" in a && a.cmd === "moveToPreviousChar") gridRef.current?.move(-1);
                else if ("cmd" in a && a.cmd === "moveToNextChar") gridRef.current?.move(1);
                else if ("cmd" in a && a.cmd === "deleteBackward") gridRef.current?.erase();
                else if ("act" in a && a.act === "newline") gridRef.current?.move(0, 1);
              }}
            />
          </>
        )}
        {panel === "geometry" && (
          <>
            <RoomNote commands={commands} />
            <GeometryPanel commands={commands} onCommands={setCommands} onAsk={onAsk} onToGraph={toGraph} />
          </>
        )}
        {panel === "linalg" && (
          <Suspense fallback={<p className="set-hint">Loading…</p>}>
            <LinAlgPanel
              onAsk={onAsk}
              onInsert={(latexLines) => {
                setLines((ls) => [...ls.filter((l) => l.latex.trim()), ...latexLines.map((latex) => ({ id: newLineId(), latex }))]);
                setPanel("working");
                announce("Inserted into Working.");
              }}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}

/** Say digits into the grid ("three four five"). */
function GridVoice({ onDigits }: { onDigits: (s: string) => void }) {
  const [listening, setListening] = useState(false);
  async function go() {
    await voice.startDictation(
      (t) => {
        const s = t.toLowerCase()
          .replace(/\b(zero|oh)\b/g, "0").replace(/\bone\b/g, "1").replace(/\btwo\b/g, "2").replace(/\bthree\b/g, "3")
          .replace(/\bfour\b/g, "4").replace(/\bfive\b/g, "5").replace(/\bsix\b/g, "6").replace(/\bseven\b/g, "7")
          .replace(/\beight\b/g, "8").replace(/\bnine\b/g, "9").replace(/\bplus\b/g, "+").replace(/\bminus\b/g, "−")
          .replace(/\btimes\b/g, "×").replace(/\bequals\b/g, "=").replace(/[^0-9+−×÷=.]/g, "");
        if (s) { onDigits(s); announce(`Wrote ${s.split("").join(" ")}`); }
        else announce("Didn't hear any digits.", true);
      },
      setListening,
      (m) => announce(m, true)
    );
  }
  return (
    <button className={`say small ${listening ? "on" : ""}`} onClick={() => void go()} aria-pressed={listening}>
      {listening ? "■ Listening…" : "🎤 Say digits"}
    </button>
  );
}

/**
 * This panel places points by coordinates; the Compass Room builds figures
 * with straightedge and compass only. Offer the room, and carry the figure.
 */
function RoomNote({ commands }: { commands: string[] }) {
  const { commands: room, skipped } = useMemo(() => toRoomCommands(buildFigure(commands)), [commands]);
  return (
    <p className="geo-room">
      📐 Here you place points by coordinates. To build figures the way Euclid did, with a straightedge and compass and
      no measuring, use the <button className="link" onClick={() => openRoom()}>Compass Room</button>.
      {room.length > 0 && (
        <>
          {" "}<button className="btn" onClick={() => { openRoom("free", room); }}>Take this figure to the Compass Room →</button>
          {skipped > 0 && <span className="set-hint"> ({skipped === 1 ? "One step has" : `${skipped} steps have`} no straightedge-and-compass equivalent, such as a circle of a stated radius, and {skipped === 1 ? "stays" : "stay"} here.)</span>}
        </>
      )}
    </p>
  );
}

/** The geometry builder: also embedded in Practice as a problem's figure. */
export function GeometryPanel({ commands, onCommands, onAsk, onToGraph }: {
  commands: string[];
  onCommands: (c: string[]) => void;
  onAsk: (q: string) => void;
  onToGraph?: (equations: string[]) => void;
}) {
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [messageOk, setMessageOk] = useState(true);
  const [listening, setListening] = useState(false);

  // The figure is always rebuilt from the command list, so removing a command undoes it.
  const fig = useMemo(() => buildFigure(commands), [commands]);

  // Dragging (or arrow-keying) a point rewrites the step that placed it, so the
  // construction steps stay a clean record of the figure.
  const placed = useMemo(() => placedPoints(commands), [commands]);
  const movable = useMemo(() => Object.fromEntries(Object.keys(placed).map((n) => [n, true])), [placed]);
  function movePoint(name: string, x: number, y: number, done: boolean) {
    const i = placed[name];
    if (i === undefined) return;
    const next = commands.slice();
    next[i] = `point ${name} at ${fmt(x)} ${fmt(y)}`;
    onCommands(next);
    if (done) {
      const msg = `Moved ${name} to (${fmt(x)}, ${fmt(y)}).`;
      setMessage(msg);
      setMessageOk(true);
      announce(msg);
    }
  }

  function run(cmd: string) {
    const c = cmd.trim();
    if (!c) return;
    // Try the step on a copy first, so a step that fails leaves no trace.
    const trial: Figure = { points: { ...fig.points }, shapes: [...fig.shapes] };
    const r = applyCommand(trial, c);
    setMessage(r.message);
    setMessageOk(r.ok);
    announce(r.message, !r.ok);
    if (r.ok) {
      onCommands([...commands, c]);
      setText("");
    }
  }

  async function listen() {
    await voice.startDictation((t) => run(t), setListening, (m) => { setMessage(m); setMessageOk(false); announce(m, true); });
  }

  return (
    <div className="geo">
      <p className="dsub">
        Build a figure by saying or typing what to construct. It&rsquo;s drawn to scale, and described in words with
        every length and angle.
      </p>
      <form className="ask-row" onSubmit={(e) => { e.preventDefault(); run(text); }}>
        <button type="button" className={`say small ${listening ? "on" : ""}`} onClick={() => void listen()} aria-pressed={listening}>
          {listening ? "■ Listening…" : "🎤 Say it"}
        </button>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder='e.g. "point A at 0 0" or "triangle A B C"' aria-label="Geometry command" />
        <button type="submit" className="send" disabled={!text.trim()}>Add</button>
      </form>
      {message && <p className={`writer-note ${messageOk ? "ok" : ""}`} role="status">{message}</p>}
      <div className="chips" aria-label="Examples">
        {GEO_EXAMPLES.map((ex) => <button key={ex} className="chip" onClick={() => run(ex)}>{ex}</button>)}
      </div>
      <GeometryView fig={fig} movable={movable} onMove={movePoint} />
      <TwoViews title="The algebra of this figure" views={figureViews(fig)} onAsk={onAsk} onToGraph={onToGraph} />
      {commands.length > 0 && (
        <details className="geo-steps" open>
          <summary>Construction steps ({commands.length})</summary>
          <ol>
            {commands.map((c, i) => (
              <li key={i}>
                {c}{" "}
                <button className="link" onClick={() => onCommands(commands.filter((_, j) => j !== i))} aria-label={`Remove step ${i + 1}: ${c}`}>remove</button>
              </li>
            ))}
          </ol>
          <button className="btn" onClick={() => onCommands([])}>Start again</button>
        </details>
      )}
    </div>
  );
}
