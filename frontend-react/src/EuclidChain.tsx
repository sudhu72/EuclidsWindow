import { useEffect, useState } from "react";
import { openRoom } from "./euclidLink";
import { problemForRef } from "./roomProblems";
import Markdown from "./Markdown";
import { announce } from "./announce";

interface Item { ref: string; title: string; book: string; has_proof: boolean }
interface Use { ref: string; kind?: string; label: string }
interface Detail {
  ref: string;
  title: string;
  modern: string;
  note?: string;
  steps?: string[];
  lesson?: string;
  uses: Use[];
  used_by: Use[];
  closure: { propositions: string[]; axioms: string[]; beyond: string[]; uses_parallel_postulate: boolean };
  axiom_text: Record<string, string>;
  practice: { key: string; subject: string; text: string }[];
  provable?: boolean;
}

const KIND_LABEL: Record<string, string> = { postulate: "Postulate", common_notion: "Common notion", definition: "Definition", proposition: "Proposition" };
const BOOK_NAME: Record<string, string> = { I: "Book I: the triangle to Pythagoras", II: "Book II: geometric algebra", III: "Book III: circles", VI: "Book VI: similar figures", VII: "Book VII: numbers", IX: "Book IX: primes and perfect numbers" };

/**
 * From axioms to theorems: pick a proposition and see what Euclid's proof
 * cites, what it in turn rests on all the way down to the five postulates and
 * five common notions, and what later builds on it. The point of the
 * Elements, and of this app: everything from a handful of starting points.
 */
export default function EuclidChain({ start, onAsk, onPractice, onProve }: {
  start?: string | null;
  onAsk: (question: string) => void;
  onPractice: () => void;
  /** Open Practice on the proof exercise for this proposition. */
  onProve?: (ref: string) => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [ref, setRef] = useState(start || "I.47");
  const [d, setD] = useState<Detail | null>(null);
  const [original, setOriginal] = useState<string>("");
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/euclid-chain").then((r) => r.json()).then(setItems).catch(() => setItems([]));
  }, []);
  useEffect(() => {
    if (start) setRef(start);
  }, [start]);
  useEffect(() => {
    setError("");
    fetch(`/api/euclid-chain/${encodeURIComponent(ref)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`);
        return r.json();
      })
      .then((x: Detail) => {
        setD(x);
        announce(`${x.ref}, ${x.title}. Rests on ${x.closure.propositions.length} propositions and ${x.closure.axioms.length} axioms and definitions.`);
      })
      .catch((e) => setError((e as Error).message));
    // Euclid's own words, when the Elements table has this entry.
    fetch(`/api/euclid/${encodeURIComponent(ref)}`).then((r) => (r.ok ? r.json() : null)).then((e) => setOriginal(e?.original_text || "")).catch(() => setOriginal(""));
  }, [ref]);

  const known = new Set(items.map((i) => i.ref));
  const chip = (u: Use | string, i: number) => {
    const r = typeof u === "string" ? u : u.ref;
    const lbl = typeof u === "string" ? "" : u.label;
    const kind = typeof u === "string" ? "" : u.kind || "";
    return known.has(r) ? (
      <button key={i} className={`euc-chip prop`} onClick={() => setRef(r)} title={lbl}>{r}{lbl ? ` · ${lbl}` : ""}</button>
    ) : (
      <span key={i} className={`euc-chip ${kind || "axiom"}`} title={d?.axiom_text[r] || lbl}>{r}{lbl ? ` · ${lbl}` : ""}</span>
    );
  };

  const books = [...new Set(items.map((i) => i.book))];
  return (
    <div className="euc-chain">
      <label className="euc-pick">
        Theorem{" "}
        <select value={ref} onChange={(e) => setRef(e.target.value)} aria-label="Proposition">
          {books.map((b) => (
            <optgroup key={b} label={BOOK_NAME[b] || `Book ${b}`}>
              {items.filter((i) => i.book === b).map((i) => (
                <option key={i.ref} value={i.ref}>{i.ref} · {i.title}{i.has_proof ? " ✦" : ""}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <span className="set-hint"> ✦ has a proof sketch</span>
      </label>
      {error && <p className="status">{error}</p>}
      {d && (
        <article className="euc-node" aria-live="polite">
          <h4>{d.ref}: {d.title}</h4>
          {original && <blockquote className="euc-original">{original}</blockquote>}
          <p className="euc-modern">{d.modern}</p>
          {d.note && <p className="euc-note">⚠ {d.note}</p>}

          <div className="euc-tally">
            Rests on <strong>{d.closure.propositions.length}</strong> earlier proposition{d.closure.propositions.length === 1 ? "" : "s"} and,
            at the bottom, <strong>{d.closure.axioms.filter((a) => a.includes("Post")).length}</strong> postulates,{" "}
            <strong>{d.closure.axioms.filter((a) => a.includes("CN")).length}</strong> common notions and{" "}
            <strong>{d.closure.axioms.filter((a) => a.includes("Def")).length}</strong> definitions.{" "}
            {d.closure.uses_parallel_postulate
              ? <span className="euc-par">Needs the parallel postulate: false in curved (non-Euclidean) geometry.</span>
              : d.ref.startsWith("I.") && <span className="euc-nopar">No parallel postulate needed: it holds in hyperbolic geometry too.</span>}
          </div>

          {d.steps && (
            <section>
              <h5>The proof, step by step</h5>
              <ol className="euc-steps">{d.steps.map((s, i) => <li key={i}><Markdown>{s}</Markdown></li>)}</ol>
            </section>
          )}

          <section>
            <h5>Euclid&rsquo;s proof cites</h5>
            <div className="euc-chips">{d.uses.map(chip)}</div>
          </section>
          {d.used_by.length > 0 && (
            <section>
              <h5>Later results built on it</h5>
              <div className="euc-chips">{d.used_by.map(chip)}</div>
            </section>
          )}
          <details className="euc-down">
            <summary>All the way down: every proposition and axiom beneath {d.ref}</summary>
            <div className="euc-chips">{d.closure.propositions.map(chip)}</div>
            <ul className="euc-axioms">
              {d.closure.axioms.map((a) => <li key={a}><strong>{a}</strong> ({KIND_LABEL[a.includes("Post") ? "postulate" : a.includes("CN") ? "common_notion" : "definition"]}) {d.axiom_text[a] || ""}</li>)}
            </ul>
            {d.closure.beyond.length > 0 && <p className="set-hint">Also cites results not traced here: {d.closure.beyond.join(", ")}.</p>}
          </details>

          <div className="euc-actions">
            <button className="send" onClick={() => onAsk(d.lesson || `Prove Euclid's ${d.ref} (${d.title}) step by step from the postulates and earlier propositions, naming each one.`)}>
              Learn it step by step →
            </button>
            {d.provable && onProve && (
              <button className="btn" onClick={() => onProve(d.ref)}>Prove it yourself, step by step →</button>
            )}
            {problemForRef(d.ref) && (
              <button className="btn" onClick={() => openRoom(problemForRef(d.ref)!.id)}>Construct it in the Compass Room →</button>
            )}
            {d.practice.length > 0 && (
              <button className="btn" onClick={onPractice}>Practise problems that use it ({d.practice.length}) →</button>
            )}
          </div>
          {d.practice.length > 0 && (
            <ul className="euc-practice">
              {d.practice.map((p) => <li key={p.key}><span className="set-hint">{p.subject}:</span> <Markdown>{p.text}</Markdown></li>)}
            </ul>
          )}
        </article>
      )}
    </div>
  );
}
