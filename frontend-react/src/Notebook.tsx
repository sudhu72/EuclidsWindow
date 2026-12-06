// The learner's Notebook: a board of atomic claim cards grouped by concept,
// with open questions in their own column. Modelled on a Heptabase
// whiteboard of reading cards: each card is one claim in a full sentence,
// evidence beneath, placed beside its neighbours.
import { useEffect, useRef, useState } from "react";
import {
  createCard,
  deleteCard,
  fetchBoard,
  fetchReview,
  gradeCard,
  patchCard,
  type Board,
  type Card,
  type ReviewQueue,
} from "./cardsApi";
import Markdown from "./Markdown";
import { announce } from "./announce";

const UNDO_MS = 6000;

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
              <button className="link" onClick={onDelete} aria-label="Delete this card">Delete</button>
            </span>
          </div>
        </>
      )}
    </div>
  );
}

// Recall practice: the prompt is the concept and topic, the claim stays
// hidden until the learner has tried to say it, then they grade themselves.
function Review({ queue, onDone }: { queue: ReviewQueue; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [graded, setGraded] = useState(0);
  const card = queue.due[i];
  if (!card) {
    return (
      <div className="review">
        <div className="review-done">
          {graded ? `Reviewed ${graded} card${graded === 1 ? "" : "s"}.` : "Nothing due right now."}
          {queue.next_due_at && ` Next one due ${new Date(queue.next_due_at).toLocaleString()}.`}
        </div>
        <button className="send" onClick={onDone}>Back to the board</button>
      </div>
    );
  }
  async function grade(g: 0 | 1 | 2 | 3) {
    await gradeCard(card.id, g);
    setGraded((n) => n + 1);
    setShown(false);
    setI((k) => k + 1);
  }
  return (
    <div className="review">
      <div className="review-meta">
        Card {i + 1} of {queue.due.length}
        {card.concept_name ? ` · ◌ ${card.concept_name}` : ""}
        {card.topic ? ` · ${card.topic}` : ""}
        {card.reviews ? ` · reviewed ${card.reviews}×` : " · new"}
      </div>
      <div className="review-prompt">
        Say the idea this card holds, in a full sentence, before you reveal it.
        {card.evidence && shown === false && (
          <div className="review-hint">Hint: it rests on… <Markdown>{card.evidence.split("\n")[0]}</Markdown></div>
        )}
      </div>
      {shown ? (
        <>
          <div className="ncard">
            <div className="ncard-claim"><Markdown>{card.claim}</Markdown></div>
            {card.evidence && <div className="ncard-evidence"><Markdown>{card.evidence}</Markdown></div>}
          </div>
          <div className="review-grades">
            <button className="btn-ghost grade-again" onClick={() => void grade(0)} title="Blank. Ask again in 10 minutes">Again</button>
            <button className="btn-ghost" onClick={() => void grade(1)} title="Got there with effort">Hard</button>
            <button className="btn-ghost" onClick={() => void grade(2)} title="Said it right">Good</button>
            <button className="btn-ghost grade-easy" onClick={() => void grade(3)} title="Trivial; wait much longer">Easy</button>
          </div>
        </>
      ) : (
        <button className="send" onClick={() => setShown(true)}>Reveal</button>
      )}
      <button className="link" onClick={onDone}>Stop for now</button>
    </div>
  );
}

export default function Notebook() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const [draftKind, setDraftKind] = useState<"claim" | "question">("claim");
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [reviewing, setReviewing] = useState(false);

  // Delete is undoable: the card disappears at once, the server delete waits
  // UNDO_MS, and leaving the Notebook (or the page) carries it out at once.
  const [pending, setPending] = useState<Card | null>(null);
  const pendingTimer = useRef<number | null>(null);
  const pendingRef = useRef<Card | null>(null);

  function commitDelete() {
    const c = pendingRef.current;
    if (pendingTimer.current) window.clearTimeout(pendingTimer.current);
    pendingTimer.current = null;
    pendingRef.current = null;
    setPending(null);
    if (c) void deleteCard(c.id).finally(() => void reload());
  }
  function startDelete(c: Card) {
    if (pendingRef.current) commitDelete(); // one undo at a time
    pendingRef.current = c;
    setPending(c);
    pendingTimer.current = window.setTimeout(commitDelete, UNDO_MS);
    announce("Card deleted. Press Undo to bring it back.");
  }
  function undoDelete() {
    if (pendingTimer.current) window.clearTimeout(pendingTimer.current);
    pendingTimer.current = null;
    pendingRef.current = null;
    setPending(null);
    announce("Card restored.");
  }
  useEffect(() => {
    const flush = () => {
      const c = pendingRef.current;
      if (c) void fetch(`/api/cards/${c.id}`, { method: "DELETE", keepalive: true });
      pendingRef.current = null;
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  async function reload() {
    try {
      const [b, q] = await Promise.all([fetchBoard(), fetchReview()]);
      setBoard(b);
      setQueue(q);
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
    c.id !== pending?.id && (!f || c.claim.toLowerCase().includes(f) || (c.evidence || "").toLowerCase().includes(f) || (c.topic || "").toLowerCase().includes(f));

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

      {queue && queue.total > 0 && !reviewing && (
        <div className="review-bar">
          <span>
            {queue.due_count === 0
              ? `All ${queue.total} claim${queue.total === 1 ? "" : "s"} reviewed${queue.next_due_at ? `; next due ${new Date(queue.next_due_at).toLocaleDateString()}` : ""}`
              : `${queue.due_count} of ${queue.total} claim${queue.total === 1 ? "" : "s"} due for recall`}
          </span>
          <button className="send" onClick={() => setReviewing(true)} disabled={queue.due_count === 0}>
            Review now
          </button>
        </div>
      )}

      {reviewing && queue && (
        <Review
          queue={queue}
          onDone={() => {
            setReviewing(false);
            void reload();
          }}
        />
      )}

      <div className="notebook-add">
        <select value={draftKind} onChange={(e) => setDraftKind(e.target.value as "claim" | "question")} aria-label="Card type: a claim or an open question">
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

      {pending && (
        <div className="undo-toast" role="status">
          Card deleted.
          <button className="link" onClick={undoDelete}>Undo</button>
        </div>
      )}

      <div className="notebook-board" style={reviewing ? { display: "none" } : undefined}>
        {questions.length > 0 && (
          <section className="nsection nsection-q">
            <h4>Questions I still have <span className="count">{questions.length}</span></h4>
            {questions.map((c) => (
              <CardView key={c.id} card={c} onChange={replace} onDelete={() => startDelete(c)} />
            ))}
          </section>
        )}
        {sections.map((s) => (
          <section key={s.concept_id ?? "__unsorted__"} className="nsection">
            <h4>
              {s.concept_id ? "◌ " : ""}{s.name} <span className="count">{s.cards.length}</span>
            </h4>
            {s.cards.map((c) => (
              <CardView key={c.id} card={c} onChange={replace} onDelete={() => startDelete(c)} />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
