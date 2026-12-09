import { Suspense, lazy, useEffect, useState } from "react";
import { angleAt, buildFigure, describeFigure, dist, fmt, radius, type Figure } from "./geometry";
import { openEuclid, openRoom } from "./euclidLink";
import { problemsForRef } from "./roomProblems";
import { announce } from "./announce";

// The Write tab's builder (voice, keypad commands, drag, dwell, arrow keys,
// "the algebra of this figure"), loaded only when a figure is opened.
const GeometryPanel = lazy(() => import("./Write").then((m) => ({ default: m.GeometryPanel })));

export interface FigureCheck {
  given: string;
  ok: boolean;
  found: string;
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.005);

/**
 * Does the figure match the problem? A labelled given ("AB = 10", "angle ABC
 * = 40°") must hold for those very points; any other number must appear
 * among the figure's lengths, radii or angles.
 */
export function checkFigure(problemText: string, fig: Figure): FigureCheck[] {
  const text = problemText.replace(/\\angle\s*/g, "angle ").replace(/[$\\{}]/g, " ").replace(/\^\s*circ|°/g, "°");
  const pts = Object.keys(fig.points);
  const out: FigureCheck[] = [];
  const used = new Set<string>();
  // Labelled givens first.
  for (const m of text.matchAll(/\b(?:angle\s+)?([A-Z])([A-Z])([A-Z])?\s*=\s*(\d+(?:\.\d+)?)\s*(°)?/g)) {
    const [whole, a, b, c, num, deg] = m;
    const n = Number(num);
    used.add(num);
    const isAngle = !!c || !!deg || /angle/i.test(whole);
    if (isAngle && c) {
      if (![a, b, c].every((p) => p in fig.points)) { out.push({ given: `∠${a}${b}${c} = ${num}°`, ok: false, found: `points ${a}, ${b}, ${c} aren't all in your figure yet` }); continue; }
      const v = angleAt(fig, a, b, c);
      out.push({ given: `∠${a}${b}${c} = ${num}°`, ok: near(v, n), found: `your ∠${a}${b}${c} is ${fmt(v)}°` });
    } else if (!isAngle) {
      if (!(a in fig.points && b in fig.points)) { out.push({ given: `${a}${b} = ${num}`, ok: false, found: `points ${a} and ${b} aren't both in your figure yet` }); continue; }
      const v = dist(fig, a, b);
      out.push({ given: `${a}${b} = ${num}`, ok: near(v, n), found: `your ${a}${b} is ${fmt(v)}` });
    }
  }
  // Every other number: somewhere among the figure's measurements.
  const measures: [string, number][] = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) measures.push([`${pts[i]}${pts[j]}`, dist(fig, pts[i], pts[j])]);
  for (const s of fig.shapes) if (s.kind === "circle" && s.c in fig.points) measures.push([`radius about ${s.c}`, radius(fig, s)]);
  for (const b of pts) for (const a of pts) for (const c of pts)
    if (a < c && a !== b && c !== b) measures.push([`∠${a}${b}${c}`, angleAt(fig, a, b, c)]);
  for (const num of new Set(text.match(/\d+(?:\.\d+)?/g) ?? [])) {
    if (used.has(num)) continue;
    const n = Number(num);
    if (!n) continue;
    const hit = measures.find(([, v]) => near(v, n));
    out.push({ given: num, ok: !!hit, found: hit ? `${hit[0]} = ${fmt(hit[1])}` : "not in your figure yet" });
  }
  return out;
}

/** Is this a problem that wants a figure? */
export function isGeometry(subject: string, elements: string[] = []): boolean {
  return /geometr|triangle|circle|angle/i.test(subject) || elements.some((e) => /^(I|II|III|IV|VI)\./.test(e));
}

/**
 * A figure beside the grid: geometry is understood by drawing it. The learner
 * builds it by voice, typed steps, drag or dwell; its measured facts (lengths,
 * angles, right angles) can be copied into Have, the "what do I know" box.
 */
export function FigurePanel({ problemId, problemText, open, onToHave, onFacts, onAsk, initial = [] }: {
  problemId: string;
  /** Construction steps to start from (a proof exercise's figure). */
  initial?: string[];
  problemText: string;
  open: boolean;
  onToHave: (text: string) => void;
  /** The figure's facts, for the tutor to see alongside the grid. */
  onFacts: (facts: string) => void;
  onAsk: (q: string) => void;
}) {
  const [commands, setCommands] = useState<string[]>([]);
  const [checked, setChecked] = useState<FigureCheck[] | null>(null);
  useEffect(() => { setCommands(initial); setChecked(null); }, [problemId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    onFacts(commands.length ? describeFigure(buildFigure(commands)) : "");
    setChecked(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commands]);
  return (
    <details className="pr-figure" open={open}>
      <summary>🧭 Figure: draw it to see it {commands.length ? `(${commands.length} step${commands.length > 1 ? "s" : ""})` : ""}</summary>
      <p className="set-hint">
        Build the figure from the problem: say or type steps like &ldquo;point A at 0 0&rdquo;, &ldquo;triangle A B C&rdquo;,
        &ldquo;circle O 5&rdquo;, then drag points to see what stays true.
      </p>
      <Suspense fallback={<p className="set-hint">Loading the figure tools…</p>}>
        <GeometryPanel commands={commands} onCommands={setCommands} onAsk={onAsk} />
      </Suspense>
      <button
        className="btn"
        disabled={!commands.length}
        onClick={() => {
          const facts = describeFigure(buildFigure(commands));
          onToHave(`From the figure: ${facts}`);
          announce("Copied the figure's facts into Have.");
        }}
      >
        Copy what the figure shows into Have
      </button>{" "}
      <button
        className="btn"
        disabled={!commands.length}
        onClick={() => {
          const r = checkFigure(problemText, buildFigure(commands));
          setChecked(r);
          const bad = r.filter((x) => !x.ok).length;
          announce(r.length ? `${r.length - bad} of ${r.length} givens match your figure.` : "No numbers in the problem to check against.");
        }}
      >
        Check my figure against the problem
      </button>
      {checked && (
        <div className="pr-figcheck" role="status">
          {checked.length === 0 ? (
            <p className="set-hint">The problem gives no numbers to check against.</p>
          ) : (
            <>
              <strong>{checked.filter((x) => x.ok).length} of {checked.length} givens match your figure</strong>
              <ul>
                {checked.map((x, i) => (
                  <li key={i} className={x.ok ? "ok" : "no"}>{x.ok ? "✓" : "✗"} {x.given}: {x.found}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </details>
  );
}

interface ChainItem { ref: string; title: string; book: string }
let chainCache: Promise<ChainItem[]> | null = null;

/** Euclid's results to cite in Plan: the bridge from Have to Want, by name. */
export function CiteElements({ onCite, suggested = [], numbers }: {
  onCite: (text: string) => void;
  suggested?: string[];
  /** Number theory: offer Books VII to IX first. */
  numbers?: boolean;
}) {
  const [items, setItems] = useState<ChainItem[]>([]);
  useEffect(() => {
    chainCache ??= fetch("/api/euclid-chain").then((r) => (r.ok ? r.json() : [])).catch(() => []);
    void chainCache.then(setItems);
  }, []);
  if (!items.length) return null;
  const all = [...new Set(items.map((i) => i.book))];
  const nt = ["VII", "IX"];
  const books = numbers ? [...all.filter((b) => nt.includes(b)), ...all.filter((b) => !nt.includes(b))] : all;
  return (
    <label className="pr-cite">
      <span>📜 Cite</span>
      <select
        value=""
        aria-label="Cite a proposition of Euclid's Elements in your plan"
        onChange={(e) => {
          const it = items.find((i) => i.ref === e.target.value);
          if (it) onCite(`By Elements ${it.ref} (${it.title}): `);
        }}
      >
        <option value="">a proposition…</option>
        {suggested.length > 0 && (
          <optgroup label="Likely for this problem">
            {items.filter((i) => suggested.includes(i.ref)).map((i) => <option key={i.ref} value={i.ref}>{i.ref} · {i.title}</option>)}
          </optgroup>
        )}
        {books.map((b) => (
          <optgroup key={b} label={`Book ${b}`}>
            {items.filter((i) => i.book === b).map((i) => <option key={i.ref} value={i.ref}>{i.ref} · {i.title}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/**
 * For a geometry problem: build the figures it rests on exactly, in the
 * Compass Room (the constructions for its Euclid references), or draw its
 * figure there freely with straightedge, compass, ruler and protractor.
 */
export function RoomLinks({ subject, refs = [] }: { subject: string; refs?: string[] }) {
  if (!isGeometry(subject, refs)) return null;
  // the constructions for its own references first, then ones that rely on them; three at most
  const rooms = [...new Map(refs.flatMap(problemsForRef).map((p) => [p.id, p])).values()].slice(0, 3);
  return (
    <p className="pr-room">
      📐 {rooms.length ? <>Build what it rests on, in the Compass Room:{" "}
        {rooms.map((p) => (
          <button key={p.id} className="euc-chip prop" onClick={() => openRoom(p.id)} title={`Build ${p.euclid} with straightedge and compass`}>
            {p.euclid} · {p.title}
          </button>
        ))}{" "}or{" "}</> : null}
      <button className="link" onClick={() => openRoom("free")}>
        {rooms.length ? "draw this figure freely" : "Draw this figure exactly in the Compass Room"}
      </button>
    </p>
  );
}

/** "Rests on Euclid I.47": opens that proposition's axiomatic chain. */
export function ElementsChips({ refs }: { refs?: string[] }) {
  if (!refs?.length) return null;
  return (
    <p className="pr-elements">
      📜 Rests on Euclid&rsquo;s
      {refs.map((r) => (
        <button key={r} className="euc-chip prop" onClick={() => openEuclid(r)} title={`See what ${r} rests on, down to the axioms`}>
          {r}
        </button>
      ))}
    </p>
  );
}
