import { useState } from "react";
import { polyaStart, polyaCoach, type PolyaStart, type PolyaCoach } from "./polyaApi";
import { MicButton, SpeakButton } from "./VoiceControls";
import Markdown from "./Markdown";
import { SaveCard } from "./SaveCard";
import { levelHint, levelLabel, levelTitle } from "./levelLabels";
import { useLevel } from "./level";

/**
 * The four phases, each with Pólya's own guiding questions from *How to Solve
 * It* — the compass panel shows the current phase's set.
 */
const PHASES = [
  {
    key: "understand",
    icon: "🔍",
    title: "Understand the Problem",
    intro: "Make sure you truly understand what is asked. What is given? What are you finding?",
    questions: [
      "What is the unknown — what are you asked to find or prove?",
      "What are the data? What is given?",
      "What is the condition connecting the data and the unknown?",
      "Is the condition sufficient? Insufficient? Redundant? Contradictory?",
      "Can you draw a figure? Introduce suitable notation?",
      "Can you restate the problem in your own words?",
    ],
  },
  {
    key: "plan",
    icon: "🧭",
    title: "Devise a Plan",
    intro: "Find a connection between the data and the unknown. What strategy could work?",
    questions: [
      "Have you seen this problem before, perhaps in a different form?",
      "Do you know a related problem, or a theorem that could help?",
      "Look at the unknown — do you know a problem with the same unknown?",
      "Could you solve a simpler or more special case first?",
      "Could you work backwards from what you want?",
      "Did you use all the data? The whole condition?",
    ],
  },
  {
    key: "execute",
    icon: "✏️",
    title: "Carry Out the Plan",
    intro: "Execute your plan, checking each step as you go.",
    questions: [
      "Carry out each step of your plan.",
      "Can you see clearly that each step is correct?",
      "Can you prove that each step is correct?",
    ],
  },
  {
    key: "lookback",
    icon: "🔁",
    title: "Look Back",
    intro: "Check the result. Can you see it differently, or use it elsewhere?",
    questions: [
      "Can you check the result? Try a special case?",
      "Can you check the argument?",
      "Can you derive the result differently?",
      "Can you use this result, or this method, for another problem?",
    ],
  },
];
const LEVELS = ["kids", "teen", "college", "adult"];

export default function Solve() {
  const [problem, setProblem] = useState("");
  const [level, setLevel] = useLevel();
  const [difficulty, setDifficulty] = useState("basic");
  const [start, setStart] = useState<PolyaStart | null>(null);
  const [phase, setPhase] = useState(0);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [input, setInput] = useState("");
  const [coach, setCoach] = useState<PolyaCoach | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function begin() {
    const p = problem.trim();
    if (!p || busy) return;
    setBusy(true);
    setStatus("Reading the problem…");
    setStart(null);
    setCoach(null);
    setNotes({});
    setPhase(0);
    try {
      setStart(await polyaStart(p, level, difficulty));
      setStatus("");
    } catch (e) {
      setStatus(`Failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function getFeedback(stuck = false) {
    if (!start || busy) return;
    const key = PHASES[phase].key;
    setBusy(true);
    setCoach(null);
    try {
      const c = await polyaCoach({
        problem: problem.trim(),
        phase: key,
        user_input: input,
        notes: Object.values(notes).join("\n"),
        level,
        difficulty,
        stuck,
      });
      setCoach(c);
      if (input.trim()) setNotes((n) => ({ ...n, [key]: input.trim() }));
    } catch (e) {
      setStatus(`Failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  function goPhase(i: number) {
    if (i <= phase) {
      setPhase(i);
      setInput(notes[PHASES[i].key] || "");
      setCoach(null);
    }
  }

  /** Seed the workspace with a prompt, the way the classic panel did. */
  function appendQuestion(q: string) {
    setInput((v) => (v ? `${v}\n${q}: ` : `${q}: `));
  }

  function nextPhase() {
    if (phase < PHASES.length - 1) {
      const next = phase + 1;
      setPhase(next);
      setInput(notes[PHASES[next].key] || "");
      setCoach(null);
    }
  }

  const p = PHASES[phase];

  return (
    <div className="lesson">
      <div className="lesson-bar">
        <MicButton onDictate={setProblem} disabled={busy} />
        <input
          value={problem}
          onChange={(e) => setProblem(e.target.value)}
          placeholder="A problem to solve, e.g. how many ways to make change for $1"
          onKeyDown={(e) => e.key === "Enter" && void begin()}
        />
        <select value={level} onChange={(e) => setLevel(e.target.value)} title={levelTitle(level)} aria-label="Learner level">
          {LEVELS.map((l) => (
            <option key={l} value={l} title={levelHint(l)}>{levelLabel(l)}</option>
          ))}
        </select>
        <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
          <option value="basic">Basic</option>
          <option value="olympiad">Olympiad</option>
        </select>
        <button className="send" onClick={() => void begin()} disabled={busy || !problem.trim()}>
          {busy && !start ? "Starting…" : "Start"}
        </button>
        <span className="status">{status}</span>
      </div>

      {!start && !busy && (
        <div className="empty">
          Solve any problem with George Pólya&rsquo;s four steps — Understand, Plan, Carry Out, Look
          Back. You do the thinking; the coach asks questions and nudges, never just hands you the
          answer.
        </div>
      )}

      {start && (
        <div className="lesson-body">
          <div className="scene">
            <div className="scene-meta">
              {start.problem_type}
              <SpeakButton text={`${start.restated}. ${start.opening}`} />
            </div>
            <Markdown>{`**Restated:** ${start.restated}\n\n${start.opening}`}</Markdown>
          </div>

          <div className="chips" style={{ marginTop: 14 }}>
            {PHASES.map((ph, i) => (
              <button
                key={ph.key}
                className={`chip ${i === phase ? "active" : ""}`}
                onClick={() => goPhase(i)}
                disabled={i > phase}
              >
                {i < phase ? "✓" : ph.icon} {i + 1}. {ph.title}
              </button>
            ))}
          </div>

          <aside className="compass">
            <h5>{p.icon} Pólya&rsquo;s compass · phase {phase + 1}</h5>
            <ul>
              {p.questions.map((q) => (
                <li key={q}>
                  <button className="compass-q" onClick={() => appendQuestion(q)} title="Add to your workspace">
                    {q}
                  </button>
                </li>
              ))}
            </ul>
            <cite>— George Pólya, <em>How to Solve It</em></cite>
          </aside>

          <div className="scene">
            <h4>{p.icon} {p.title}</h4>
            <p className="dsub">{p.intro}</p>
            <div className="ask-row">
              <MicButton
                onDictate={(t) => setInput((v) => (v ? `${v} ${t}` : t))}
                disabled={busy}
              />
              <textarea
                className="polya-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Write (or dictate) your thinking for this step…"
                rows={4}
              />
            </div>
            <div className="nav">
              <button className="send" onClick={() => void getFeedback(false)} disabled={busy}>
                {busy ? "…" : "Get feedback"}
              </button>
              <button className="btn" onClick={() => void getFeedback(true)} disabled={busy}>
                I&rsquo;m stuck
              </button>
              <button className="btn" onClick={nextPhase} disabled={phase >= PHASES.length - 1}>
                Next step →
              </button>
            </div>

            {coach && (
              <div className="coach">
                {(coach.verified || coach.revised) && (
                  <div className="badges">
                    {coach.verified && <span className="badge-ok">✓ verified</span>}
                    {coach.revised && <span className="badge-rev">✎ revised</span>}
                  </div>
                )}
                <div className="coach-fb">
                  <Markdown>{coach.feedback}</Markdown>
                  <SpeakButton text={coach.feedback} />
                  <SaveCard question={problem} answer={coach.feedback} topic={problem.slice(0, 200)} source="polya" sourceRef={p.key} />
                </div>
                {coach.hint && (
                  <details className="coach-hint">
                    <summary>Need a hint?</summary>
                    <Markdown>{coach.hint}</Markdown>
                  </details>
                )}
                {coach.suggestions.length > 0 && (
                  <ul className="coach-sugg">
                    {coach.suggestions.map((s, i) => (
                      <li key={i}>
                        <button className="compass-q" onClick={() => appendQuestion(s)} title="Add to your workspace">
                          💡 {s}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {coach.ready && <div className="coach-ready">👍 Looks solid — move to the next step.</div>}
              </div>
            )}
          </div>

          <details className="notebook" open>
            <summary>My notebook</summary>
            {Object.keys(notes).length === 0 ? (
              <p className="set-hint">Your notes from each phase collect here.</p>
            ) : (
              PHASES.filter((ph) => notes[ph.key]).map((ph) => (
                <div key={ph.key} className="notebook-entry">
                  <strong>{ph.icon} {ph.title}</strong>
                  <Markdown>{notes[ph.key]}</Markdown>
                </div>
              ))
            )}
          </details>
        </div>
      )}
    </div>
  );
}
