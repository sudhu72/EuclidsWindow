import { useEffect, useState } from "react";
import { fetchToday, type Step, type Today as TodayData } from "./learningApi";
import { LEVELS, useLevel } from "./level";
import { levelHint, levelLabel } from "./levelLabels";

const STEP_ICON: Record<Step["kind"], string> = {
  review: "🗂", relearn: "📖", practice: "✏️", check: "✅", refresh: "🔄", start: "🌱",
};
const STATUS_LABEL: Record<string, string> = {
  weak: "Needs work", shaky: "Getting there", solid: "Solid", stale: "Due a refresh", studied: "Not checked yet",
};

/** Home: one recommended next step at a time, from everything the learner has done. */
export default function Today({ onStep }: { onStep: (step: Step) => void }) {
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState("");
  const [level, setLevel] = useLevel();

  useEffect(() => {
    fetchToday().then(setData).catch((e) => setError((e as Error).message));
  }, []);

  const [first, ...rest] = data?.steps ?? [];
  const checked = (data?.concepts ?? []).filter((c) => c.mastery !== null);
  const unchecked = (data?.concepts ?? []).filter((c) => c.mastery === null);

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

        {first && (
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
            {checked.length === 0 && unchecked.length === 0 ? (
              <p className="set-hint">
                Nothing yet. Lessons, their quizzes, &ldquo;Check what I know&rdquo;, practice problems and card
                reviews all add to this map.
              </p>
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
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
