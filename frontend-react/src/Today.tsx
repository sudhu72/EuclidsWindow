import { useEffect, useState } from "react";
import { DailyBridge, StarterMap } from "./StarterMap";
import { ClassWork } from "./Classes";
import { DailyConstruction } from "./RoomDaily";
import { DailyUse } from "./UsesDaily";
import { fetchToday, type Step, type Today as TodayData } from "./learningApi";
import { LEVELS, useLevel } from "./level";
import { levelHint, levelLabel } from "./levelLabels";
import { announce } from "./announce";

const STEP_ICON: Record<Step["kind"], string> = {
  review: "🗂", relearn: "📖", practice: "✏️", check: "✅", refresh: "🔄", start: "🌱", probe: "🔎",
};
const WELCOME_TOPICS = [
  "Why is a negative times a negative positive?",
  "What does a derivative actually measure?",
  "Why is the area of a circle πr²?",
  "What makes prime numbers special?",
];

/** First visit: level, then something you're curious about, then a short
 *  check of what you already know (or straight to the lesson). */
function Welcome({ onStep }: { onStep: (step: Step) => void }) {
  const [topic, setTopic] = useState("");
  const t = topic.trim();
  const go = (kind: "probe" | "start") =>
    t && onStep({ kind, title: t, detail: "", tab: "learn", topic: t });
  return (
    <section className="welcome" aria-labelledby="welcome-h">
      <h3 id="welcome-h">Welcome. What would you like to understand?</h3>
      <p className="set-hint">
        Set your level above, then pick an idea. Everything you do here (lessons, practice, saved cards) builds a
        map of what you know, and this page turns it into your next step each day.
      </p>
      <p className="set-hint">
        🧭 Want a route through it? <a href="#paths">Follow a learning path</a>: early years, undergraduate or graduate.
        {" "}<a href="#about">Why is it called Euclid&rsquo;s Window?</a>
      </p>
      <p className="set-hint">
        📐 Like to make things? <a href="#compass">Build exact figures in the Compass Room</a> with a straightedge and
        compass, starting from Euclid&rsquo;s postulates.
      </p>
      <p className="set-hint">
        ♿ Use your voice, switches or eye gaze instead of a mouse or pen?{" "}
        <a href="#settings">Choose how you use the app</a>, and every page follows.
      </p>
      <div className="ask-row">
        <input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && go("probe")}
          placeholder="Any idea, e.g. why does a determinant measure area?"
          aria-label="What would you like to understand?"
        />
      </div>
      <div className="chips">
        {WELCOME_TOPICS.map((w) => (
          <button key={w} className={`chip ${topic === w ? "active" : ""}`} onClick={() => setTopic(w)}>{w}</button>
        ))}
      </div>
      <div className="nav">
        <button className="send" onClick={() => go("probe")} disabled={!t}
                title="Three quick questions, so the lesson starts from what you already know">
          Check what I know first
        </button>
        <button className="btn" onClick={() => go("start")} disabled={!t}>Just teach me</button>
      </div>
    </section>
  );
}
const STATUS_LABEL: Record<string, string> = {
  weak: "Needs work", shaky: "Getting there", solid: "Solid", stale: "Due a refresh", studied: "Not checked yet",
};

/** Home: one recommended next step at a time, from everything the learner has done. */
export default function Today({ onStep, onPractice }: { onStep: (step: Step) => void; onPractice?: (topic: string) => void }) {
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState("");
  const [level, setLevel] = useLevel();

  useEffect(() => {
    fetchToday()
      .then((d) => {
        setData(d);
        if (d.steps[0]) announce(`Next step: ${d.steps[0].title}. ${d.steps[0].detail}`);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  const [first, ...rest] = data?.steps ?? [];
  const checked = (data?.concepts ?? []).filter((c) => c.mastery !== null);
  const unchecked = (data?.concepts ?? []).filter((c) => c.status === "studied");
  const noted = (data?.concepts ?? []).filter((c) => c.status === "noted");

  return (
    <div className="lesson today">
      <div className="lesson-body">
        <h2 className="today-h">Today</h2>
        <div className="today-level">
          <span>I&rsquo;m learning as</span>
          <div className="chips">
            {LEVELS.map((l) => (
              <button key={l} className={`chip ${level === l ? "active" : ""}`} title={levelHint(l)} onClick={() => setLevel(l)}>
                {levelLabel(l)}
              </button>
            ))}
          </div>
          <span className="set-hint">{levelHint(level)}. Every tab uses this.</span>
        </div>

        {error && <p className="status">Couldn&rsquo;t load your plan: {error}</p>}
        {!data && !error && <p className="status">Putting together your next steps…</p>}

        <ClassWork compact onLesson={(t) => onStep({ kind: "start", title: t, detail: "", tab: "learn", topic: t })} onPractice={(t) => onPractice?.(t)} />

        {data?.new_learner && <Welcome onStep={onStep} />}

        {first && !data?.new_learner && (
          <button className="today-next" onClick={() => onStep(first)}>
            <span className="today-next-k">Next step</span>
            <span className="today-next-t">{STEP_ICON[first.kind]} {first.title}</span>
            <span className="today-next-d">{first.detail}</span>
            <span className="today-go">Go →</span>
          </button>
        )}
        {rest.length > 0 && (
          <ul className="today-steps">
            {rest.map((s, i) => (
              <li key={i}>
                <button onClick={() => onStep(s)}>
                  <strong>{STEP_ICON[s.kind]} {s.title}</strong>
                  <span>{s.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {data && (
          <div className="today-stats">
            <span><strong>{data.practice_today}/{data.practice_goal}</strong> practice today</span>
            <span><strong>{data.streak_days}</strong> day streak{data.streak_days ? " 🔥" : ""}</span>
            <span><strong>{data.due_cards}</strong> cards due</span>
          </div>
        )}

        {data && (
          <section className="today-map">
            <h4>What you know</h4>
            {checked.length === 0 && unchecked.length === 0 && noted.length === 0 ? (
              <StarterMap level={level} onPick={(t) => onStep({ kind: "start", title: t, detail: "", tab: "learn", topic: t })} />
            ) : (
              <>
                {checked.map((c) => (
                  <div key={c.key} className={`mrow ${c.status}`}>
                    <button className="link" onClick={() => onStep({ kind: "relearn", title: c.name, detail: "", tab: "learn", topic: c.name })}>
                      {c.name}
                    </button>
                    <div className="mbar" title={`${Math.round((c.mastery ?? 0) * 100)}% from ${c.checks} check${c.checks === 1 ? "" : "s"}`}>
                      <span style={{ width: `${Math.round((c.mastery ?? 0) * 100)}%` }} />
                    </div>
                    <span className="mstatus">{STATUS_LABEL[c.status]}</span>
                  </div>
                ))}
                {unchecked.length > 0 && (
                  <p className="set-hint">
                    Studied but not checked yet: {unchecked.map((c) => c.name).join(", ")}.
                  </p>
                )}
                {noted.length > 0 && (
                  <p className="set-hint">
                    In your notebook, not checked yet: {noted.map((c) => c.name).join(", ")}. Reviewing their cards
                    puts them on the map.
                  </p>
                )}
              </>
            )}
          </section>
        )}
        {data && <DailyBridge onLearn={(q) => onStep({ kind: "start", title: q, detail: "", tab: "learn", topic: q })} />}
        {data && <DailyConstruction />}
        {data && <DailyUse />}
      </div>
    </div>
  );
}
