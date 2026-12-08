import { useEffect, useMemo, useRef, useState } from "react";
import Markdown from "./Markdown";
import { MicButton, SpeakButton } from "./VoiceControls";
import { announce } from "./announce";
import {
  describeScene, det, num, opsFor, parseCommand, runOp, spokenValue, texValue,
  type Cx, type Item, type Result, type Value,
} from "./linalg";

const START: Item[] = [
  { name: "A", value: { kind: "matrix", m: [[2, 1], [1, 3]] } },
  { name: "u", value: { kind: "vector", v: [1, 1] } },
  { name: "z", value: { kind: "complex", z: [3, 4] } },
];
const KIND_LABEL = { matrix: "matrix", vector: "vector", complex: "complex number", scalar: "number", cxlist: "list" } as const;

function freshName(items: Item[], kind: Value["kind"]): string {
  const pool = kind === "matrix" ? "ABCDEFGHMNPQ" : kind === "vector" ? "uvwabcpqrs" : "zwpqrs";
  return [...pool].find((c) => !items.some((i) => i.name === c)) ?? `${pool[0]}${items.length}`;
}

/**
 * Vectors, matrices and complex numbers, worked and seen together.
 * Everything can be done without a pen or a fine pointer: values are set
 * with − / + steppers or typed (arrow keys move between cells), commands
 * can be spoken, operations are buttons, and the picture is always also
 * described in words.
 */
export default function LinAlgPanel({ onInsert, onAsk }: { onInsert: (latexLines: string[]) => void; onAsk: (q: string) => void }) {
  const [items, setItems] = useState<Item[]>(START);
  const [editing, setEditing] = useState<string | null>("A");
  const [first, setFirst] = useState("A");
  const [second, setSecond] = useState("u");
  const [power, setPower] = useState(3);
  const [result, setResult] = useState<Result | null>(null);
  const [message, setMessage] = useState("");
  const [cmd, setCmd] = useState("");
  const [t, setT] = useState(1); // 0 = identity, 1 = the matrix: the transformation, animated

  const a = items.find((i) => i.name === first);
  const b = items.find((i) => i.name === second);
  const ops = [...opsFor(a?.value), ...opsFor(a?.value, b?.value)];

  function setItem(item: Item) {
    setItems((its) => (its.some((i) => i.name === item.name) ? its.map((i) => (i.name === item.name ? item : i)) : [...its, item]));
  }
  function add(kind: "matrix" | "vector" | "complex") {
    const name = freshName(items, kind);
    const value: Value = kind === "matrix" ? { kind, m: [[1, 0], [0, 1]] } : kind === "vector" ? { kind, v: [1, 0] } : { kind, z: [1, 0] };
    setItem({ name, value });
    setEditing(name);
    announce(`Added ${KIND_LABEL[kind]} ${name}. Edit its entries below.`);
  }
  function run(op: string, args: string[], n?: number, into?: string) {
    try {
      const r = runOp(op, items, args, n);
      setResult(r);
      setMessage("");
      announce(r.spoken);
      if (into && r.value.kind !== "scalar" && r.value.kind !== "cxlist") {
        const name = r.value.kind === "matrix" ? into.toUpperCase() : into.toLowerCase();
        setItem({ name, value: r.value });
      }
    } catch (e) {
      setMessage((e as Error).message);
      announce((e as Error).message, true);
    }
  }
  function doCommand(text: string) {
    if (!text.trim()) return;
    try {
      const c = parseCommand(text, items);
      if ("set" in c) {
        setItem(c.set);
        setEditing(c.set.name);
        setMessage(`Set ${c.set.name}: ${spokenValue(c.set.value)}.`);
        announce(`Set ${c.set.name} to ${spokenValue(c.set.value)}.`);
      } else {
        run(c.run, c.args, c.n, c.into);
        setFirst(c.args[0]);
        if (c.args[1]) setSecond(c.args[1]);
      }
      setCmd("");
    } catch (e) {
      setMessage((e as Error).message);
      announce((e as Error).message, true);
    }
  }
  function keep() {
    if (!result || result.value.kind === "scalar" || result.value.kind === "cxlist") return;
    const name = freshName(items, result.value.kind);
    setItem({ name, value: result.value });
    announce(`Kept the result as ${name}.`);
  }

  // The picture follows what is being worked on: a matrix shows its
  // transformation (and the vectors it moves), a vector shows vectors, a
  // complex number shows the Argand plane. One idea per picture.
  const mode = a?.value.kind === "complex" ? "complex" : a?.value.kind === "vector" ? "vector" : "matrix";
  const shown = items.filter((i) => (mode === "complex" ? i.value.kind === "complex" : i.value.kind === "vector"));
  const focusMatrix = [a, ...items].find((i) => i?.value.kind === "matrix" && i.value.m.length === 2 && i.value.m[0].length === 2);
  const description = useMemo(() => describeScene(shown, mode === "matrix" ? focusMatrix : undefined, result ?? undefined), [shown, mode, focusMatrix, result]);

  return (
    <div className="la">
      <p className="dsub">
        Set up matrices, vectors and complex numbers, then operate on them and watch the picture change. Say or type
        commands such as &ldquo;matrix A row 1 2 1 row 2 1 3&rdquo;, &ldquo;A times u&rdquo;, &ldquo;det A&rdquo;,
        &ldquo;z times w&rdquo; or &ldquo;cube roots of z&rdquo;.
      </p>

      <form className="ask-row la-cmd" onSubmit={(e) => { e.preventDefault(); doCommand(cmd); }}>
        <MicButton onDictate={(text) => { setCmd(text); doCommand(text); }} />
        <input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="Say or type a command, e.g. A times u" aria-label="Command" />
        <button className="send" type="submit">Do it</button>
      </form>
      {message && <p className="writer-note" role="status">{message}</p>}

      <div className="la-cols">
        <section className="la-items" aria-label="Your matrices, vectors and complex numbers">
          <div className="la-add" role="group" aria-label="Add a value">
            <button className="btn" onClick={() => add("matrix")}>+ Matrix</button>
            <button className="btn" onClick={() => add("vector")}>+ Vector</button>
            <button className="btn" onClick={() => add("complex")}>+ Complex number</button>
          </div>
          {items.map((it) => (
            <article key={it.name} className={`la-item ${editing === it.name ? "on" : ""}`}>
              <div className="la-item-head">
                <strong>{it.name}</strong> <span className="set-hint">{KIND_LABEL[it.value.kind]}</span>
                <Markdown>{`$${it.name} = ${texValue(it.value)}$`}</Markdown>
                <span className="la-item-tools">
                  <SpeakButton text={`${it.name} is ${spokenValue(it.value)}`} />
                  <button className="link" onClick={() => setEditing(editing === it.name ? null : it.name)} aria-expanded={editing === it.name}>
                    {editing === it.name ? "Done" : "Edit"}
                  </button>
                  <button className="link" onClick={() => { setItems((its) => its.filter((i) => i.name !== it.name)); announce(`Removed ${it.name}.`); }} aria-label={`Remove ${it.name}`}>✕</button>
                </span>
              </div>
              {editing === it.name && <Editor item={it} onChange={setItem} />}
            </article>
          ))}
        </section>

        <section className="la-view" aria-label="The picture">
          <Plane items={shown} focus={mode === "matrix" ? focusMatrix : undefined} result={result} t={t} complexAxes={mode === "complex"} />
          <p className="set-hint">Showing {mode === "matrix" ? `what ${focusMatrix?.name ?? "a 2×2 matrix"} does to the plane` : mode === "vector" ? "the vectors" : "the complex plane"}; pick another value as &ldquo;First&rdquo; below to switch.</p>
          {mode === "matrix" && focusMatrix && (
            <div className="la-anim">
              <label>
                From I to {focusMatrix.name}{" "}
                <input type="range" min={0} max={1} step={0.05} value={t} onChange={(e) => setT(Number(e.target.value))}
                       aria-label={`Morph from the identity to ${focusMatrix.name}`} aria-valuetext={`${Math.round(t * 100)} percent`} />
              </label>
              <button className="btn" onClick={() => {
                if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setT(1); return; }
                const t0 = performance.now();
                const step = (now: number) => { const k = Math.min(1, (now - t0) / 1600); setT(k); if (k < 1) requestAnimationFrame(step); };
                setT(0); requestAnimationFrame(step);
              }}>▶ Play the transformation</button>
            </div>
          )}
          <p className="la-desc" aria-live="polite">{description}</p>
          <SpeakButton text={description} />
        </section>
      </div>

      <section className="la-ops" aria-label="Operations">
        <h5>Operate</h5>
        <div className="la-pick">
          <label>First <select value={first} onChange={(e) => setFirst(e.target.value)}>{items.map((i) => <option key={i.name} value={i.name}>{i.name} ({KIND_LABEL[i.value.kind]})</option>)}</select></label>
          <label>Second <select value={second} onChange={(e) => setSecond(e.target.value)}>{items.map((i) => <option key={i.name} value={i.name}>{i.name} ({KIND_LABEL[i.value.kind]})</option>)}</select></label>
          {a?.value.kind === "complex" && (
            <label>n <Stepper value={power} onChange={(v) => setPower(Math.max(2, Math.min(12, v)))} label="n for powers and roots" /></label>
          )}
        </div>
        <div className="la-opbtns" role="group" aria-label={`Operations for ${first}${b ? ` and ${second}` : ""}`}>
          {ops.length === 0 && <span className="set-hint">No operation fits these two; pick others.</span>}
          {ops.map((o) => (
            <button key={o.name + o.arity} className="key wide" onClick={() => run(o.name, o.arity === 2 ? [first, second] : [first], power)}
                    title={o.name}>
              {o.arity === 2 ? `${first} ${o.label} ${second}` : o.name === "pow" ? `${first}^${power}` : o.name === "roots" ? `${power}th roots of ${first}` : `${o.label} ${first}`}
            </button>
          ))}
        </div>
      </section>

      {result && (
        <section className="la-result" aria-label="Result">
          <Markdown>{`$$${result.latex}$$`}</Markdown>
          <ol className="la-steps">{result.steps.map((s, i) => <li key={i}><Markdown>{s}</Markdown></li>)}</ol>
          <div className="la-item-tools">
            <SpeakButton text={result.spoken} />
            {result.value.kind !== "scalar" && result.value.kind !== "cxlist" && <button className="btn" onClick={keep}>Keep as a new value</button>}
            <button className="btn" onClick={() => onInsert([`${lhsTex(result, power)} = ${result.latex}`])}>Insert into Working</button>
            <button className="link" onClick={() => onAsk(`Explain, with the picture in mind, what happens when we compute ${result.op} of ${result.args.join(" and ")} where ${result.args.map((n) => `${n} = ${spokenValue(items.find((i) => i.name === n)!.value)}`).join(", ")}.`)}>Why? →</button>
          </div>
        </section>
      )}
    </div>
  );
}

/** The left-hand side of a result in notation: "u \cdot v", "\det A", "z^{3}". */
function lhsTex(r: Result, n: number): string {
  const [x, y] = r.args;
  const bin: Record<string, string> = { add: "+", sub: "-", mul: "", div: "\\div", dot: "\\cdot", cross: "\\times" };
  if (r.op in bin) return `${x} ${bin[r.op]} ${y}`;
  return ({ det: `\\det ${x}`, inv: `${x}^{-1}`, T: `${x}^{T}`, rank: `\\operatorname{rank} ${x}`, eig: `\\lambda(${x})`,
    len: `|${x}|`, angle: `\\angle(${x}, ${y})`, proj: `\\operatorname{proj}_{${y}} ${x}`, conj: `\\bar{${x}}`, arg: `\\arg ${x}`,
    polar: x, pow: `${x}^{${n}}`, roots: `\\sqrt[${n}]{${x}}` } as Record<string, string>)[r.op] ?? x;
}

/** − n + : reachable by switch, dwell or keyboard without typing. */
function Stepper({ value, onChange, label, step = 1 }: { value: number; onChange: (v: number) => void; label: string; step?: number }) {
  return (
    <span className="la-stepper" role="group" aria-label={label}>
      <button type="button" className="key" onClick={() => onChange(value - step)} aria-label={`${label}: decrease`}>−</button>
      <span aria-live="polite">{num(value)}</span>
      <button type="button" className="key" onClick={() => onChange(value + step)} aria-label={`${label}: increase`}>+</button>
    </span>
  );
}

/** Edit a value: every entry is a typed box with − / + beside it; arrow keys move between entries. */
function Editor({ item, onChange }: { item: Item; onChange: (i: Item) => void }) {
  const v = item.value;
  const grid: number[][] = v.kind === "matrix" ? v.m : v.kind === "vector" ? [v.v] : v.kind === "complex" ? [v.z] : [];
  const refs = useRef<(HTMLInputElement | null)[][]>([]);
  const put = (g: number[][]) => {
    const value: Value = v.kind === "matrix" ? { kind: "matrix", m: g } : v.kind === "vector" ? { kind: "vector", v: g[0] } : { kind: "complex", z: g[0] as Cx };
    onChange({ name: item.name, value });
  };
  const setCell = (i: number, j: number, x: number) => put(grid.map((row, a) => row.map((y, b) => (a === i && b === j ? x : y))));
  const label = (i: number, j: number) =>
    v.kind === "matrix" ? `${item.name} row ${i + 1} column ${j + 1}` : v.kind === "vector" ? `${item.name} component ${j + 1}` : `${item.name} ${j === 0 ? "real part" : "imaginary part"}`;
  const resize = (rows: number, cols: number) => {
    rows = Math.max(1, Math.min(4, rows));
    cols = Math.max(v.kind === "vector" ? 2 : 1, Math.min(4, cols));
    put(Array.from({ length: v.kind === "matrix" ? rows : 1 }, (_, i) => Array.from({ length: cols }, (_, j) => grid[i]?.[j] ?? (i === j ? 1 : 0))));
  };
  return (
    <div className="la-editor">
      {v.kind !== "complex" && (
        <div className="la-size">
          {v.kind === "matrix" && <>Rows <Stepper value={grid.length} onChange={(n) => resize(n, grid[0].length)} label={`${item.name} rows`} /></>}
          {v.kind === "matrix" ? " Columns " : " Size "}
          <Stepper value={grid[0].length} onChange={(n) => resize(grid.length, n)} label={v.kind === "matrix" ? `${item.name} columns` : `${item.name} size`} />
        </div>
      )}
      <div className="la-grid" role="grid" aria-label={`${item.name} entries`}>
        {grid.map((row, i) => (
          <div key={i} role="row" className="la-row">
            {v.kind === "complex" && <span className="set-hint">re</span>}
            {row.map((x, j) => (
              <span key={j} role="gridcell" className="la-cell">
                <button type="button" className="key" onClick={() => setCell(i, j, x - 1)} aria-label={`${label(i, j)}: decrease`}>−</button>
                <Cell value={x} label={label(i, j)} inputRef={(el) => { (refs.current[i] ??= [])[j] = el; }}
                      onValue={(n) => setCell(i, j, n)}
                      onMove={(di, dj) => refs.current[i + di]?.[j + dj]?.focus()} />
                <button type="button" className="key" onClick={() => setCell(i, j, x + 1)} aria-label={`${label(i, j)}: increase`}>+</button>
                {v.kind === "complex" && j === 0 && <span className="set-hint">im</span>}
              </span>
            ))}
          </div>
        ))}
      </div>
      {v.kind === "matrix" && v.m.length === v.m[0].length && (
        <p className="set-hint">det {item.name} = {num(det(v.m))}</p>
      )}
    </div>
  );
}

function Cell({ value, label, onValue, onMove, inputRef }: {
  value: number; label: string; onValue: (n: number) => void; onMove: (di: number, dj: number) => void;
  inputRef: (el: HTMLInputElement | null) => void;
}) {
  const [text, setText] = useState(num(value));
  useEffect(() => setText(num(value)), [value]);
  return (
    <input
      ref={inputRef}
      className="la-num"
      value={text}
      inputMode="decimal"
      aria-label={label}
      onChange={(e) => {
        setText(e.target.value);
        const t = e.target.value.trim();
        const n = t.includes("/") ? Number(t.split("/")[0]) / Number(t.split("/")[1]) : Number(t);
        if (t !== "" && t !== "-" && Number.isFinite(n)) onValue(n);
      }}
      onKeyDown={(e) => {
        const mv = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
        const el = e.currentTarget;
        // Left/right move between cells only at the edge of the text, so editing still works.
        if (mv && (mv[0] !== 0 || (mv[1] < 0 ? el.selectionStart === 0 : el.selectionEnd === el.value.length))) {
          e.preventDefault();
          onMove(mv[0], mv[1]);
        }
      }}
    />
  );
}

/** The plane: a matrix's transformation, vectors as arrows, complex numbers on the Argand plane. */
function Plane({ items, focus, result, t, complexAxes }: { items: Item[]; focus?: Item; result: Result | null; t: number; complexAxes: boolean }) {
  const m = focus?.value.kind === "matrix" ? focus.value.m : null;
  // Interpolate from the identity: I + t(M − I).
  const T = m ? [[1 + t * (m[0][0] - 1), t * m[0][1]], [t * m[1][0], 1 + t * (m[1][1] - 1)]] : null;
  const ap = (p: number[]) => (T ? [T[0][0] * p[0] + T[0][1] * p[1], T[1][0] * p[0] + T[1][1] * p[1]] : p);
  const pts: number[][] = [];
  const vectors = items.filter((i) => i.value.kind === "vector" && i.value.v.length >= 2).map((i) => ({ name: i.name, p: (i.value as { v: number[] }).v.slice(0, 2) }));
  const complexes = items.filter((i) => i.value.kind === "complex").map((i) => ({ name: i.name, p: (i.value as { z: Cx }).z as number[] }));
  const res = result?.value;
  const resPts: number[][] = res?.kind === "vector" ? [res.v.slice(0, 2)] : res?.kind === "complex" ? [res.z] : res?.kind === "cxlist" ? res.zs : [];
  if (T) pts.push(ap([1, 0]), ap([0, 1]), ap([1, 1]), ...vectors.map((v) => ap(v.p)));
  pts.push(...vectors.map((v) => v.p), ...complexes.map((c) => c.p), ...resPts, [1, 1]);
  const R = Math.max(2, Math.ceil(Math.max(...pts.flat().map((x) => Math.abs(x)).filter(Number.isFinite)) + 0.5));
  const S = 360, k = S / (2 * R);
  const X = (x: number) => S / 2 + x * k, Y = (y: number) => S / 2 - y * k;
  const arrow = (p: number[], color: string, label: string, from: number[] = [0, 0], dashed = false) => {
    const [x1, y1, x2, y2] = [X(from[0]), Y(from[1]), X(p[0]), Y(p[1])];
    const ang = Math.atan2(y2 - y1, x2 - x1), h = 9;
    return (
      <g key={label + color}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={2.5} strokeDasharray={dashed ? "5 4" : undefined} />
        <polygon points={`${x2},${y2} ${x2 - h * Math.cos(ang - 0.4)},${y2 - h * Math.sin(ang - 0.4)} ${x2 - h * Math.cos(ang + 0.4)},${y2 - h * Math.sin(ang + 0.4)}`} fill={color} />
        <text x={x2 + 6} y={y2 - 6} fontSize={13} fill={color} fontWeight={600}>{label}</text>
      </g>
    );
  };
  const gridLines = [];
  for (let g = -R; g <= R; g++) {
    gridLines.push(<line key={`v${g}`} x1={X(g)} y1={0} x2={X(g)} y2={S} stroke={g === 0 ? "#57534e" : "#e7e5e4"} strokeWidth={g === 0 ? 1.4 : 1} />);
    gridLines.push(<line key={`h${g}`} x1={0} y1={Y(g)} x2={S} y2={Y(g)} stroke={g === 0 ? "#57534e" : "#e7e5e4"} strokeWidth={g === 0 ? 1.4 : 1} />);
  }
  const transformed = [];
  if (T) for (let g = -R; g <= R; g++) {
    const [a1, a2, b1, b2] = [ap([g, -R]), ap([g, R]), ap([-R, g]), ap([R, g])];
    transformed.push(<line key={`tv${g}`} x1={X(a1[0])} y1={Y(a1[1])} x2={X(a2[0])} y2={Y(a2[1])} stroke="#fde68a" strokeWidth={0.8} opacity={0.8} />);
    transformed.push(<line key={`th${g}`} x1={X(b1[0])} y1={Y(b1[1])} x2={X(b2[0])} y2={Y(b2[1])} stroke="#fde68a" strokeWidth={0.8} opacity={0.8} />);
  }
  const sq = T ? [[0, 0], ap([1, 0]), ap([1, 1]), ap([0, 1])] : [];
  return (
    <svg className="la-plane" viewBox={`0 0 ${S} ${S}`} role="img" aria-label="Plane: see the description below">
      {gridLines}
      {transformed}
      {T && <polygon points={sq.map((p) => `${X(p[0])},${Y(p[1])}`).join(" ")} fill="rgba(245,158,11,0.25)" stroke="#d97706" strokeWidth={2} />}
      {T && arrow(ap([1, 0]), "#16a34a", `${focus!.name}e₁`)}
      {T && arrow(ap([0, 1]), "#9333ea", `${focus!.name}e₂`)}
      {vectors.map((v) => arrow(v.p, "#2563eb", v.name))}
      {T && vectors.map((v) => arrow(ap(v.p), "#1d4ed8", `${focus!.name}${v.name}`, [0, 0], true))}
      {complexes.map((c) => (
        <g key={c.name}>
          <circle cx={X(0)} cy={Y(0)} r={Math.hypot(c.p[0], c.p[1]) * k} fill="none" stroke="#f9a8d4" strokeDasharray="3 4" />
          {arrow(c.p, "#db2777", c.name)}
        </g>
      ))}
      {res?.kind === "cxlist" && res.zs.length > 2 && (
        <polygon points={res.zs.map((p) => `${X(p[0])},${Y(p[1])}`).join(" ")} fill="rgba(220,38,38,0.08)" stroke="#dc2626" />
      )}
      {resPts.map((p, i) => <g key={`r${i}`}>{arrow(p, "#dc2626", res?.kind === "cxlist" ? `${i + 1}` : "result")}</g>)}
      <text x={S - 18} y={Y(0) - 6} fontSize={12} fill="#57534e">{complexAxes ? "Re" : "x"}</text>
      <text x={X(0) + 6} y={14} fontSize={12} fill="#57534e">{complexAxes ? "Im" : "y"}</text>
    </svg>
  );
}
