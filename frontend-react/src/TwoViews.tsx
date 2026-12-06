import { useEffect, useState } from "react";
import Markdown from "./Markdown";
import type { Bridge } from "./ConceptGraph";
import type { View } from "./crossViews";

let cache: Promise<Record<string, Bridge>> | null = null;
/** The curated bridges, fetched once and shared. */
function useBridges(): Record<string, Bridge> {
  const [map, setMap] = useState<Record<string, Bridge>>({});
  useEffect(() => {
    cache ??= fetch("/api/graph/bridges")
      .then((r) => (r.ok ? r.json() : []))
      .then((bs: Bridge[]) => Object.fromEntries(bs.map((b) => [b.id, b])))
      .catch(() => ({}));
    void cache.then(setMap);
  }, []);
  return map;
}

/**
 * "Two views": the other branch's view of what the learner just made (the
 * geometry of an equation, the algebra of a figure), each tied to the bridge
 * it rests on, with a button to carry the work into the other panel.
 */
export default function TwoViews({
  title,
  views,
  onAsk,
  onToGeometry,
  onToGraph,
}: {
  title: string;
  views: View[];
  onAsk?: (q: string) => void;
  onToGeometry?: (steps: string[]) => void;
  onToGraph?: (equations: string[]) => void;
}) {
  const bridges = useBridges();
  if (!views.length) return null;
  return (
    <section className="two-views" aria-label={title}>
      <h5>🔀 {title}</h5>
      {views.map((v, i) => {
        const b = v.bridge ? bridges[v.bridge] : undefined;
        return (
          <div key={i} className="two-view">
            <strong>{v.title}</strong>
            <p>{v.text}</p>
            {v.latex && <Markdown>{`$$\\begin{gathered}${v.latex}\\end{gathered}$$`}</Markdown>}
            <div className="two-view-actions">
              {b && (
                <span className="two-view-bridge">
                  🌉 {b.title} <span className="set-hint">({b.branches.join(" ↔ ")})</span>
                  {onAsk && <button className="link" onClick={() => onAsk(b.ask)}>Learn this bridge →</button>}
                </span>
              )}
              {v.toGeometry && onToGeometry && <button className="btn" onClick={() => onToGeometry(v.toGeometry!)}>Build it in Geometry</button>}
              {v.toGraph && onToGraph && <button className="btn" onClick={() => onToGraph(v.toGraph!)}>Graph {v.toGraph.length > 1 ? "these" : "it"}</button>}
            </div>
          </div>
        );
      })}
    </section>
  );
}
