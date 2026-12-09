import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { blankLines } from "./writerLines";

const LazyMathWriter = lazy(() => import("./MathWriter"));
const LazyLinAlg = lazy(() => import("./LinAlgPanel"));
import Markdown from "./Markdown";
import { MicButton, SpeakButton } from "./VoiceControls";
import { getLevel, useLevel } from "./level";
import {
  fetchPrereqs, fetchProgress, fetchSources, nextProblem, ownProblem, review,
  type Area, type Boxes, type Prereq, type Problem, type Progress, type Review,
} from "./practiceApi";
import { AREA_INFO, EXAMPLES, HABITS, LOOP } from "./practiceGuide";
import { CiteElements, ElementsChips, FigurePanel, isGeometry, RoomLinks } from "./PracticeGeometry";
import ProofSteps from "./ProofSteps";
import { takePracticePick } from "./euclidLink";
import { announce, focusNew, plainText } from "./announce";

const AREAS: Area[] = ["want", "have", "plan", "execute"];
const EMPTY: Boxes = { want: "", have: "", plan: "", work: "", answer: "", check: "" };
const PREFS_KEY = "ew.practice.prefs";
/** Source value for "bring your own problem" (client-side: nothing to fetch). */
export const OWN = "own";

/** Own problems have no feed to re-fetch from, so their text rides along. */
function ownTextOf(p: Problem): string | undefined {
  return p.source === "custom" ? p.text : undefined;
}

type Mode = "tutor" | "drill";
interface Prefs { source: string; difficulty: string; mode: Mode; cover: boolean }

function loadPrefs(): Prefs {
  const base: Prefs = { source: "mixed", difficulty: "any", mode: "tutor", cover: true };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") };
  } catch {
    return base;
  }
}

/** Split off the final sentence (the question) so it can be covered while reading. */
function splitQuestion(text: string): [string, string] {
  const m = text.match(/^([\s\S]*[.!:)])\s+([^.!?]*\?)\s*$/);
  return m ? [m[1], m[2]] : [text, ""];
}

function Dots({ score }: { score: number }) {
  return (
    <span className="pr-dots" aria-label={`${score} of 3`}>
      {[1, 2, 3].map((i) => <span key={i} className={i <= score ? "on" : ""} />)}
    </span>
  );
}

function fmtTime(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The source list, grouped so a long one stays scannable. */
function sourceGroups(sources: Record<string, string>): [string, [string, string][]][] {
  const groups: Record<string, [string, string][]> = {};
  for (const [k, v] of Object.entries(sources)) {
    const g = k.startsWith("lib_") ? "Written from your reference library"
      : v.endsWith("(NuminaMath)") ? "Subject problem sets (NuminaMath)"
      : v.endsWith("(MATH)") ? "Competition problems (MATH)"
      : k === "classic" ? "Offline" : "For you";
    (groups[g] ??= []).push([k, v.replace(/ \((MATH|NuminaMath)\)$/, "")]);
  }
  const order = ["For you", "Subject problem sets (NuminaMath)", "Written from your reference library", "Competition problems (MATH)", "Offline"];
  return order.filter((g) => groups[g]).map((g) => [g, groups[g]]);
}

export default function Practice({ onAsk, seedSource, onSeedUsed }: {
  onAsk: (q: string) => void;
  /** A stream chosen elsewhere (the Today screen), e.g. "focus" for weak spots. */
  seedSource?: string | null;
  onSeedUsed?: () => void;
}) {
  const [prefs, setPrefs] = useState<Prefs>(() => ({ ...loadPrefs(), ...(seedSource ? { source: seedSource } : {}) }));
  const [level] = useLevel();
  const [ownText, setOwnText] = useState("");
  const [writing, setWriting] = useState<boolean | "linalg">(false);

  function startOwn() {
    const p = ownProblem(ownText.trim());
    setProblem(p);
    setBoxes(EMPTY);
    setChecks({});
    setFinal(null);
    setRevealed(false);
    setSeconds(0);
    setPrereqs(null);
    fetchPrereqs(p.id, getLevel(), p.text).then(setPrereqs).catch(() => setPrereqs([]));
  }
  const [sources, setSources] = useState<Record<string, string>>({ mixed: "Mixed (matches your level)" });
  const [problem, setProblem] = useState<Problem | null>(null);
  const [boxes, setBoxes] = useState<Boxes>(EMPTY);
  const [checks, setChecks] = useState<Partial<Record<Area, Review["areas"][Area]>>>({});
  const [checking, setChecking] = useState<Area | null>(null);
  const [final, setFinal] = useState<Review | null>(null);
  const [grading, setGrading] = useState(false);
  const [prereqs, setPrereqs] = useState<Prereq[] | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [exampleKey, setExampleKey] = useState(EXAMPLES[0].key);
  const seen = useRef<string[]>([]);
  const prefetched = useRef<Promise<Problem> | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch { /* storage may be blocked; prefs just won't persist */ }
  }, [prefs]);

  // Timer runs until the grid is graded.
  useEffect(() => {
    if (!problem || final) return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [problem, final]);

  const refreshProgress = useCallback(() => {
    fetchProgress().then(setProgress).catch(() => {});
  }, []);

  const prefetch = useCallback(
    (p: Prefs) => {
      const pending = nextProblem(p.source, getLevel(), p.difficulty, seen.current);
      pending.catch(() => {});
      prefetched.current = pending;
    },
    []
  );

  const load = useCallback(
    async (p: Prefs, usePrefetched: boolean) => {
      if (p.source === OWN) {
        // Bring your own problem: clear the grid and wait for the learner's text.
        setProblem(null);
        setBoxes(EMPTY);
        setChecks({});
        setFinal(null);
        setPrereqs(null);
        setStatus("");
        return;
      }
      setLoading(true);
      // A syllabus topic's problem may need writing and checking first, which takes a while.
      setStatus(p.source === "syllabus" ? "Fetching a problem for your syllabus topic (writing and checking a new one can take a minute)…" : "Fetching a problem…");
      try {
        const pick = takePracticePick();
        const pending = usePrefetched && prefetched.current && !pick
          ? prefetched.current
          : nextProblem(p.source, getLevel(), p.difficulty, seen.current, pick);
        const next = await pending;
        seen.current = [...seen.current, next.id];
        setProblem(next);
        announce(`New problem${next.note ? ", a second try" : ""}: ${plainText(next.text, 300)}`);
        setBoxes(EMPTY);
        setChecks({});
        setFinal(null);
        setPrereqs(null);
        setRevealed(false);
        setSeconds(0);
        setStatus("");
        fetchPrereqs(next.id, getLevel()).then(setPrereqs).catch(() => setPrereqs([]));
        setOwnText("");
        prefetch(p); // the stream: the next problem is ready before you ask
      } catch (e) {
        setStatus(`Couldn't fetch a problem: ${(e as Error).message}`);
        announce(`Couldn't fetch a problem: ${(e as Error).message}`, true);
      } finally {
        setLoading(false);
      }
    },
    [prefetch]
  );

  useEffect(() => {
    fetchSources().then((s) => setSources(s.sources)).catch(() => {});
    refreshProgress();
    void load(prefs, false);
    if (seedSource) onSeedUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new stream chosen elsewhere while this tab stays mounted.
  useEffect(() => {
    if (!seedSource || seedSource === prefs.source) return;
    changePref("source", seedSource);
    onSeedUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedSource]);

  // The level is app-wide: a change anywhere brings a problem that suits it.
  const firstLevel = useRef(level);
  useEffect(() => {
    if (level === firstLevel.current) return;
    firstLevel.current = level;
    prefetched.current = null;
    if (prefs.source === OWN) return; // never discard the learner's own problem
    void load(prefs, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level]);

  function changePref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    if (key === "source" || key === "difficulty") {
      prefetched.current = null;
      void load(next, false);
    }
  }

  async function checkArea(area: Area) {
    if (!problem || checking) return;
    setChecking(area);
    try {
      const r = await review({ problem_id: problem.id, problem_text: ownTextOf(problem), area, boxes, level, mode: prefs.mode });
      setChecks((c) => ({ ...c, [area]: r.areas[area] }));
      const a = r.areas[area];
      if (a) announce(`${AREA_INFO[area].title}: ${a.score} of 3. ${plainText(a.feedback, 300)}`);
    } catch (e) {
      setStatus(`Check failed: ${(e as Error).message}`);
      announce(`Check failed: ${(e as Error).message}`, true);
    } finally {
      setChecking(null);
    }
  }

  async function grade() {
    if (!problem || grading) return;
    setGrading(true);
    setStatus("Your tutor is reviewing all four boxes…");
    try {
      const r = await review({ problem_id: problem.id, problem_text: ownTextOf(problem), area: "all", boxes, level, mode: prefs.mode, seconds });
      setFinal(r);
      const total = AREAS.reduce((n, k) => n + (r.areas[k]?.score ?? 0), 0);
      const verdict = r.answer_correct === true ? " Answer correct." : r.answer_correct === false ? " The answer differs from the reference." : "";
      announce(`Grid score ${total} of 12.${verdict} ${plainText(r.summary || "", 300)}`);
      window.setTimeout(() => focusNew(document.querySelector<HTMLElement>(".pr-final h4")), 0);
      setRevealed(true);
      setStatus("");
      refreshProgress();
    } catch (e) {
      setStatus(`Grading failed: ${(e as Error).message}`);
      announce(`Grading failed: ${(e as Error).message}`, true);
    } finally {
      setGrading(false);
    }
  }

  const set = (k: keyof Boxes) => (v: string) => setBoxes((b) => ({ ...b, [k]: v }));
  const append = (k: keyof Boxes) => (t: string) => setBoxes((b) => ({ ...b, [k]: b[k] ? `${b[k]} ${t}` : t }));
  const [setup, question] = problem ? splitQuestion(problem.text) : ["", ""];
  const covered = prefs.cover && !revealed && !!question;
  const focus = progress?.focus ?? null;
  const tutor = prefs.mode === "tutor";
  const filled = AREAS.filter((a) => (a === "execute" ? boxes.work || boxes.answer : boxes[a]).trim()).length;

  return (
    <div className="lesson practice">
      <div className="lesson-bar">
        <select value={prefs.source} onChange={(e) => changePref("source", e.target.value)} title="Where problems come from" aria-label="Where problems come from">
          <option value={OWN}>✍️ Your own problem</option>
          {sourceGroups(sources).map(([group, items]) => (
            <optgroup key={group} label={group}>
              {items.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </optgroup>
          ))}
        </select>
        <select value={prefs.difficulty} onChange={(e) => changePref("difficulty", e.target.value)} title="Difficulty (MATH levels)" aria-label="Difficulty">
          <option value="any">Any difficulty</option>
          <option value="easy">Easy</option>
          <option value="medium">Medium</option>
          <option value="hard">Hard</option>
        </select>
        <div className="pr-mode" role="group" aria-label="Mode">
          <button className={tutor ? "on" : ""} onClick={() => changePref("mode", "tutor")}
                  title="Check each box with the tutor as you go">Tutor</button>
          <button className={!tutor ? "on" : ""} onClick={() => changePref("mode", "drill")}
                  title="Fill all four boxes against the clock, then grade once">Drill</button>
        </div>
        <button className="send" onClick={() => void load(prefs, true)} disabled={loading}>
          {loading ? "Loading…" : prefs.source === OWN ? "New problem" : final ? "Next problem →" : "Skip →"}
        </button>
        <span className="status">{status}</span>
      </div>

      <div className="lesson-body">
        {progress && (
          <div className="pr-progress">
            <div className="pr-stat">
              <strong>{progress.today}/{progress.daily_goal}</strong> today
              <div className="pr-goal"><span style={{ width: `${Math.min(100, (progress.today / progress.daily_goal) * 100)}%` }} /></div>
            </div>
            <div className="pr-stat"><strong>{progress.streak_days}</strong> day streak{progress.streak_days > 0 ? " 🔥" : ""}</div>
            <div className="pr-stat"><strong>{progress.total}</strong> grids</div>
            {AREAS.map((a) => {
              const t = progress.areas[a];
              const delta = t.recent != null && t.previous != null ? t.recent - t.previous : null;
              return (
                <div key={a} className={`pr-stat pr-area ${focus === a ? "focus" : ""}`} title="Average score, last 7 days (out of 3)">
                  {AREA_INFO[a].icon} {AREA_INFO[a].title}{" "}
                  <strong>{t.recent != null ? t.recent.toFixed(1) : "–"}</strong>
                  {delta != null && Math.abs(delta) >= 0.1 && (
                    <span className={delta > 0 ? "up" : "down"}>{delta > 0 ? " ▲" : " ▼"}</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {focus && (
          <p className="pr-focus">
            Today&rsquo;s focus: <strong>{AREA_INFO[focus].icon} {AREA_INFO[focus].title}</strong>. It&rsquo;s your
            lowest box this week. {AREA_INFO[focus].tip}
          </p>
        )}

        <details className="pr-guide" open={progress?.total === 0 && window.matchMedia("(min-width: 761px)").matches}>
          <summary>How it works: Pólya&rsquo;s loop and the Want / Have / Plan grid</summary>
          <p>
            Overcomplicating a problem rarely comes from missing knowledge. It happens when working memory tries to
            hold the story, the constraints, the variables and the calculation all at once. Writing them into
            fixed boxes, in a fixed order, turns that tangle into a calm checklist.
          </p>
          <ol className="pr-loop">
            {LOOP.map(([t, d]) => <li key={t}><strong>{t}.</strong> {d}</li>)}
          </ol>
          <h5>Habits that build muscle memory</h5>
          <ul>{HABITS.map(([t, d]) => <li key={t}><strong>{t}:</strong> {d}</li>)}</ul>
          <h5>Worked examples</h5>
          <div className="chips">
            {EXAMPLES.map((ex) => (
              <button key={ex.key} className={`chip ${ex.key === exampleKey ? "active" : ""}`} onClick={() => setExampleKey(ex.key)}>
                {ex.title}
              </button>
            ))}
          </div>
          {EXAMPLES.filter((ex) => ex.key === exampleKey).map((ex) => (
            <div key={ex.key} className="pr-example">
              <Markdown>{`**The problem:** ${ex.problem}`}</Markdown>
              <div className="pr-grid">
                <div className="pr-cell"><h6>{AREA_INFO.want.icon} Want</h6><Markdown>{ex.want}</Markdown></div>
                <div className="pr-cell"><h6>{AREA_INFO.have.icon} Have</h6><Markdown>{ex.have.map((h) => `- ${h}`).join("\n")}</Markdown></div>
                <div className="pr-cell"><h6>{AREA_INFO.plan.icon} Plan</h6><Markdown>{ex.plan}</Markdown></div>
              </div>
              <p className="pr-why"><strong>Why this prevents overthinking:</strong> {ex.why}</p>
              <div className="pr-cell"><h6>{AREA_INFO.execute.icon} Execute</h6><Markdown>{ex.execute}</Markdown>
                <Markdown>{`**Verify:** ${ex.verify}`}</Markdown></div>
            </div>
          ))}
        </details>

        {!problem && prefs.source === OWN && (
          <div className="scene pr-own">
            <h4>✍️ Your own problem</h4>
            <p className="dsub">
              Homework, a puzzle, something from a book: paste or dictate it, then work it through the same four
              boxes. With no answer key, the tutor checks your reasoning instead of a final number.
            </p>
            <div className="ask-row">
              <MicButton onDictate={(t) => setOwnText((v) => (v ? `${v} ${t}` : t))} />
              <textarea
                value={ownText}
                onChange={(e) => setOwnText(e.target.value)}
                rows={4}
                placeholder="e.g. How many ways can you make change for a dollar with quarters, dimes and nickels?"
                aria-label="Your problem"
              />
            </div>
            <div className="nav">
              <button className="send" onClick={startOwn} disabled={!ownText.trim()}>Start</button>
            </div>
          </div>
        )}

        {problem && (
          <>
            <div className="scene pr-problem">
              <div className="scene-meta">
                {problem.subject}{problem.difficulty ? ` · ${problem.difficulty}` : ""}
                {" · "}
                {problem.source_url
                  ? <a href={problem.source_url} target="_blank" rel="noreferrer">{problem.source_label}</a>
                  : problem.source_label}
                <span className="pr-timer" title="Time on this problem">⏱ {fmtTime(seconds)}</span>
                <SpeakButton text={problem.text} />
              </div>
              {problem.note && <p className="pr-retry">{problem.note.startsWith("Second try") ? "🔁" : "ℹ️"} {problem.note}</p>}
              <Markdown>{setup}</Markdown>
              {question && (
                <div className={`pr-question ${covered ? "covered" : ""}`}>
                  {covered ? (
                    <button className="pr-uncover" onClick={() => setRevealed(true)}>
                      🫣 The question is covered. Map the setup into Have first, then click to uncover it.
                    </button>
                  ) : (
                    <Markdown>{question}</Markdown>
                  )}
                </div>
              )}
              <ElementsChips refs={problem.elements} />
              <RoomLinks subject={problem.subject} refs={problem.elements} />
              <label className="pr-cover-toggle">
                <input type="checkbox" checked={prefs.cover} onChange={(e) => changePref("cover", e.target.checked)} />
                Cover the question while I read the setup
              </label>
            </div>

            {(!problem.proof || problem.proof.figure.length > 0) && <FigurePanel
              problemId={problem.id}
              initial={problem.proof?.figure ?? []}
              problemText={problem.text}
              onFacts={(f) => setBoxes((b) => (b.figure === f ? b : { ...b, figure: f }))}
              open={isGeometry(problem.subject, problem.elements) || !!problem.proof?.figure.length}
              onToHave={(t) => setBoxes((b) => ({ ...b, have: b.have.trim() ? `${b.have.trim()}\n${t}` : t }))}
              onAsk={onAsk}
            />}

            <details className="pr-prereqs">
              <summary>💡 Hint: what you need to know before you start</summary>
              {prereqs === null ? (
                <p className="set-hint">Finding the prerequisites…</p>
              ) : prereqs.length === 0 ? (
                <p className="set-hint">No prerequisites found for this one.</p>
              ) : (
                <ul>
                  {prereqs.map((p) => (
                    <li key={p.concept}>
                      <strong>{p.concept}</strong>{p.refresher ? <>: <Markdown>{p.refresher}</Markdown></> : null}
                      <button className="link" onClick={() => onAsk(p.concept_name || p.concept)}>
                        {p.concept_name ? `Learn ${p.concept_name} →` : "Learn this →"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </details>

            <div className="pr-grid">
              {(["want", "have", "plan"] as const).map((a) => (
                <div key={a} className={`pr-cell pr-input ${focus === a ? "focus" : ""}`}>
                  <h6>{AREA_INFO[a].icon} {AREA_INFO[a].title}</h6>
                  <p className="pr-tip">{a === "plan" && problem.plan_hint ? problem.plan_hint : AREA_INFO[a].tip}</p>
                  <div className="ask-row">
                    <textarea
                      value={boxes[a]}
                      onChange={(e) => set(a)(e.target.value)}
                      placeholder={AREA_INFO[a].placeholder}
                      rows={a === "want" ? 3 : 5}
                      disabled={!!final}
                      aria-label={AREA_INFO[a].title}
                    />
                  </div>
                  <div className="pr-cell-actions">
                    <MicButton onDictate={append(a)} disabled={!!final} />
                    {a === "plan" && !final && (problem.elements?.length || isGeometry(problem.subject) || /number theory/i.test(problem.subject)) && (
                      <CiteElements
                        suggested={problem.elements}
                        numbers={/number theory/i.test(problem.subject)}
                        onCite={(t) => setBoxes((b) => ({ ...b, plan: b.plan.trim() ? `${b.plan.trim()}\n${t}` : t }))}
                      />
                    )}
                    {tutor && !final && (
                      <button className="btn" onClick={() => void checkArea(a)} disabled={!!checking || !boxes[a].trim()}>
                        {checking === a ? "Checking…" : `Check ${AREA_INFO[a].title}`}
                      </button>
                    )}
                  </div>
                  <AreaFeedback r={final?.areas[a] ?? checks[a]} />
                </div>
              ))}
            </div>

            <div className={`pr-cell pr-input pr-execute ${focus === "execute" ? "focus" : ""}`}>
              <h6>{AREA_INFO.execute.icon} {problem.proof ? "Execute: the proof, step by step" : "Execute"}</h6>
              {problem.proof ? (
                <ProofSteps problemId={problem.id} spec={problem.proof} level={level} disabled={!!final}
                            onText={(t) => setBoxes((b) => (b.work === t ? b : { ...b, work: t }))} />
              ) : (<>
              <p className="pr-tip">{AREA_INFO.execute.tip}</p>
              <textarea value={boxes.work} onChange={(e) => set("work")(e.target.value)}
                        placeholder={AREA_INFO.execute.placeholder} rows={5} disabled={!!final} aria-label="Working" />
              <div className="pr-answer-row">
                <label>
                  Final answer
                  <input value={boxes.answer} onChange={(e) => set("answer")(e.target.value)}
                         placeholder="e.g. 20/3" disabled={!!final} />
                </label>
                <label className="grow">
                  Verify
                  <input value={boxes.check} onChange={(e) => set("check")(e.target.value)}
                         placeholder="units / sign / plug it back in / does it fit the story?" disabled={!!final} />
                </label>
              </div>
              <div className="pr-cell-actions">
                <MicButton onDictate={append("work")} disabled={!!final} />
                {!final && (
                  <button className="btn" onClick={() => setWriting(true)} title="Write maths by voice, keypad or switch, then insert it here">
                    ✎ Write with voice or keypad
                  </button>
                )}
                {!final && /matri|vector|determinant|eigen|linear algebra|complex|imaginary|argand/i.test(`${problem.subject} ${problem.text}`) && (
                  <button className="btn" onClick={() => setWriting("linalg")} title="Set up matrices, vectors or complex numbers, operate on them and see them; insert results here">
                    🧮 Matrices, vectors, ℂ
                  </button>
                )}
                {tutor && !final && (
                  <button className="btn" onClick={() => void checkArea("execute")}
                          disabled={!!checking || !(boxes.work.trim() || boxes.answer.trim())}>
                    {checking === "execute" ? "Checking…" : "Check Execute"}
                  </button>
                )}
              </div>
              </>)}
              <AreaFeedback r={final?.areas.execute ?? checks.execute} />
            </div>

            {writing && (
              <WriterDialog
                level={level}
                tool={writing === "linalg" ? "linalg" : "writer"}
                onAsk={onAsk}
                onClose={() => setWriting(false)}
                onInsert={(latexLines) => {
                  setBoxes((b) => ({ ...b, work: [b.work.trim(), ...latexLines.map((l) => `$${l}$`)].filter(Boolean).join("\n") }));
                  setWriting(false);
                }}
              />
            )}

            {!final && (
              <div className="nav">
                <button className="send" onClick={() => void grade()} disabled={grading || filled === 0}>
                  {grading ? "Grading…" : "Grade my grid"}
                </button>
                <span className="status">{filled}/4 boxes filled{!tutor && " · Drill: no checks until you grade"}</span>
              </div>
            )}

            {final && <FinalReview r={final} boxes={boxes} onNext={() => void load(prefs, true)} />}
          </>
        )}
      </div>
    </div>
  );
}

function AreaFeedback({ r }: { r?: Review["areas"][Area] }) {
  if (!r) return null;
  return (
    <div className={`pr-fb s${r.score}`}>
      <Dots score={r.score} />
      <Markdown>{r.feedback}</Markdown>
      {r.hint && (
        <details className="coach-hint">
          <summary>Nudge</summary>
          <Markdown>{r.hint}</Markdown>
        </details>
      )}
    </div>
  );
}

function FinalReview({ r, boxes, onNext }: { r: Review; boxes: Boxes; onNext: () => void }) {
  const total = AREAS.reduce((s, a) => s + (r.areas[a]?.score ?? 0), 0);
  return (
    <div className="scene pr-final">
      <h4>
        Grid score {total}/12
        {r.answer_correct === true && <span className="badge-ok">✓ answer correct</span>}
        {r.answer_correct === false && <span className="badge-rev">✗ answer differs</span>}
      </h4>
      <div className="pr-scoreline">
        {AREAS.map((a) => (
          <span key={a}>{AREA_INFO[a].icon} {AREA_INFO[a].title} <Dots score={r.areas[a]?.score ?? 0} /></span>
        ))}
      </div>
      {r.summary && <div className="pr-summary"><Markdown>{r.summary}</Markdown></div>}
      {r.reference_answer && <Markdown>{`**Reference answer:** $${r.reference_answer}$`}</Markdown>}

      {r.model_grid && (
        <>
          <h5>Your grid next to a model grid</h5>
          <div className="pr-compare">
            <div className="pr-cell"><h6>Your Want</h6><Markdown>{boxes.want || "_(empty)_"}</Markdown></div>
            <div className="pr-cell model"><h6>Model Want</h6><Markdown>{r.model_grid.want}</Markdown></div>
            <div className="pr-cell"><h6>Your Have</h6><Markdown>{boxes.have || "_(empty)_"}</Markdown></div>
            <div className="pr-cell model"><h6>Model Have</h6><Markdown>{r.model_grid.have.map((h) => `- ${h}`).join("\n")}</Markdown></div>
            <div className="pr-cell"><h6>Your Plan</h6><Markdown>{boxes.plan || "_(empty)_"}</Markdown></div>
            <div className="pr-cell model"><h6>Model Plan</h6><Markdown>{r.model_grid.plan}</Markdown></div>
          </div>
        </>
      )}
      {r.solution && (
        <details className="pr-solution">
          <summary>Reference solution</summary>
          <Markdown>{r.solution}</Markdown>
        </details>
      )}
      <div className="nav">
        <button className="send" onClick={onNext}>Next problem →</button>
      </div>
    </div>
  );
}

/** The maths writer in a dialog: write by voice, keypad or switch, then insert into Execute. */
function WriterDialog({ level, onClose, onInsert, tool = "writer", onAsk }: {
  level: string;
  onClose: () => void;
  onInsert: (lines: string[]) => void;
  /** The maths writer, or the matrices / vectors / complex numbers workspace. */
  tool?: "writer" | "linalg";
  onAsk?: (q: string) => void;
}) {
  const [lines, setLines] = useState(blankLines);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="writer-h" tabIndex={-1} ref={box}>
        <div className="dialog-head">
          <h3 id="writer-h">{tool === "linalg" ? "Matrices, vectors and complex numbers" : "Write your working"}</h3>
          <button className="link" onClick={onClose}>Close</button>
        </div>
        <Suspense fallback={<p className="status">Loading the maths writer…</p>}>
          {tool === "linalg"
            ? <LazyLinAlg onInsert={onInsert} onAsk={onAsk ?? (() => {})} />
            : <LazyMathWriter level={level} lines={lines} onLines={setLines} onInsert={onInsert} />}
        </Suspense>
      </div>
    </div>
  );
}
