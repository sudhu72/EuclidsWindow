import { useMemo, useState } from "react";
import { FALLACIES, FAMILIES, SPOT, fallacyById, type Family } from "./fallacyData";

const DONE_KEY = "ew.fallacies.spotted";

function spotted(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || "[]") as string[]); } catch { return new Set(); }
}

/** A correct first answer is evidence on the learner's map, like a Compass Room solve. */
function recordSpot(itemId: string, firstTry: boolean): void {
  const done = spotted();
  done.add(itemId);
  try { localStorage.setItem(DONE_KEY, JSON.stringify([...done])); } catch { /* the server copy still has it */ }
  void fetch("/api/learning/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ concept: "", concept_id: "logical_fallacies", kind: "practice", score: firstTry ? 1 : 0.5, source_ref: `fallacy:${itemId}` }),
  }).catch(() => { /* kept locally */ });
}

function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function Guide({ onAsk }: { onAsk: (q: string) => void }) {
  const [family, setFamily] = useState<Family | "all">("all");
  const shown = FALLACIES.filter((f) => family === "all" || f.family === family);
  return (
    <>
      <div className="chips" role="group" aria-label="Kind of fallacy">
        <button className={`chip ${family === "all" ? "active" : ""}`} aria-pressed={family === "all"} onClick={() => setFamily("all")}>
          All {FALLACIES.length}
        </button>
        {(Object.keys(FAMILIES) as Family[]).map((f) => (
          <button key={f} className={`chip ${family === f ? "active" : ""}`} aria-pressed={family === f} onClick={() => setFamily(f)}>
            {FAMILIES[f].label}
          </button>
        ))}
      </div>
      {family !== "all" && <p className="dsub">{FAMILIES[family].blurb}</p>}
      <div className="fg-list">
        {shown.map((f) => (
          <details key={f.id} className="fg-card" id={`fallacy-${f.id}`}>
            <summary>
              <span className="fg-name">{f.name}</span>
              {f.also && <span className="fg-also"> ({f.also})</span>}
              <span className="fg-family">{FAMILIES[f.family].label}</span>
            </summary>
            <dl>
              <dt>Its shape</dt><dd className="fg-shape">{f.shape}</dd>
              <dt>Why it fails</dt><dd>{f.why}</dd>
              <dt>Heard as</dt><dd className="fg-example">{f.example}</dd>
              <dt>A fair reply</dt><dd>{f.respond}</dd>
            </dl>
            {f.concept && (
              <button className="link" onClick={() => onAsk(`How does the mathematics of ${f.concept!.replace(/_/g, " ")} show why “${f.name}” is a fallacy?`)}>
                The mathematics behind it →
              </button>
            )}
          </details>
        ))}
      </div>
    </>
  );
}

function Spot() {
  const order = useMemo(() => shuffle(SPOT), []);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [score, setScore] = useState({ right: 0, seen: 0 });
  const [done, setDone] = useState(spotted);
  const item = order[i % order.length];
  const options = useMemo(() => shuffle(item.options), [item]);
  const solved = picked.includes(item.answer);

  const choose = (id: string) => {
    if (solved || picked.includes(id)) return;
    const next = [...picked, id];
    setPicked(next);
    if (id === item.answer) {
      const first = next.length === 1;
      setScore((s) => ({ right: s.right + (first ? 1 : 0), seen: s.seen + 1 }));
      recordSpot(item.id, first);
      setDone(spotted());
    }
  };
  const nextItem = () => { setI(i + 1); setPicked([]); };
  const answer = fallacyById(item.answer)!;

  return (
    <div className="fg-spot">
      <p className="fg-progress" aria-live="polite">
        Passage {(i % order.length) + 1} of {order.length} · {score.right} right first time out of {score.seen} · {done.size} of {SPOT.length} spotted overall
      </p>
      <blockquote className="fg-passage">{item.passage}</blockquote>
      <p id="fg-q"><strong>Which fallacy is this?</strong></p>
      <div className="fg-options" role="group" aria-labelledby="fg-q">
        {options.map((id) => {
          const f = fallacyById(id)!;
          const state = picked.includes(id) ? (id === item.answer ? "right" : "wrong") : "";
          return (
            <button key={id} className={`fg-option ${state}`} onClick={() => choose(id)} disabled={solved && id !== item.answer}
              aria-label={`${f.name}${state === "right" ? ", correct" : state === "wrong" ? ", not this one" : ""}`}>
              {f.name}
            </button>
          );
        })}
      </div>
      <div aria-live="polite">
        {picked.length > 0 && !solved && <p className="fg-feedback wrong">Not that one. {fallacyById(picked[picked.length - 1])!.why.split(". ")[0]}. Try again.</p>}
        {solved && (
          <div className="fg-feedback right">
            <p><strong>{answer.name}.</strong> {item.explain}</p>
            <p className="fg-shape">Its shape: {answer.shape}</p>
            <p>A fair reply: {answer.respond}</p>
          </div>
        )}
      </div>
      {solved && <button className="send" onClick={nextItem}>Next passage →</button>}
    </div>
  );
}

/**
 * The fallacy field guide: everyday arguments that don't follow, how to
 * recognise each, the logic or mathematics that shows why, and how to reply
 * fairly; then practice spotting them in passages.
 */
export default function FallacyGuide({ onAsk }: { onAsk: (q: string) => void }) {
  const [view, setView] = useState<"guide" | "spot">("guide");
  return (
    <div className="lg-game fallacy-guide">
      <h3 className="lesson-title">Fallacy field guide</h3>
      <p className="dsub">
        Arguments in the news, in advertising, in debates and in forwarded messages that sound convincing but don&rsquo;t follow.
        Each one is a gap between the reasons and the conclusion; the logic in this lab shows exactly where the gap is.
      </p>
      <div className="chips" role="group" aria-label="View">
        <button className={`chip ${view === "guide" ? "active" : ""}`} aria-pressed={view === "guide"} onClick={() => setView("guide")}>The guide</button>
        <button className={`chip ${view === "spot" ? "active" : ""}`} aria-pressed={view === "spot"} onClick={() => setView("spot")}>Spot the fallacy</button>
      </div>
      {view === "guide" ? <Guide onAsk={onAsk} /> : <Spot />}
      <p className="lg-note">
        Naming a fallacy doesn&rsquo;t prove the conclusion false: a bad argument can reach a true conclusion. It shows that
        these reasons don&rsquo;t establish it, and the fair reply asks for better ones.
      </p>
    </div>
  );
}
