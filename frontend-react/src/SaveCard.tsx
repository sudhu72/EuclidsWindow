// "Save as card" for any tutor answer, lesson scene or coach reply. The model
// condenses the text to one claim sentence plus evidence; the learner edits
// before saving. A second mode saves an open question instead.
import { useState } from "react";
import { createCard, distillCard, type CardSource } from "./cardsApi";

export function SaveCard({
  question = "",
  answer,
  topic = "",
  source,
  sourceRef = "",
}: {
  question?: string;
  answer: string;
  topic?: string;
  source: CardSource;
  sourceRef?: string;
}) {
  const [mode, setMode] = useState<"idle" | "loading" | "edit" | "question" | "saved" | "error">("idle");
  const [claim, setClaim] = useState("");
  const [evidence, setEvidence] = useState("");
  const [concept, setConcept] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [error, setError] = useState("");

  async function start() {
    setMode("loading");
    try {
      const d = await distillCard(question, answer, topic);
      setClaim(d.claim);
      setEvidence(d.evidence);
      setConcept({ id: d.concept_id ?? null, name: d.concept_name ?? d.concept ?? null });
      setMode("edit");
    } catch (e) {
      setError((e as Error).message);
      setMode("error");
    }
  }

  async function save(kind: "claim" | "question") {
    const text = claim.trim();
    if (!text) return;
    try {
      await createCard({
        kind,
        claim: text,
        evidence: kind === "claim" ? evidence.trim() : "",
        topic,
        concept_id: concept.id,
        source,
        source_ref: sourceRef,
      });
      setMode("saved");
    } catch (e) {
      setError((e as Error).message);
      setMode("error");
    }
  }

  if (!answer || !answer.trim()) return null;
  if (mode === "saved") return <span className="savecard-done">✓ Saved to Notebook</span>;

  if (mode === "edit" || mode === "question") {
    const asQuestion = mode === "question";
    return (
      <div className="savecard">
        <div className="savecard-head">
          <strong>{asQuestion ? "A question I still have" : "One claim, in a full sentence"}</strong>
          {concept.name && !asQuestion && <span className="savecard-concept">◌ {concept.name}</span>}
        </div>
        <textarea
          className="savecard-claim"
          value={claim}
          onChange={(e) => setClaim(e.target.value)}
          rows={2}
          placeholder={asQuestion ? "What is still unclear?" : "The idea, stated so you could say it from memory"}
        />
        {!asQuestion && (
          <textarea
            className="savecard-evidence"
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            rows={3}
            placeholder="Why it is true: a reason, an example, a step"
          />
        )}
        <div className="savecard-actions">
          <button className="send" onClick={() => void save(asQuestion ? "question" : "claim")} disabled={!claim.trim()}>
            Save card
          </button>
          <button
            className="link"
            onClick={() => {
              if (asQuestion) {
                setMode("edit");
              } else {
                setClaim("");
                setMode("question");
              }
            }}
          >
            {asQuestion ? "Save a claim instead" : "Save a question instead"}
          </button>
          <button className="link" onClick={() => setMode("idle")}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <span className="savecard-row">
      <button className="link savecard-btn" onClick={() => void start()} disabled={mode === "loading"}
              title="Condense this into one claim card in your Notebook">
        {mode === "loading" ? "Condensing…" : "＋ Save as card"}
      </button>
      <button
        className="link savecard-btn"
        onClick={() => {
          setClaim("");
          setMode("question");
        }}
        title="Keep an open question in your Notebook"
      >
        ? Still unclear
      </button>
      {mode === "error" && <span className="status">{error}</span>}
    </span>
  );
}
