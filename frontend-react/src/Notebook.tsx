// The learner's Notebook: a board of atomic claim cards grouped by concept,
// with open questions in their own column. Modelled on a Heptabase
// whiteboard of reading cards: each card is one claim in a full sentence,
// evidence beneath, placed beside its neighbours.
import { useEffect, useState } from "react";
import { createCard, deleteCard, fetchBoard, patchCard, type Board, type Card } from "./cardsApi";
import Markdown from "./Markdown";

function CardView({ card, onChange, onDelete }: { card: Card; onChange: (c: Card) => void; onDelete: () => void }) {
  const [editing, setEditing] = useState(false);
  const [claim, setClaim] = useState(card.claim);
  const [evidence, setEvidence] = useState(card.evidence || "");
  const isQ = card.kind === "question";

  async function save() {
    const c = await patchCard(card.id, { claim: claim.trim() || card.claim, evidence });
    onChange(c);
    setEditing(false);
  }

  return (
    <div className={`ncard ${isQ ? "ncard-q" : ""}`}>
      {editing ? (
        <>
          <textarea value={claim} onChange={(e) => setClaim(e.target.value)} rows={2} />
          {!isQ && <textarea value={evidence} onChange={(e) => setEvidence(e.target.value)} rows={3} />}
          <div className="ncard-actions">
            <button className="send" onClick={() => void save()}>Save</button>
            <button className="link" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <div className="ncard-claim">
            <Markdown>{card.claim}</Markdown>
          </div>
          {card.evidence && (
            <div className="ncard-evidence">
              <Markdown>{card.evidence}</Markdown>
            </div>
          )}
          <div className="ncard-meta">
            <span>{card.source}{card.topic ? ` · ${card.topic}` : ""}</span>
            <span className="ncard-tools">
              {isQ && card.status === "open" && (
                <button className="link" onClick={async () => onChange(await patchCard(card.id, { status: "answered" }))}
                        title="Move this question into the answered pile">
                  Answered
                </button>
              )}
              <button className="link" onClick={() => setEditing(true)}>Edit</button>
              <button className="link" onClick={async () => { await deleteCard(card.id); onDelete(); }}>Delete</button>
            </span>
          </div>
        </>
      )}
    </div>
  );
}

export default function Notebook() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const [draftKind, setDraftKind] = useState<"claim" | "question">("claim");

  async function reload() {
    try {
      setBoard(await fetchBoard());
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void reload();
  }, []);

  function replace(c: Card) {
    void reload();
    void c;
  }

  async function addDraft() {
    const text = draft.trim();
    if (!text) return;
    await createCard({ kind: draftKind, claim: text, source: "manual" });
    setDraft("");
    void reload();
  }

  const f = filter.trim().toLowerCase();
  const matches = (c: Card) =>
    !f || c.claim.toLowerCase().includes(f) || (c.evidence || "").toLowerCase().includes(f) || (c.topic || "").toLowerCase().includes(f);

  const sections = (board?.sections || [])
    .map((s) => ({ ...s, cards: s.cards.filter(matches) }))
    .filter((s) => s.cards.length > 0);
  const questions = (board?.questions || []).filter(matches);

  return (
    <div className="notebook">
      <div className="lesson-bar">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a card…" />
        <span className="status">
          {board ? `${board.total} card${board.total === 1 ? "" : "s"} · ${board.sections.length} concept${board.sections.length === 1 ? "" : "s"} · ${board.questions.length} open question${board.questions.length === 1 ? "" : "s"}` : error || "Loading…"}
        </span>
      </div>

      <div className="notebook-add">
        <select value={draftKind} onChange={(e) => setDraftKind(e.target.value as "claim" | "question")}>
          <option value="claim">Claim</option>
          <option value="question">Question</option>
        </select>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={draftKind === "claim" ? "Write one idea as a full sentence…" : "What do you still want to understand?"}
          onKeyDown={(e) => e.key === "Enter" && void addDraft()}
        />
        <button className="send" onClick={() => void addDraft()} disabled={!draft.trim()}>Add</button>
      </div>

      {board && board.total === 0 && (
        <div className="empty" style={{ margin: "24px auto" }}>
          Your Notebook is empty. Under any tutor answer, lesson scene or coach reply, press <b>Save as card</b> to
          keep the one idea it taught you, or <b>Still unclear</b> to park a question. Cards gather here by concept.
        </div>
      )}

      <div className="notebook-board">
        {questions.length > 0 && (
          <section className="nsection nsection-q">
            <h4>Questions I still have <span className="count">{questions.length}</span></h4>
            {questions.map((c) => (
              <CardView key={c.id} card={c} onChange={replace} onDelete={() => void reload()} />
            ))}
          </section>
        )}
        {sections.map((s) => (
          <section key={s.concept_id ?? "__unsorted__"} className="nsection">
            <h4>
              {s.concept_id ? "◌ " : ""}{s.name} <span className="count">{s.cards.length}</span>
            </h4>
            {s.cards.map((c) => (
              <CardView key={c.id} card={c} onChange={replace} onDelete={() => void reload()} />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
