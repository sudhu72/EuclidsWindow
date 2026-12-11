import { useEffect, useState } from "react";
import TMarkdown from "./TMarkdown";
import { useLevel } from "./level";
import { FIELD_ICONS, usesFor, type ConceptUses, type Use } from "./usesApi";

function UseCard({ use, open: startOpen, onConcept }: { use: Use; open: boolean; onConcept?: (id: string, name: string) => void }) {
  const [level] = useLevel();
  const [answer, setAnswer] = useState(false);
  return (
    <details className="use-card" open={startOpen}>
      <summary>
        <span className="use-field" aria-hidden="true">{FIELD_ICONS[use.field] ?? "•"}</span>
        <span className="use-title">{use.title}</span>
        <span className="use-field-name">{use.field}</span>
      </summary>
      <div className="use-body">
        <TMarkdown>{level === "kids" ? use.kids : use.what}</TMarkdown>
        {(level === "college" || level === "adult") && (
          <div className="use-deeper"><TMarkdown>{use.deeper}</TMarkdown></div>
        )}
        <div className="use-try">
          <p className="use-try-label">Try it</p>
          <TMarkdown>{use.try.question}</TMarkdown>
          {answer ? (
            <div className="use-answer"><TMarkdown>{use.try.answer}</TMarkdown></div>
          ) : (
            <button className="btn-ghost" onClick={() => setAnswer(true)}>Show the answer</button>
          )}
        </div>
        {use.related.length > 0 && onConcept && (
          <p className="use-related">
            Also uses:{" "}
            {use.related.map((r, i) => (
              <span key={r.id}>
                {i > 0 && ", "}
                <button className="link" onClick={() => onConcept(r.id, r.name)}>{r.name}</button>
              </span>
            ))}
          </p>
        )}
      </div>
    </details>
  );
}

/**
 * "Where it's used" for one concept: its real applications, each with what
 * the mathematics does there (at the learner's level), a short problem in
 * that setting, and the other concepts it relies on. Renders nothing when no
 * uses have been written for the concept.
 */
export default function UsesPanel({ concept, onConcept, onLoaded, openIndex = -1, heading = true }: {
  concept: string;
  onLoaded?: (d: ConceptUses | null) => void;
  onConcept?: (id: string, name: string) => void;
  openIndex?: number;
  heading?: boolean;
}) {
  const [data, setData] = useState<ConceptUses | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setData(undefined);
    void usesFor(concept).then((d) => { if (live) { setData(d); onLoaded?.(d); } });
    return () => { live = false; };
  }, [concept]);
  if (!data) return null;
  return (
    <section className="uses-panel" aria-label={`Where ${data.name} is used`}>
      {heading && <h5 className="uses-heading">Where it&rsquo;s used</h5>}
      {data.uses.map((u, i) => <UseCard key={`${concept}-${i}`} use={u} open={i === openIndex} onConcept={onConcept} />)}
    </section>
  );
}
