import { useEffect, useRef, useState } from "react";
import BasedOn, { type Source } from "./BasedOn";
import { streamLesson, fetchScene, type LessonBuild, type LessonScene,
  assessProbes,
  fetchProbes,
  type Probe,
  type ProbeAssessment,
} from "./lessonApi";
import { streamTutor, type TutorAids, type TutorMeta } from "./api";
import { MicButton, SpeakButton, speakInLanguage } from "./VoiceControls";
import Markdown from "./Markdown";
import TMarkdown from "./TMarkdown";
import { languageInfo, useAutoTranslate, useLanguage } from "./language";
import Waiting from "./Waiting";
import Animation from "./Animation";
import VizPanel from "./VizPanel";
import Scratchpad from "./Scratchpad";
import { exportLesson } from "./exportLesson";
import { useLevel } from "./level";
import { checkRecall, recordEvent } from "./learningApi";
import { SaveCard } from "./SaveCard";
import { voice } from "./voice";
import { announce, focusNew, plainText } from "./announce";

const TYPE_ICON: Record<string, string> = { explain: "📖", example: "🧮", quiz: "❓" };

// A curated ladder of self-learning concepts — good "aha" topics that make
// strong Feynman lessons, from everyday intuition to deeper ideas.
const STARTERS = [
  "Why is a negative times a negative positive?",
  "What is the Pythagorean theorem, really?",
  "Why is the area of a circle πr²?",
  "What does a derivative actually measure?",
  "Why do we need imaginary numbers?",
  "What makes prime numbers special?",
  "Why does e^(iπ) + 1 = 0?",
  "How does modular arithmetic power cryptography?",
];

/**
 * Recall before recognition: for a short answer, the learner writes it before
 * seeing the options (retrieval builds memory; recognising a choice mostly
 * doesn't).
 * Numbers are checked automatically; otherwise they compare their answer with
 * the correct option and say honestly whether they had it. "Just show me the
 * options" keeps the plain multiple choice.
 */
function Quiz({ scene, topic }: { scene: LessonScene; topic: string }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [recall, setRecall] = useState("");
  const correct = scene.correct_index ?? 0;
  const choices = scene.choices || [];
  // Recall only suits a short answer (a number, a word, a formula); nobody can
  // reproduce a paragraph-long option from memory, so those go straight to choice.
  const recallable = (choices[correct] || "").length <= 60;
  const [mode, setMode] = useState<"recall" | "revealed" | "choices">(recallable ? "recall" : "choices");
  const [verdict, setVerdict] = useState<boolean | null>(null); // recall result, once known

  const pick = (i: number) => {
    setPicked(i);
    announce(i === correct ? `Correct. ${plainText(scene.explanation || "", 300)}` : `Not quite. The answer is ${plainText(choices[correct] || "", 200)}. ${plainText(scene.explanation || "", 300)}`);
    recordEvent(topic, "quiz", i === correct ? 1 : 0, "lesson-quiz"); // feeds the Today map
  };
  const judge = (had: boolean) => {
    setVerdict(had);
    announce(`${had ? "Recalled it." : "Missed this time."} ${plainText(scene.explanation || "", 300)}`);
    recordEvent(topic, "quiz", had ? 1 : 0, "lesson-recall");
  };
  async function check() {
    setMode("revealed");
    announce(`The answer is ${plainText(choices[correct] || "", 200)}. Did you have it?`);
    try {
      const r = await checkRecall(recall, choices[correct] || "");
      if (r !== null) judge(r);
    } catch {
      /* leave it to the learner's own judgement */
    }
  }

  return (
    <div>
      <p className="q">
        <TMarkdown>{scene.question || ""}</TMarkdown>
      </p>
      {mode === "recall" && (
        <div className="recall">
          <label className="set-hint" htmlFor="recall-input">Answer from memory first, before you see the options:</label>
          <div className="ask-row">
            <input
              id="recall-input"
              value={recall}
              onChange={(e) => setRecall(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && recall.trim() && void check()}
              placeholder="Your answer"
            />
            <button className="send" onClick={() => void check()} disabled={!recall.trim()}>Check</button>
          </div>
          <button className="link" onClick={() => setMode("choices")}>Just show me the options</button>
        </div>
      )}
      {mode === "revealed" && (
        <div className="recall">
          <div className="choices">
            {choices.map((c, i) => (
              <div key={i} className={`choice ${i === correct ? "right" : ""}`}>{c}</div>
            ))}
          </div>
          <p className="set-hint">You wrote: <em>{recall}</em></p>
          {verdict === null ? (
            <div className="recall-judge">
              <span>Did you have it?</span>
              <button className="btn" onClick={() => judge(true)}>Yes, same idea</button>
              <button className="btn" onClick={() => judge(false)}>No, I missed it</button>
            </div>
          ) : (
            <div className="feedback">
              {verdict ? "✅ Recalled it. That's the strongest kind of practice. " : "❌ Not this time; seeing why is the point. "}
              <TMarkdown>{scene.explanation || ""}</TMarkdown>
            </div>
          )}
        </div>
      )}
      {mode === "choices" && (
        <>
          <div className="choices">
            {choices.map((c, i) => {
              const state = picked === null ? "" : i === correct ? "right" : i === picked ? "wrong" : "";
              return (
                <button key={i} className={`choice ${state}`} onClick={() => pick(i)} disabled={picked !== null}>
                  {c}
                </button>
              );
            })}
          </div>
          {picked !== null && (
            <div className="feedback">
              {picked === correct ? "✅ Correct! " : "❌ Not quite. "}
              <TMarkdown>{scene.explanation || ""}</TMarkdown>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// Three quick checks of what the learner already knows, built from the topic.
// The result sets the level and a prior-knowledge note the lesson builds on.
function ProbeCheck({
  topic,
  level,
  onDone,
  onClose,
  onBuild,
}: {
  topic: string;
  level: string;
  onDone: (a: ProbeAssessment) => void;
  onClose: () => void;
  /** Go straight on to the lesson, built on what the check found. */
  onBuild?: () => void;
}) {
  const [probes, setProbes] = useState<Probe[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [result, setResult] = useState<ProbeAssessment | null>(null);
  useEffect(() => {
    let live = true;
    fetchProbes(topic, level)
      .then((p) => live && setProbes(p))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic]);
  const answered = probes ? probes.every((p) => p.id in answers) : false;
  async function finish() {
    if (!probes) return;
    try {
      const a = await assessProbes(topic, level, probes, answers);
      setResult(a);
      onDone(a);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="probe">
      <div className="probe-head">
        <strong>Before we start: what do you already picture?</strong>
        <button className="link" onClick={onClose}>
          Skip
        </button>
      </div>
      {error && <div className="status">Could not write the check: {error}</div>}
      {!probes && !error && <div className="status">Writing three quick questions from the material…</div>}
      {probes &&
        probes.map((p, k) => (
          <div key={p.id} className="probe-q">
            <p className="q">
              <span className="probe-kind">{k + 1}.</span> <Markdown>{p.question}</Markdown>
            </p>
            <div className="choices">
              {p.options.map((o, i) => {
                const picked = answers[p.id];
                const state =
                  result === null ? (picked === i ? "active" : "") : i === p.answer_index ? "right" : picked === i ? "wrong" : "";
                return (
                  <button
                    key={i}
                    className={`choice ${state}`}
                    disabled={result !== null}
                    onClick={() => setAnswers((prev) => ({ ...prev, [p.id]: i }))}
                  >
                    {o}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      {probes && result === null && (
        <button className="send" onClick={() => void finish()} disabled={!answered}>
          Check and set my starting point
        </button>
      )}
      {result && (
        <div className="feedback">
          {result.summary} The lesson will build on what you know
          {result.known.length ? ` (${result.known.join(", ")})` : ""}
          {result.gaps.length ? `, review ${result.gaps.join(" and ")} first` : ""}
          {result.misconceptions.length ? ", and tackle the tempting wrong answer head-on" : ""}.
          {onBuild && (
            <div className="nav">
              <button className="send" onClick={onBuild}>Build my lesson →</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Shown when a language other than English is chosen: answers in it automatically, or not. */
function AutoTranslateToggle() {
  const [lang] = useLanguage();
  const [auto, setAuto] = useAutoTranslate();
  const [native, setNative] = useState("");
  useEffect(() => { void languageInfo(lang).then((l) => setNative(l.native)); }, [lang]);
  if (lang === "en") return null;
  return (
    <label className="ask-aloud" title="Show each answer and lesson in your language once it is finished">
      <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> 🌐 Answers in {native}
    </label>
  );
}

function Classmate({ q, a }: { q?: string | null; a?: string | null }) {
  if (!q) return null;
  return (
    <div className="classmate">
      <div className="cm-q">
        <strong>🧑‍🎓 Maya asks:</strong> <Markdown>{q}</Markdown>
      </div>
      <details>
        <summary>See the answer</summary>
        <TMarkdown>{a || ""}</TMarkdown>
      </details>
    </div>
  );
}

function AskBox({
  context,
  level,
  sessionId,
  placeholder,
  onAnswer,
  onExchange,
  thread = false,
  autoSpeak = false,
  autoAsk,
  onAutoAsked,
}: {
  /** Ask this at once (a question handed over from another tab). */
  autoAsk?: string | null;
  onAutoAsked?: () => void;
  context: string;
  level: string;
  sessionId: string;
  placeholder?: string;
  onAnswer?: (text: string) => void;
  onExchange?: (q: string, a: string, sources?: Source[]) => void;
  /** The parent shows finished exchanges as a thread; this box shows only the one streaming. */
  thread?: boolean;
  /** Read each finished answer aloud (for learners who listen rather than read). */
  autoSpeak?: boolean;
}) {
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState("");
  const [meta, setMeta] = useState<TutorMeta | null>(null);
  const [aids, setAids] = useState<TutorAids | null>(null);
  const [busy, setBusy] = useState(false);
  const answerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!autoAsk) return;
    setQ(autoAsk);
    void ask(autoAsk);
    onAutoAsked?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAsk]);

  async function ask(override?: string) {
    const text = (override ?? q).trim();
    if (!text || busy) return;
    setBusy(true);
    setAnswer("");
    setMeta(null);
    setAids(null);
    let full = "";
    let gotMeta: TutorMeta | null = null;
    try {
      // The scene context frames the question, but the tutor is asked the
      // learner's actual words so catalog + library matching sees them cleanly.
      await streamTutor(
        text,
        {
          learnerLevel: level,
          sessionId,
          history: context ? [{ role: "assistant", content: context }] : [],
          onMeta: (m) => {
            gotMeta = m;
            setMeta(m);
          },
          onAids: setAids,
        },
        (tok) => {
          full += tok;
          setAnswer(full);
        }
      );
      onAnswer?.(full);
      onExchange?.(text, full, (gotMeta as TutorMeta | null)?.sources);
      if (autoSpeak && full) void speakInLanguage(full);
      else announce(`Answer ready. ${plainText(full)}`);
      if (!thread) window.setTimeout(() => focusNew(answerRef.current), 0);
      if (thread) {
        setAnswer("");
        setQ("");
      }
    } catch (e) {
      setAnswer(`⚠️ ${(e as Error).message}`);
      announce(`The tutor couldn't answer: ${(e as Error).message}`, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="askbox">
      <form
        className="ask-row"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <MicButton
          onDictate={(t) => {
            setQ(t);
            void ask(t);
          }}
        />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder || "Ask about this scene…"}
          disabled={busy}
        />
        <button type="submit" className="send" disabled={busy || !q.trim()}>
          {busy ? "…" : "Ask"}
        </button>
      </form>
      {answer && (
        <div className="bubble assistant ask-answer" ref={answerRef} aria-label="Tutor's answer">
          <TMarkdown final={!busy}>{answer}</TMarkdown>
          <SpeakButton text={answer} />
          {meta && (
            <div className="ask-meta">
              {meta.source === "curated" ? "📗 curated lesson" : "✨ tutor"}
              {meta.library_grounded ? " · grounded in your library" : ""}
              {` · ${meta.learner_level} level`}
              <BasedOn sources={meta.sources} />
            </div>
          )}
          {!busy && !answer.startsWith("⚠️") && (
            <SaveCard question={q} answer={answer} topic={context.slice(0, 200)} source="lesson" sourceRef={sessionId} />
          )}
        </div>
      )}
      {aids && aids.takeaways.length > 0 && (
        <div className="aids">
          <h5>Key takeaways</h5>
          <ul>{aids.takeaways.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </div>
      )}
      {aids && aids.next_questions.length > 0 && (
        <div className="aids">
          <h5>Where to go next</h5>
          <div className="chips">
            {aids.next_questions.map((n, i) => (
              <button key={i} className="chip" onClick={() => { setQ(n); void ask(n); }} disabled={busy}>
                {n}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function Lesson({
  seedTopic,
  seedProbe = false,
  onSeedUsed,
  askMode = false,
  onPractice,
  seedAsk,
  onSeedAskUsed,
}: {
  /** A question to ask the tutor at once, in Ask mode (e.g. working from the Write tab). */
  seedAsk?: string | null;
  onSeedAskUsed?: () => void;
  /** Hand the lesson's topic to Practice (problems on the same idea). */
  onPractice?: (topic: string) => void;
  seedTopic?: string | null;
  /** Open the "Check what I know" questions for the seed instead of building at once. */
  seedProbe?: boolean;
  onSeedUsed?: () => void;
  /** Open straight into Ask (where the old Chat tab's links now land). */
  askMode?: boolean;
}) {
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useLevel();
  const [status, setStatus] = useState("");
  const [lesson, setLesson] = useState<LessonBuild | null>(null);
  // undefined = still being written, null = failed (retry), else the scene.
  const [scenes, setScenes] = useState<(LessonScene | null | undefined)[]>([]);
  const [writing, setWriting] = useState(false);
  const [idx, setIdx] = useState(0);
  const [building, setBuilding] = useState(false);
  const [lastAnswer, setLastAnswer] = useState("");
  const [justAsk, setJustAsk] = useState(askMode);
  useEffect(() => {
    if (askMode || seedAsk) setJustAsk(true);
  }, [askMode, seedAsk]);
  const [readAloud, setReadAloud] = useState(() => {
    try {
      return localStorage.getItem("ew.readAloud") === "1";
    } catch {
      return false;
    }
  });
  const toggleReadAloud = () => {
    const next = !readAloud;
    setReadAloud(next);
    if (!next) voice.cancel();
    try {
      localStorage.setItem("ew.readAloud", next ? "1" : "0");
    } catch { /* remembered for this visit only */ }
  };
  const [probing, setProbing] = useState(false);
  const [prior, setPrior] = useState<ProbeAssessment | null>(null);
  // One context session per visit: the tutor keeps the thread across questions,
  // and Reset starts a clean one.
  const [sessionId, setSessionId] = useState(() => `learn-${Date.now().toString(36)}`);
  const [qa, setQa] = useState<{ role: string; content: string; sources?: Source[] }[]>([]);
  const threadRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The newest answer takes focus so a screen reader reads it next.
    if (qa.length) focusNew(threadRef.current?.querySelector<HTMLElement>(".bubble.assistant:last-of-type") ?? null);
  }, [qa.length]);
  const [sessionCount, setSessionCount] = useState(0);

  const recordExchange = (question: string, answer: string, sources?: Source[]) => {
    setQa((prev) => [...prev, { role: "user", content: question }, { role: "assistant", content: answer, sources }]);
    setSessionCount((n) => n + 1);
  };

  async function resetSession() {
    await fetch(`/api/context/session/${encodeURIComponent(sessionId)}`, { method: "DELETE" }).catch(() => undefined);
    setSessionId(`learn-${Date.now().toString(36)}`);
    setQa([]);
    setSessionCount(0);
    setLastAnswer("");
  }

  const buildAbort = useRef<AbortController | null>(null);

  async function build(topicArg?: string) {
    const t = (topicArg ?? topic).trim();
    if (!t || building) return;
    setBuilding(true);
    setLesson(null);
    setProbing(false);
    setStatus("");
    const ctrl = new AbortController();
    buildAbort.current = ctrl;
    try {
      // The plan arrives first and opens the lesson; scenes fill in as each
      // is written, so the learner starts reading scene 1 straight away.
      let firstIn = false;
      await streamLesson(
        t, level, prior?.prior_knowledge ?? "",
        (outline) => {
          setLesson({ ...outline, scenes: [] });
          setScenes(outline.sections.map(() => undefined));
          setIdx(0);
          setStatus("");
          setBuilding(false);
          setWriting(true);
          announce(`Lesson planned: ${outline.title}. ${outline.sections.length} scenes, being written now.`);
        },
        (i, sc) => {
          setScenes((prev) => {
            const copy = prev.slice();
            copy[i] = sc;
            return copy;
          });
          if (i === 0 && !firstIn) {
            firstIn = true;
            announce("Scene 1 is ready.");
          }
        },
        ctrl.signal,
      );
      announce("Every scene is ready. Use Next to move through them.");
    } catch (e) {
      if (ctrl.signal.aborted) {
        setStatus("Cancelled.");
        announce("Lesson cancelled.");
      } else {
        setStatus(`Lesson failed: ${(e as Error).message}`);
        announce(`Lesson failed: ${(e as Error).message}`, true);
      }
    } finally {
      buildAbort.current = null;
      setBuilding(false);
      setWriting(false);
      // Anything still unwritten (cancelled, dropped) becomes retryable.
      setScenes((prev) => prev.map((s) => (s === undefined ? null : s)));
    }
  }

  // A prompt handed over from the Prompt Library builds itself on arrival. The
  // ref guards against React 18 StrictMode running the effect twice.
  const seedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!seedTopic || seedRef.current === seedTopic) return;
    seedRef.current = seedTopic;
    setTopic(seedTopic);
    if (seedProbe) setProbing(true);
    else void build(seedTopic);
    onSeedUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedTopic]);

  async function retryScene(i: number) {
    if (!lesson) return;
    setStatus(`Regenerating scene ${i + 1}…`);
    try {
      const s = await fetchScene(lesson.topic, lesson.level, lesson.sections[i]);
      setScenes((prev) => {
        const copy = prev.slice();
        copy[i] = s;
        return copy;
      });
      setStatus("");
    } catch (e) {
      setStatus(`Scene failed: ${(e as Error).message}`);
      announce(`Scene failed: ${(e as Error).message}`, true);
    }
  }

  const scene = lesson ? scenes[idx] : null;
  const section = lesson ? lesson.sections[idx] : null;
  // Sent with each follow-up so "this equation" means the lesson's topic.
  const context = lesson && section ? `In the lesson "${lesson.title}" (on: ${lesson.topic}), scene "${section.title}"` : "";

  return (
    <div className="lesson">
      <div className="lesson-bar">
        <MicButton onDictate={setTopic} disabled={building} />
        <input
          value={topic}
          onChange={(e) => {
            setTopic(e.target.value);
            if (prior) setPrior(null); // a new topic needs a new starting point
          }}
          placeholder="Topic, e.g. why negative times negative is positive"
          onKeyDown={(e) => e.key === "Enter" && void build()}
        />
        <button className="send" onClick={() => void build()} disabled={building || !topic.trim()}>
          {building ? "Building…" : "Build Lesson"}
        </button>
        <button
          className="btn-ghost"
          onClick={() => setJustAsk(true)}
          disabled={building}
          title="Ask the tutor without building a whole lesson"
        >
          Ask
        </button>
        <a className="btn-ghost" href="#discover" title="Work the idea out yourself from what you already know, step by step">
          Work it out
        </a>
        <button
          className={`btn-ghost${prior ? " active" : ""}`}
          onClick={() => setProbing(true)}
          disabled={building || !topic.trim()}
          title="Three quick questions find your starting point; the lesson then builds on what you already know"
        >
          {prior ? `Starting point set (${prior.score}/${prior.total})` : "Check what I know"}
        </button>
        {lesson && <button
          className="btn-ghost"
          onClick={() => lesson && exportLesson(lesson, scenes.map((x) => x ?? null), qa)}
          disabled={!lesson || !scenes.some(Boolean)}
          title="Download this lesson as a standalone HTML file"
        >
          Export
        </button>}
        <span className="status">{status}</span>
      </div>

      {building && (
        <Waiting
          what="Planning the lesson; scene 1 opens as soon as it is written"
          usually="10–30 seconds"
          onCancel={() => buildAbort.current?.abort()}
        />
      )}

      {sessionCount > 0 && <div className="ctxbar">
        <span>
          The tutor remembers your last {sessionCount} {sessionCount === 1 ? "question" : "questions"}
        </span>
        <button className="link" onClick={() => void resetSession()}>
          Start fresh
        </button>
      </div>}

      {probing && !building && (
        <ProbeCheck
          topic={topic.trim()}
          level={level}
          onClose={() => setProbing(false)}
          onBuild={() => void build()}
          onDone={(a) => {
            setPrior(a);
            setLevel(a.level);
          }}
        />
      )}

      {!lesson && !building && justAsk && (
        <div className="lesson-body">
          <div className="ask-head">
            <h3 className="lesson-title">Ask the tutor</h3>
            <label className="ask-aloud" title="Read each answer aloud as soon as it finishes">
              <input type="checkbox" checked={readAloud} onChange={toggleReadAloud} /> 🔊 Read answers aloud
            </label>
            <AutoTranslateToggle />
          </div>
          <p className="dsub">
            A direct conversation, no lesson scaffolding. Type or tap 🎤 to talk. Build a lesson above
            whenever you want the full walkthrough.
          </p>
          <div className="ask-thread" ref={threadRef} aria-label="Conversation with the tutor">
            {qa.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="bubble user">{m.content}</div>
              ) : (
                <div key={i} className="bubble assistant ask-answer">
                  <TMarkdown>{m.content}</TMarkdown>
                  <BasedOn sources={m.sources} />
                  <SpeakButton text={m.content} />
                  {!m.content.startsWith("⚠️") && (
                    <SaveCard question={qa[i - 1]?.content || ""} answer={m.content} topic={qa[i - 1]?.content.slice(0, 200) || ""} source="chat" sourceRef={sessionId} />
                  )}
                </div>
              )
            )}
          </div>
          <AskBox
            context=""
            level={level}
            sessionId={sessionId}
            placeholder={qa.length ? "Ask a follow-up…" : "Ask anything, e.g. why does a determinant measure area?"}
            onAnswer={setLastAnswer}
            onExchange={recordExchange}
            thread
            autoSpeak={readAloud}
            autoAsk={seedAsk}
            onAutoAsked={onSeedAskUsed}
          />
          <VizPanel topic={topic || lastAnswer.slice(0, 80)} answerText={lastAnswer} />
          {lastAnswer.trim() && (
            <Animation
              key={lastAnswer.slice(0, 120)}
              topic={qa[qa.length - 2]?.content || topic || lastAnswer.slice(0, 80)}
              level={level}
              context={lastAnswer}
              priorKnowledge={prior?.prior_knowledge ?? ""}
            />
          )}
          <Scratchpad question={topic || "Check this working"} />
        </div>
      )}

      {!lesson && !building && !justAsk && (
        <div className="starters">
          <div className="empty" style={{ margin: "8px auto 14px" }}>
            <strong>Be taught an idea.</strong> A guided lesson: a concrete example, one step at a time,
            then a quiz. Ask a follow-up on any scene, or press Ask for a quick answer. Start with one
            of these:
            <p className="mode-switch">
              Rather work it out yourself from what you already know?{" "}
              <a href="#discover">Work it out yourself →</a>
            </p>
          </div>
          <div className="starter-chips">
            {STARTERS.map((s) => (
              <button
                key={s}
                className="chip"
                onClick={() => {
                  setTopic(s);
                  void build(s);
                }}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {lesson && (
        <div className="lesson-body">
          <h3 className="lesson-title">{lesson.title}</h3>
          <div className="chips">
            {lesson.sections.map((s, i) => (
              <button key={i} className={`chip ${i === idx ? "active" : ""}`} onClick={() => setIdx(i)}>
                {TYPE_ICON[s.type] || ""} {i + 1}. {s.title}
                {scenes[i] === undefined ? " ✍️" : !scenes[i] && i !== idx ? " ○" : ""}
              </button>
            ))}
          </div>

          <div className="scene">
            <div className="scene-meta">
              Scene {idx + 1} of {lesson.sections.length} • {section?.type}
            </div>
            <h4>
              {section?.title}
              {scene && scene.type !== "quiz" && <SpeakButton text={scene.narration || ""} />}
            </h4>
            {writing && lesson && (
              <p className="set-hint lesson-writing" role="status">
                ✍️ Writing scenes: {scenes.filter((x) => x !== undefined).length} of {lesson.sections.length} ready.{" "}
                <button className="link" onClick={() => buildAbort.current?.abort()}>Stop</button>
              </p>
            )}
            {scene === undefined ? (
              <div className="scene-writing" aria-busy="true">✍️ Writing this scene… it appears here the moment it&rsquo;s done.</div>
            ) : !scene ? (
              <div className="scene-failed">
                This scene didn&rsquo;t generate.{" "}
                <button className="link" onClick={() => void retryScene(idx)}>
                  Retry
                </button>
              </div>
            ) : scene.type === "quiz" ? (
              <Quiz key={idx} scene={scene} topic={lesson.topic} />
            ) : (
              <>
                <TMarkdown>{scene.narration || ""}</TMarkdown>
                <BasedOn sources={scene.sources} />
                <SaveCard
                  question={section?.title || ""}
                  answer={scene.narration || ""}
                  topic={lesson.topic}
                  source="lesson"
                  sourceRef={`${lesson.title} / ${section?.title || ""}`}
                />
                <Classmate q={scene.classmate_question} a={scene.classmate_answer} />
                <Animation
                  key={idx}
                  topic={`${lesson.topic} — ${section?.title || ""}`}
                  level={level}
                  context={scene.narration || ""}
                  priorKnowledge={prior?.prior_knowledge ?? ""}
                />
              </>
            )}
          </div>

          <VizPanel
            topic={section?.title ? `${lesson.topic} — ${section.title}` : lesson.topic}
            answerText={lastAnswer || scene?.narration || ""}
          />

          <Scratchpad question={section?.title ? `${lesson.topic} — ${section.title}` : lesson.topic} />

          <div className="nav">
            <button className="btn" onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0}>
              ← Prev
            </button>
            <button
              className="btn"
              onClick={() => setIdx((i) => Math.min(lesson.sections.length - 1, i + 1))}
              disabled={idx >= lesson.sections.length - 1}
            >
              Next →
            </button>
          </div>

          {onPractice && idx >= lesson.sections.length - 1 && (
            <section className="lesson-next" aria-labelledby="lesson-next-h">
              <h4 id="lesson-next-h">Now try it yourself</h4>
              <p className="set-hint">
                Understanding sticks when you use it. Work a couple of problems on this idea in the Want / Have /
                Plan / Execute grid.
              </p>
              <button className="send" onClick={() => onPractice(lesson.topic)}>Practise problems on this →</button>
            </section>
          )}

          <AskBox
            context={context}
            level={level}
            sessionId={sessionId}
            onAnswer={setLastAnswer}
            onExchange={recordExchange}
          />
        </div>
      )}
    </div>
  );
}
