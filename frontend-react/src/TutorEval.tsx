import { useEffect, useRef, useState } from "react";
import Markdown from "./Markdown";
import { openSettings } from "./euclidLink";

interface Verdict { correct: number | null; level_fit: number | null; clarity: number | null; answers: boolean | null; disagree: boolean }
interface Grade { correct: string; answers: boolean; level_fit: number; clarity: number; error: string }
interface Row {
  id: string; area: string; level: string; question: string; text: string;
  ttft_s: number | null; total_s: number; timed_out: boolean; error: string | null; loops: boolean;
  route?: string; route_reason?: string; answered_by?: string; truncated?: boolean;
  grades: Record<string, Grade | null>; verdict: Verdict;
}
interface Block { n: number; correct: number | null; level_fit: number | null; clarity: number | null; failed: number }
interface Summary extends Block {
  timeouts: number; errors: number; loops: number; disagreements: number; truncated?: number; cloud_answers?: number;
  ttft_median_s: number | null; total_median_s: number | null; total_max_s: number | null;
  by_area: Record<string, Block>; by_level: Record<string, Block>;
}
interface Advice { kind: string; finding: string; action: string; link: string }
interface Report {
  id: string; created_at: string; model: string; size: string; limit_s: number; routing?: boolean;
  judges: Record<string, string>; judges_used: string[]; notes: string[];
  results: Row[]; summary: Summary; advice: Advice[];
}
interface RunSummary {
  id: string; created_at: string; model: string; size: string; n: number;
  correct: number | null; total_median_s: number | null; timeouts: number; loops: number; routing?: boolean;
}
interface Status {
  running: boolean; id?: string; phase?: string; done?: number; total?: number;
  current?: string; error?: string | null; report_id?: string;
}

const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 100)}%`);
const outOf5 = (v: number | null | undefined) => (v == null ? "—" : `${v.toFixed(1)} / 5`);
const secs = (v: number | null | undefined) => (v == null ? "—" : `${v} s`);

const LINKS: Record<string, string> = {
  "local-model": "Open Local model settings",
  routing: "Choose what uses the cloud model",
  tuning: "Open Model tuning",
};

function verdictMark(r: Row): { mark: string; label: string; bad: boolean } {
  if (r.timed_out) return { mark: "⏱", label: "Stopped at the time limit", bad: true };
  if (r.error) return { mark: "!", label: r.error, bad: true };
  const c = r.verdict.correct;
  if (c == null) return { mark: "?", label: "Not graded", bad: false };
  if (c >= 1) return { mark: "✓", label: "Correct", bad: false };
  if (c >= 0.5) return { mark: "½", label: "A small slip", bad: false };
  return { mark: "✗", label: "Wrong", bad: true };
}

/**
 * The tutor model eval: puts questions with teacher-written reference answers
 * to the local model exactly as Ask does, has Claude Haiku and a local judge
 * grade every answer, and says what to do about the result.
 */
export default function TutorEval() {
  const [size, setSize] = useState("full");
  const [limit, setLimit] = useState(180);
  const [claude, setClaude] = useState(true);
  const [local, setLocal] = useState(true);
  const [routing, setRouting] = useState(false);
  const [st, setSt] = useState<Status>({ running: false });
  const [report, setReport] = useState<Report | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [note, setNote] = useState("");
  const timer = useRef<number | null>(null);

  async function loadRuns(open?: string) {
    try {
      const d = await (await fetch("/api/eval/tutor/runs?limit=20")).json();
      setRuns(d.runs || []);
      const id = open ?? d.runs?.[0]?.id;
      if (id) await openRun(id);
    } catch { /* history is optional */ }
  }

  async function openRun(id: string) {
    const r = await fetch(`/api/eval/tutor/runs/${encodeURIComponent(id)}`);
    if (r.ok) setReport(await r.json());
  }

  function poll() {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = window.setInterval(async () => {
      try {
        const s: Status = await (await fetch("/api/eval/tutor/status")).json();
        setSt(s);
        if (!s.running) {
          if (timer.current) window.clearInterval(timer.current);
          timer.current = null;
          if (s.phase === "done") void loadRuns(s.report_id);
        }
      } catch { /* try again next tick */ }
    }, 2000);
  }

  useEffect(() => {
    void loadRuns();
    fetch("/api/eval/tutor/status").then((r) => r.json()).then((s: Status) => {
      setSt(s);
      if (s.running) poll();
    }).catch(() => {});
    return () => { if (timer.current) window.clearInterval(timer.current); };
  }, []);

  async function start() {
    setNote("");
    const judges = [claude && "claude", local && "local"].filter(Boolean);
    const r = await fetch("/api/eval/tutor", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ size, limit_s: limit, judges, routing }),
    });
    const d = await r.json();
    if (!r.ok) { setNote(typeof d.detail === "string" ? d.detail : "Couldn't start the evaluation."); return; }
    setSt(d);
    poll();
  }

  async function cancel() {
    await fetch("/api/eval/tutor/cancel", { method: "POST" });
  }

  const s = report?.summary;
  const phase = st.phase === "answering" ? "Answering" : st.phase === "judging" ? "Grading" : "Loading the model";

  return (
    <section className="tutor-eval" aria-labelledby="te-h">
      <h3 id="te-h" className="eval-section-h">Tutor model</h3>
      <p className="dsub">
        Asks the local tutor model questions with teacher-written answers, the same way Ask does (no stored
        lessons, no cloud model), times each answer, and has two judges from different model families grade it:
        Claude Haiku and llama3.1:8b on this machine. An answer counts as correct only as far as the stricter
        judge allows.
      </p>

      <div className="te-controls">
        <label>
          <span>Questions</span>
          <select value={size} onChange={(e) => setSize(e.target.value)} disabled={st.running}>
            <option value="quick">Quick: 8, one per area</option>
            <option value="full">Full: 32, every area at every level</option>
            <option value="kids">Children only: 8</option>
            <option value="teen">Teenagers only: 8</option>
            <option value="college">University only: 8</option>
            <option value="adult">Adults only: 8</option>
          </select>
        </label>
        <label>
          <span>Time limit per answer (s)</span>
          <input type="number" min={20} max={900} step={10} value={limit} disabled={st.running}
                 onChange={(e) => setLimit(Math.max(20, Math.min(900, Number(e.target.value) || 180)))} />
        </label>
        <fieldset className="te-judges" disabled={st.running}>
          <legend>Judges</legend>
          <label><input type="checkbox" checked={claude} onChange={(e) => setClaude(e.target.checked)} /> Claude Haiku <em>(about $0.05 a full run)</em></label>
          <label><input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} /> llama3.1:8b <em>(local, free)</em></label>
        </fieldset>
        <label className="te-route">
          <input type="checkbox" checked={routing} disabled={st.running} onChange={(e) => setRouting(e.target.checked)} />
          <span>Route by difficulty <em>(proofs, derivations and university-level questions answered by the cloud model, as Ask by difficulty does)</em></span>
        </label>
        {st.running ? (
          <button className="btn-ghost" onClick={() => void cancel()}>Stop</button>
        ) : (
          <button className="send" onClick={() => void start()} disabled={!claude && !local}>Evaluate the model</button>
        )}
      </div>
      {!claude && !local && <p className="set-hint te-hint">Choose at least one judge.</p>}
      {note && <div className="status" role="alert">{note}</div>}

      {st.running && (
        <div className="te-progress" role="status">
          <div>{phase}{st.total ? ` ${Math.min((st.done ?? 0) + 1, st.total)} of ${st.total}` : ""}{st.current ? `: ${st.current}` : "…"}</div>
          <progress max={st.total || 1} value={st.done ?? 0} aria-label="Evaluation progress" />
          <p className="set-hint te-hint">This takes a while: a full run is usually 10–30 minutes. You can leave this page; it keeps going.</p>
        </div>
      )}
      {!st.running && st.phase === "failed" && <div className="status" role="alert">The evaluation failed: {st.error}</div>}
      {!st.running && st.phase === "cancelled" && <div className="status">Stopped. Nothing was saved.</div>}

      {report && s && (
        <div className="te-report">
          <p className="te-meta">
            <strong>{report.model}</strong>{report.routing ? `, hard questions routed to the cloud (${s.cloud_answers ?? 0} of ${s.n})` : ""} · {new Date(report.created_at).toLocaleString()} · {s.n} questions ·
            limit {report.limit_s} s · judged by {report.judges_used.map((j) => report.judges[j] ?? j).join(" and ") || "nobody"}
          </p>
          {report.notes.map((n) => <p key={n} className="te-note">{n}</p>)}

          <div className="eval-stats">
            {[
              ["Correct", pct(s.correct)],
              ["Fits the level", outOf5(s.level_fit)],
              ["Clarity", outOf5(s.clarity)],
              ["Typical answer", secs(s.total_median_s)],
              ["First text after", secs(s.ttft_median_s)],
              ["Timed out", String(s.timeouts)],
              ["Looping answers", String(s.loops)],
              ["Cut off at the length cap", s.truncated == null ? "—" : String(s.truncated)],
              ["Judges disagree", String(s.disagreements)],
            ].map(([k, v]) => (
              <div key={k} className="eval-stat">
                <span className="eval-stat-v">{v}</span>
                <span className="eval-stat-k">{k}</span>
              </div>
            ))}
          </div>

          <h4>What to do</h4>
          <ul className="te-advice">
            {report.advice.map((a, i) => (
              <li key={i} className={`te-advice-${a.kind}`}>
                <strong>{a.finding}</strong> {a.action}
                {a.link && LINKS[a.link] && (
                  <button className="btn-ghost" onClick={() => openSettings(a.link)}>{LINKS[a.link]} →</button>
                )}
              </li>
            ))}
          </ul>

          <div className="te-blocks">
            {(["by_area", "by_level"] as const).map((k) => (
              <div key={k} className="eval-table-wrap">
                <table className="eval-table">
                  <thead>
                    <tr><th>{k === "by_area" ? "Area" : "Level"}</th><th>Correct</th><th>Fit</th><th>Clarity</th><th>Failed</th></tr>
                  </thead>
                  <tbody>
                    {Object.entries(s[k]).map(([name, b]) => (
                      <tr key={name} className={b.correct != null && s.correct != null && b.correct <= s.correct - 0.25 ? "eval-bad" : ""}>
                        <td>{name}</td><td>{pct(b.correct)}</td><td>{outOf5(b.level_fit)}</td><td>{outOf5(b.clarity)}</td><td>{b.failed || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>

          <h4>Answers</h4>
          <div className="te-answers">
            {report.results.map((r) => {
              const v = verdictMark(r);
              return (
                <details key={r.id} className={`te-answer${v.bad ? " bad" : ""}`}>
                  <summary>
                    <span className="te-mark" title={v.label} aria-label={v.label}>{v.mark}</span>
                    <span className="te-q">{r.question}</span>
                    <span className="te-tags">{r.area} · {r.level} · {r.timed_out ? "timeout" : `${r.total_s} s`}
                      {r.verdict.disagree ? " · judges disagree" : ""}{r.loops ? " · loops" : ""}
                      {r.truncated ? " · cut off" : ""}{r.route === "cloud" ? ` · ${r.answered_by || "cloud"}` : ""}</span>
                  </summary>
                  <div className="te-grades">
                    {Object.entries(r.grades).map(([j, g]) => (
                      <p key={j}>
                        <strong>{report.judges[j] ?? j}:</strong>{" "}
                        {g ? <>{g.correct === "yes" ? "correct" : g.correct === "minor" ? "a small slip" : "wrong"}, fit {g.level_fit}/5, clarity {g.clarity}/5{g.error ? `. ${g.error}` : ""}</> : "no verdict"}
                      </p>
                    ))}
                  </div>
                  {r.text ? <div className="te-text"><Markdown>{r.text}</Markdown></div> : <p className="set-hint te-hint">No answer text.</p>}
                </details>
              );
            })}
          </div>
        </div>
      )}

      {runs.length > 0 && (
        <>
          <h4>Earlier runs</h4>
          <div className="eval-table-wrap">
            <table className="eval-table">
              <thead>
                <tr><th>When</th><th>Model</th><th>Questions</th><th>Correct</th><th>Typical answer</th><th>Timed out</th><th>Loops</th><th></th></tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className={report?.id === r.id ? "te-current" : ""}>
                    <td>{new Date(r.created_at).toLocaleString()}</td>
                    <td>{r.model}{r.routing ? " + cloud for hard questions" : ""}</td>
                    <td>{r.n}</td>
                    <td>{pct(r.correct)}</td>
                    <td>{secs(r.total_median_s)}</td>
                    <td>{r.timeouts}</td>
                    <td>{r.loops}</td>
                    <td>{report?.id === r.id ? "showing" : <button className="btn-ghost" onClick={() => void openRun(r.id)}>Show</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
