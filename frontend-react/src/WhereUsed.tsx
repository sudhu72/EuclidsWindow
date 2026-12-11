import { useEffect, useMemo, useState } from "react";
import UsesPanel from "./UsesPanel";
import { clearUsesPick, openLab, parseUsesPick, peekUsesPick } from "./euclidLink";
import { FIELD_ICONS, usesByField, type FieldGroup } from "./usesApi";

/**
 * Where maths is used: every concept's real applications, browsed from a
 * field the learner cares about (medicine, money, maps, sport ...) or
 * opened on one concept from elsewhere in the app.
 */
export default function WhereUsed({ onAsk }: { onAsk: (q: string) => void }) {
  const [groups, setGroups] = useState<FieldGroup[] | null>(null);
  const [field, setField] = useState<string>("");
  const [query, setQuery] = useState("");
  // Opened on one concept (from the Concept Graph, a lesson, a lab ...).
  const [focus, setFocus] = useState<{ id: string; name: string; index: number } | null>(() => {
    const p = parseUsesPick(peekUsesPick());
    return p ? { ...p, name: "" } : null;
  });
  const [missing, setMissing] = useState(false);
  useEffect(() => { clearUsesPick(); }, []);
  useEffect(() => {
    const go = (e: Event) => {
      const p = parseUsesPick((e as CustomEvent<string>).detail);
      clearUsesPick();
      setMissing(false);
      setFocus(p ? { ...p, name: "" } : null);
    };
    window.addEventListener("ew:uses", go);
    return () => window.removeEventListener("ew:uses", go);
  }, []);
  useEffect(() => { void usesByField().then(setGroups); }, []);

  const total = useMemo(() => (groups ?? []).reduce((n, g) => n + g.uses.length, 0), [groups]);
  const concepts = useMemo(() => new Set((groups ?? []).flatMap((g) => g.uses.map((u) => u.concept_id))).size, [groups]);
  const q = query.trim().toLowerCase();
  const shown = (groups ?? [])
    .filter((g) => !field || g.field === field)
    .map((g) => ({ ...g, uses: g.uses.filter((u) => !q || `${u.title} ${u.concept} ${u.what}`.toLowerCase().includes(q)) }))
    .filter((g) => g.uses.length);

  const pick = (id: string, name: string, index = -1) => {
    setMissing(false);
    setFocus({ id, name, index });
    window.scrollTo({ top: 0 });
  };

  if (focus) {
    return (
      <div className="lesson where-used">
        <div className="lesson-body">
          <button className="btn" onClick={() => setFocus(null)}>← All fields</button>
          <h3 className="lesson-title">Where {focus.name || "it"} is used</h3>
          <UsesPanel key={focus.id} concept={focus.id} openIndex={focus.index} heading={false} onConcept={(id, name) => pick(id, name)}
            onLoaded={(d) => { if (d && !focus.name) setFocus((f) => (f ? { ...f, name: d.name } : f)); else if (!d) setMissing(true); }} />
          {missing && <p className="empty">No uses have been written for this idea yet.</p>}
          <p>
            <button className="link" onClick={() => onAsk(`Explain ${focus.name || focus.id.replace(/_/g, " ")}`)}>Learn the idea itself →</button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="lesson where-used">
      <div className="lesson-body">
        <h3 className="lesson-title">Where maths is used</h3>
        <p className="dsub">
          {groups ? `${total} real uses of ${concepts} ideas, ` : ""}each with what the mathematics does there and a short problem to try.
          Start from something you care about.
        </p>
        <div className="chips" role="group" aria-label="Field">
          <button className={`chip ${!field ? "active" : ""}`} aria-pressed={!field} onClick={() => setField("")}>All fields</button>
          {(groups ?? []).map((g) => (
            <button key={g.field} className={`chip ${field === g.field ? "active" : ""}`} aria-pressed={field === g.field} onClick={() => setField(g.field)}>
              <span aria-hidden="true">{FIELD_ICONS[g.field]} </span>{g.field} <span className="muted">{g.uses.length}</span>
            </button>
          ))}
        </div>
        <label className="uses-search">
          <span className="sr-only">Search uses</span>
          <input type="search" placeholder="Search: GPS, music, vaccines, cricket, eigenvalues…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {(field === "Society & reasoning" || q.includes("fallac") || q.includes("argument")) && (
          <div className="uses-callout">
            Reasoning well is maths too. The <button className="link" onClick={() => openLab("logiclab", "fallacies")}>fallacy field guide</button> in
            the Logic Lab shows the everyday arguments that don&rsquo;t follow, why, and how to reply fairly.
          </div>
        )}
        {groups === null ? (
          <p className="status" role="status">Loading…</p>
        ) : !shown.length ? (
          <p className="empty">No uses match that yet.</p>
        ) : (
          shown.map((g) => (
            <section key={g.field} className="uses-group" aria-labelledby={`uf-${g.field}`}>
              <h4 id={`uf-${g.field}`}><span aria-hidden="true">{FIELD_ICONS[g.field]} </span>{g.field}</h4>
              <ul className="uses-index">
                {(field || q ? g.uses : g.uses.slice(0, 8)).map((u) => (
                  <li key={`${u.concept_id}-${u.index}`}>
                    <button className="uses-item" onClick={() => pick(u.concept_id, u.concept, u.index)}>
                      <span className="uses-item-title">{u.title}</span>
                      <span className="uses-item-concept">{u.concept}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {!field && !q && g.uses.length > 8 && (
                <button className="link" onClick={() => setField(g.field)}>All {g.uses.length} in {g.field} →</button>
              )}
            </section>
          ))
        )}
      </div>
    </div>
  );
}
