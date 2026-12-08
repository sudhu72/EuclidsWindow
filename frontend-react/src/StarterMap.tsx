import { useEffect, useState } from "react";
import Markdown from "./Markdown";
import { BRANCH_COLORS, type Bridge } from "./branches";

// A first map for a learner with nothing on it yet: the branches, a couple of
// ideas to start each with, chosen for the level. Picking one opens a lesson.
const STARTERS: Record<string, [string, string[]][]> = {
  kids: [
    ["Arithmetic", ["Why does multiplying make things bigger?", "What are fractions, really?"]],
    ["Geometry", ["Why do triangles make strong shapes?", "What is symmetry?"]],
    ["Number Theory", ["What makes prime numbers special?", "Why is zero important?"]],
    ["Probability & Statistics", ["What does a chance of 1 in 6 mean?", "What is an average?"]],
  ],
  default: [
    ["Algebra", ["Why is a negative times a negative positive?", "Quadratic equations", "What does multiplying by i do to a number?"]],
    ["Geometry", ["What is the Pythagorean theorem, really?", "Why do a triangle's angles add to 180°?", "How did Euclid build geometry from five postulates?"]],
    ["Trigonometry", ["Where do sine and cosine come from?"]],
    ["Calculus", ["What does a derivative actually measure?", "What does an integral add up?"]],
    ["Probability & Statistics", ["The Monty Hall problem", "What does a standard deviation measure?", "What does a p-value really mean?"]],
    ["Number Theory", ["Why are there infinitely many primes?", "How does the Euclidean algorithm find a GCD?", "How does modular arithmetic power cryptography?"]],
    ["Linear Algebra", ["Why does a determinant measure area?", "What does a matrix do to the plane?", "What does the dot product measure?"]],
    ["Discrete Math", ["What is first-order logic?", "Why can't first-order logic pin down the natural numbers?", "How does proof by induction work?", "What is the pigeonhole principle?"]],
  ],
};

export function StarterMap({ level, onPick }: { level: string; onPick: (topic: string) => void }) {
  const rows = STARTERS[level] ?? STARTERS.default;
  return (
    <div className="starter-map">
      <p className="set-hint">
        Nothing on your map yet. Mathematics has a few big branches; pick any idea to start, and lessons, quizzes and
        practice will fill this in.
      </p>
      {rows.map(([branch, ideas]) => (
        <div key={branch} className="starter-row">
          <span className="starter-branch">
            <span className="starter-dot" style={{ background: BRANCH_COLORS[branch] }} aria-hidden="true" />
            {branch}
          </span>
          <span className="starter-ideas">
            {ideas.map((t) => (
              <button key={t} className="chip" onClick={() => onPick(t)}>{t}</button>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

/** One bridge a day (the same all day, a different one tomorrow). */
export function DailyBridge({ onLearn }: { onLearn: (question: string) => void }) {
  const [b, setB] = useState<Bridge | null>(null);
  useEffect(() => {
    fetch("/api/graph/bridges")
      .then((r) => (r.ok ? r.json() : []))
      .then((all: Bridge[]) => {
        if (!all.length) return;
        const day = Math.floor(Date.now() / 86_400_000);
        setB(all[day % all.length]);
      })
      .catch(() => {});
  }, []);
  if (!b) return null;
  return (
    <section className="daily-bridge" aria-labelledby="bridge-h">
      <h4 id="bridge-h">🌉 Today&rsquo;s bridge: {b.title}</h4>
      <p className="set-hint">
        {b.branches.map((br, i) => (
          <span key={br}>
            {i > 0 && " ↔ "}
            <span className="starter-dot" style={{ background: BRANCH_COLORS[br] ?? "#bab0ac" }} aria-hidden="true" /> {br}
          </span>
        ))}
      </p>
      <p>{b.idea}</p>
      <Markdown>{`$$${b.example}$$`}</Markdown>
      <button className="btn" onClick={() => onLearn(b.ask)}>Learn this bridge →</button>
    </section>
  );
}
