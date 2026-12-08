import { useEffect, useRef, useState } from "react";
import Markdown from "./Markdown";
import { MicButton } from "./VoiceControls";
import { announce } from "./announce";
import { authHeaders } from "./auth";

export interface ProofSpec {
  system: "euclid" | "logic";
  level?: string;
  givens: string[];
  goal: string;
  figure: string[];
  hint?: string;
  target?: string | null;
  may_cite: { ref: string; label: string }[];
  rules: { ref: string; label: string }[];
}

interface Step { statement: string; reason: string; lines: string }
interface Verdict { n: number; verdict: "valid" | "gap" | "invalid" | "unchecked"; comment: string; issues: string[] }
interface Result {
  steps: Verdict[];
  complete: boolean;
  score: number;
  summary: string;
  next_hint: string;
  reference: { statement: string; reason: string }[] | null;
}

const SYMBOLS = ["∀", "∃", "¬", "∧", "∨", "→", "↔", "⊥", "=", "(", ")"];
const EUCLID_WORDS = ["Given", "Construction", "Assumption", "Algebra", "Definition"];
const BADGE: Record<Verdict["verdict"], string> = { valid: "✓ valid", gap: "⚠ gap", invalid: "✗ invalid", unchecked: "· not checked" };
const blank = (): Step => ({ statement: "", reason: "", lines: "" });

/** The reason as the checker reads it: "I.29", "Step 3", "→E (1, 3)". */
function reasonText(s: Step, logic: boolean): string {
  if (!s.reason) return "";
  if (logic) return s.lines.trim() ? `${s.reason} (${s.lines.trim()})` : s.reason;
  return s.reason;
}

/**
 * A proof, one step per row: a statement and the reason that licenses it.
 * Reasons are picked, not typed (Euclid's postulates, common notions,
 * definitions and the propositions proved before this one; or the rules of
 * natural deduction), so the editor works by switch, dwell or keyboard;
 * statements can be dictated. "Check my proof" marks each step valid, gap or
 * invalid, and says whether the goal is reached.
 */
export default function ProofSteps({ problemId, spec, level, disabled, onText }: {
  problemId: string;
  spec: ProofSpec;
  level: string;
  disabled?: boolean;
  /** The proof as text, for the grid's overall review. */
  onText: (text: string) => void;
}) {
  const logic = spec.system === "logic";
  const [steps, setSteps] = useState<Step[]>(() =>
    logic ? [...spec.givens.map((g) => ({ statement: g, reason: "Premise", lines: "" })), blank()] : [blank()]);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const focused = useRef<{ i: number; el: HTMLInputElement | null }>({ i: 0, el: null });

  useEffect(() => {
    setSteps(logic ? [...spec.givens.map((g) => ({ statement: g, reason: "Premise", lines: "" })), blank()] : [blank()]);
    setResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problemId]);
  useEffect(() => {
    onText(steps.filter((s) => s.statement.trim()).map((s, i) => `${i + 1}. ${s.statement} [${reasonText(s, logic) || "no reason"}]`).join("\n"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps]);

  const update = (i: number, patch: Partial<Step>) => {
    setSteps((ss) => ss.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    setResult(null);
  };
  const insertSymbol = (sym: string) => {
    const { i, el } = focused.current;
    const s = steps[i];
    if (!s) return;
    const at = el?.selectionStart ?? s.statement.length;
    update(i, { statement: s.statement.slice(0, at) + sym + s.statement.slice(at) });
    window.setTimeout(() => { el?.focus(); el?.setSelectionRange(at + sym.length, at + sym.length); }, 0);
  };

  async function checkProof() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/practice/proof-check", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ problem_id: problemId, level, steps: steps.map((s) => ({ statement: s.statement, reason: reasonText(s, logic) })) }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`);
      const res: Result = await r.json();
      setResult(res);
      const bad = res.steps.filter((s) => s.verdict === "invalid").length;
      const gaps = res.steps.filter((s) => s.verdict === "gap").length;
      announce(res.complete ? `Proof complete${gaps ? `, with ${gaps} gap${gaps > 1 ? "s" : ""} to tighten` : ""}.`
        : `Not complete yet: ${bad} invalid step${bad === 1 ? "" : "s"}, ${gaps} gap${gaps === 1 ? "" : "s"}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const verdictFor = (i: number) => result?.steps.find((v) => v.n === i + 1);
  return (
    <div className="proof">
      <div className="proof-frame">
        {spec.givens.length > 0 && <p><strong>Given:</strong> {spec.givens.join("; ")}</p>}
        <p><strong>To prove:</strong> {spec.goal}</p>
        {spec.target && <p className="set-hint">You may cite only what Euclid proved before {spec.target}, so the proof can&rsquo;t be circular.</p>}
      </div>
      {logic && (
        <div className="proof-symbols" role="group" aria-label="Logic symbols: insert into the step you are editing">
          {SYMBOLS.map((s) => (
            <button key={s} type="button" className="key" onMouseDown={(e) => e.preventDefault()} onClick={() => insertSymbol(s)} disabled={disabled}
                    aria-label={{ "∀": "for all", "∃": "there exists", "¬": "not", "∧": "and", "∨": "or", "→": "implies", "↔": "if and only if", "⊥": "contradiction", "=": "equals", "(": "open bracket", ")": "close bracket" }[s]}>
              {s}
            </button>
          ))}
        </div>
      )}
      <ol className="proof-steps">
        {steps.map((s, i) => {
          const v = verdictFor(i);
          return (
            <li key={i} className={`proof-step ${v ? v.verdict : ""}`}>
              <div className="proof-row" role="group" aria-label={`Step ${i + 1}`}>
                <input
                  value={s.statement}
                  onChange={(e) => update(i, { statement: e.target.value })}
                  onFocus={(e) => { focused.current = { i, el: e.currentTarget }; }}
                  placeholder={i === 0 ? (logic ? "e.g. P → Q" : "e.g. Through C draw CE parallel to AB") : "Next statement"}
                  aria-label={`Step ${i + 1} statement`}
                  disabled={disabled}
                />
                <MicButton onDictate={(t) => update(i, { statement: s.statement ? `${s.statement} ${t}` : t })} disabled={disabled} />
                <select value={s.reason} onChange={(e) => update(i, { reason: e.target.value })} aria-label={`Step ${i + 1} reason`} disabled={disabled}>
                  <option value="">Reason…</option>
                  {logic ? (
                    spec.rules.map((r) => <option key={r.ref} value={r.ref} title={r.label}>{r.ref}: {r.label}</option>)
                  ) : (
                    <>
                      <optgroup label="General">
                        {EUCLID_WORDS.map((w) => <option key={w} value={w}>{w}</option>)}
                        {steps.slice(0, i).map((_, j) => <option key={`s${j}`} value={`Step ${j + 1}`}>From step {j + 1}</option>)}
                      </optgroup>
                      {(["Post", "CN", "Def"] as const).map((k) => (
                        <optgroup key={k} label={{ Post: "Postulates", CN: "Common notions", Def: "Definitions" }[k]}>
                          {spec.may_cite.filter((c) => c.ref.includes(`.${k}.`)).map((c) => <option key={c.ref} value={c.ref}>{c.ref}: {c.label}</option>)}
                        </optgroup>
                      ))}
                      <optgroup label="Propositions proved before this one">
                        {spec.may_cite.filter((c) => !/\.(Post|CN|Def)\./.test(c.ref)).map((c) => <option key={c.ref} value={c.ref}>{c.ref}: {c.label}</option>)}
                      </optgroup>
                    </>
                  )}
                </select>
                {logic && (
                  <input className="proof-lines" value={s.lines} onChange={(e) => update(i, { lines: e.target.value })}
                         placeholder="lines" aria-label={`Step ${i + 1}: which earlier lines, e.g. 1, 3 or 3–5`} disabled={disabled} />
                )}
                <button type="button" className="link" onClick={() => setSteps((ss) => ss.filter((_, j) => j !== i))}
                        disabled={disabled || steps.length === 1} aria-label={`Remove step ${i + 1}`}>✕</button>
              </div>
              {v && (
                <div className="proof-verdict">
                  <span className={`proof-badge ${v.verdict}`}>{BADGE[v.verdict]}</span> {v.comment}
                  {v.issues.map((m, k) => <div key={k} className="proof-issue">• {m}</div>)}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="pr-cell-actions">
        <button type="button" className="btn" onClick={() => setSteps((ss) => [...ss, blank()])} disabled={disabled}>+ Add a step</button>
        <button type="button" className="send" onClick={() => void checkProof()} disabled={disabled || busy || !steps.some((s) => s.statement.trim())}>
          {busy ? "Checking…" : "Check my proof"}
        </button>
      </div>
      {error && <p className="status">{error}</p>}
      {result && (
        <div className={`pr-fb s${result.score}`} role="status">
          <strong>{result.complete ? "∎ The proof reaches the goal." : "Not complete yet."}</strong>
          {result.summary && <Markdown>{result.summary}</Markdown>}
          {!result.complete && result.next_hint && (
            <details className="coach-hint"><summary>Nudge</summary><Markdown>{result.next_hint}</Markdown></details>
          )}
          {result.reference && (
            <details className="coach-hint">
              <summary>Compare with a model proof</summary>
              <ol>{result.reference.map((r, i) => <li key={i}>{r.statement} <span className="set-hint">[{r.reason}]</span></li>)}</ol>
            </details>
          )}
        </div>
      )}
      {spec.hint && (
        <details className="coach-hint"><summary>Hint</summary><p>{spec.hint}</p></details>
      )}
    </div>
  );
}
