import { useEffect, useState } from "react";
import { openPractice, openRoom } from "./euclidLink";
import { useRoomProgress } from "./roomProgress";

interface Item { title: string; concept: string; concept_name?: string; practice?: string; pick?: string; early?: string; ask?: string; room?: string; topic?: string }
interface Track { id: string; title: string; level: string; blurb: string; stages: { title: string; items: Item[] }[] }
interface Mastery { concept_id: string | null; key: string; status: string; mastery: number | null }

const MARK: Record<string, [string, string]> = {
  solid: ["✓", "solid"], stale: ["✓", "solid, worth refreshing"], shaky: ["◐", "shaky"], weak: ["○", "needs work"], studied: ["◔", "studied, not yet checked"],
};

/**
 * Learning paths: early years (K–5), the undergraduate core and a graduate
 * track, each a sequence of stages. Every stop has a lesson, practice (or a
 * game), and shows how far the learner has got from their map.
 */
export default function Paths({ onAsk, onEarly }: { onAsk: (q: string) => void; onEarly: (activity: string) => void }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [open, setOpen] = useState("early");
  const [mastery, setMastery] = useState<Record<string, string>>({});
  useEffect(() => {
    fetch("/api/paths").then((r) => r.json()).then((d) => setTracks(d.tracks)).catch(() => {});
    fetch("/api/learning/mastery").then((r) => (r.ok ? r.json() : [])).then((ms: Mastery[]) =>
      setMastery(Object.fromEntries(ms.map((m) => [m.concept_id ?? m.key, m.status])))).catch(() => {});
  }, []);
  const track = tracks.find((t) => t.id === open);
  // constructions built in the Compass Room
  const [built] = useRoomProgress();
  // A syllabus track is marked topic by topic, from evidence on that topic
  // itself; its concepts are shared by many topics and would tick them all.
  const [topicStatus, setTopicStatus] = useState<Record<string, string>>({});
  useEffect(() => {
    setTopicStatus({});
    if (!open.startsWith("syllabus:")) return;
    fetch(`/api/syllabi/${open.slice("syllabus:".length)}/status`).then((r) => (r.ok ? r.json() : {})).then(setTopicStatus).catch(() => {});
  }, [open]);
  const statusOf = (it: Item) => (open.startsWith("syllabus:") ? (it.topic ? topicStatus[it.topic] : undefined) : mastery[it.concept]);
  const lesson = (t: Track, it: Item) => it.ask
    ?? (t.id === "graduate" ? `Teach me ${it.title} at graduate level: definitions, the key theorems with proof ideas, and examples.`
      : t.id === "undergrad" ? `Teach me ${it.title} as a university course would: definitions, theorems, worked examples.`
      : `Teach me ${it.title}.`);
  return (
    <div className="lesson">
      <div className="lesson-bar">
        <strong style={{ flex: 1 }}>Learning paths</strong>
        <div className="pr-mode" role="tablist" aria-label="Paths">
          {tracks.map((t) => (
            <button key={t.id} role="tab" aria-selected={open === t.id} className={open === t.id ? "on" : ""} onClick={() => setOpen(t.id)}>{t.title}</button>
          ))}
        </div>
      </div>
      {track && (
        <div className="lesson-body">
          <p className="dsub">{track.blurb}</p>
          <ol className="path-stages">
            {track.stages.map((st, i) => {
              const done = st.items.filter((it) => ["solid", "stale"].includes(statusOf(it) ?? "")).length;
              return (
                <li key={st.title} className="path-stage">
                  <h4>Stage {i + 1}: {st.title} <span className="set-hint">{done}/{st.items.length} solid</span></h4>
                  <ul>
                    {st.items.map((it) => {
                      const m = MARK[statusOf(it) ?? ""];
                      return (
                        <li key={it.title} className="path-item">
                          <span className={`path-mark ${statusOf(it) ?? "none"}`} title={m ? m[1] : "not started"} aria-label={m ? m[1] : "not started"}>{m ? m[0] : "·"}</span>
                          <span className="path-title">{it.title}{it.room && built[it.room] !== undefined && <span className="path-built"> · constructed ✓</span>}</span>
                          <span className="path-actions">
                            {it.early && <button className="send" onClick={() => onEarly(it.early!)}>Play →</button>}
                            {it.room && <button className="send" onClick={() => openRoom(it.room)} aria-label={`Construct: ${it.title}, in the Compass Room`}>Construct →</button>}
                            <button className="btn" onClick={() => onAsk(lesson(track, it))}>Learn</button>
                            {it.practice && <button className="btn" onClick={() => openPractice(it.practice!, it.pick ?? "")}>Practise</button>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
