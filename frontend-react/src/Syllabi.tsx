import { useCallback, useEffect, useState } from "react";
import { useAuth } from "./auth";
import { announce } from "./announce";

interface Topic { id: string; number: string; title: string; objectives: string[]; tags: string[]; concept: string | null; include: boolean }
interface Unit { id: string; number: string; title: string; topics: Topic[] }
interface Syllabus { id: string; title: string; source: string; units: Unit[]; tags: string[]; exclude_tags: string[]; published: boolean }
interface Summary { id: string; title: string; source: string; published: boolean; units: number; topics: number }
interface Node { id: string; name: string }

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`);
  return r.json();
}

/**
 * Syllabus mode. A syllabus document in the library is read into units,
 * topics and learning objectives; a person reviews the draft (rename, drop,
 * remap a topic's concept, exclude by tag such as "bc only") and publishes
 * it. Published, it is a learning path, and a teacher can set it for a class.
 */
export default function Syllabi() {
  const { user } = useAuth();
  const admin = !!user?.is_admin;
  const [list, setList] = useState<Summary[]>([]);
  const [open, setOpen] = useState<Syllabus | null>(null);
  const reload = useCallback(() => { api<Summary[]>("/api/syllabi").then(setList).catch(() => {}); }, []);
  useEffect(reload, [reload]);

  if (open) return <Review s={open} admin={admin} onClose={() => { setOpen(null); reload(); }} />;
  return (
    <div className="lesson">
      <div className="lesson-bar"><strong style={{ flex: 1 }}>Syllabi</strong></div>
      <div className="lesson-body">
        <p className="dsub">
          A syllabus becomes a course you can follow: its units in order, each topic with a lesson pitched to its learning
          objectives, practice, and progress. Published syllabi appear in Learning paths and can be set for a class.
        </p>
        {list.length === 0 && <p className="set-hint">No syllabi yet.</p>}
        <ul className="syl-list">
          {list.map((s) => (
            <li key={s.id}>
              <button className="link" onClick={() => api<Syllabus>(`/api/syllabi/${s.id}`).then(setOpen)}><strong>{s.title}</strong></button>
              <span className="set-hint"> {s.units} units · {s.topics} topics in scope · from {s.source}</span>
              <span className={`syl-badge ${s.published ? "pub" : "draft"}`}>{s.published ? "published" : "draft"}</span>
              {s.published && <a className="link" href="#paths"> Follow it →</a>}
            </li>
          ))}
        </ul>
        {admin ? <NewSyllabus onDone={(id) => { reload(); api<Syllabus>(`/api/syllabi/${id}`).then(setOpen); }} />
          : <p className="set-hint">The administrator adds syllabi (from documents in the Library).</p>}
      </div>
    </div>
  );
}

function NewSyllabus({ onDone }: { onDone: (id: string) => void }) {
  const [docs, setDocs] = useState<string[]>([]);
  const [source, setSource] = useState("");
  const [title, setTitle] = useState("");
  const [job, setJob] = useState<{ status: string; done: number; total: number; error: string } | null>(null);
  useEffect(() => {
    api<{ source: string }[]>("/api/library/docs").then((d) => setDocs(d.map((x) => x.source).filter((s) => /\.(pdf|md|txt|html?)$|^https?:/i.test(s)))).catch(() => {});
  }, []);
  async function start(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { job: jid } = await api<{ job: string }>("/api/syllabi/extract", { method: "POST", body: JSON.stringify({ source, title }) });
      announce("Reading the syllabus. This takes a few minutes for a long document.");
      const tick = async () => {
        const j = await api<{ status: string; done: number; total: number; error: string; syllabus_id: string | null }>(`/api/syllabi/jobs/${jid}`);
        setJob(j);
        if (j.status === "running") window.setTimeout(() => void tick(), 3000);
        else if (j.status === "done" && j.syllabus_id) { announce("The draft is ready to review."); onDone(j.syllabus_id); }
      };
      void tick();
    } catch (err) {
      setJob({ status: "error", done: 0, total: 0, error: (err as Error).message });
    }
  }
  return (
    <form className="syl-new" onSubmit={start}>
      <h4>Read a syllabus from the library</h4>
      <p className="set-hint">Add the syllabus document in Library first (a PDF, a web page or text), then pick it here.</p>
      <label>Document
        <select value={source} onChange={(e) => setSource(e.target.value)} required>
          <option value="">Choose…</option>
          {docs.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>
      <label>Course name <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. AP Calculus AB" required /></label>
      <button className="send" type="submit" disabled={job?.status === "running"}>Read it</button>
      {job && (
        <p role="status" className="set-hint">
          {job.status === "running" ? `Reading… ${job.done} of ${job.total || "?"} sections` : job.status === "error" ? `Couldn't read it: ${job.error}` : "Done."}
          {job.status === "running" && job.total > 0 && <progress value={job.done} max={job.total} />}
        </p>
      )}
    </form>
  );
}

function Review({ s: initial, admin, onClose }: { s: Syllabus; admin: boolean; onClose: () => void }) {
  const [s, setS] = useState(initial);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    api<{ nodes: Node[] }>("/api/graph").then((g) => setNodes(g.nodes.map((n) => ({ id: n.id, name: n.name })).sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {});
  }, []);
  const name = (id: string | null) => nodes.find((n) => n.id === id)?.name ?? "";
  // problems written and checked for each topic, ready to practise
  const [ready, setReady] = useState<Record<string, number>>({});
  const loadReady = useCallback(() => { api<Record<string, number>>(`/api/syllabi/${initial.id}/practice`).then(setReady).catch(() => {}); }, [initial.id]);
  useEffect(loadReady, [loadReady]);
  const setTopic = (ui: number, ti: number, patch: Partial<Topic>) =>
    setS((x) => ({ ...x, units: x.units.map((u, i) => (i !== ui ? u : { ...u, topics: u.topics.map((t, j) => (j === ti ? { ...t, ...patch } : t)) })) }));
  const setUnit = (ui: number, patch: Partial<Unit>) => setS((x) => ({ ...x, units: x.units.map((u, i) => (i === ui ? { ...u, ...patch } : u)) }));
  const excluded = (t: Topic) => !t.include || t.tags.some((g) => s.exclude_tags.includes(g));
  const inScope = s.units.reduce((n, u) => n + u.topics.filter((t) => !excluded(t)).length, 0);

  async function save(published: boolean) {
    try {
      const saved = await api<Syllabus>(`/api/syllabi/${s.id}`, { method: "PUT", body: JSON.stringify({ title: s.title, units: s.units, exclude_tags: s.exclude_tags, published }) });
      setS(saved);
      setMsg(published ? "Published: it is now a learning path and can be set for a class." : "Saved as a draft.");
      announce(published ? "Published." : "Saved.");
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  return (
    <div className="lesson">
      <div className="lesson-bar">
        <button className="btn" onClick={onClose}>← All syllabi</button>
        <strong style={{ flex: 1 }}>{admin ? "Review the syllabus" : s.title}</strong>
        {admin && <button className="btn" onClick={() => void save(false)}>Save draft</button>}
        {admin && <button className="send" onClick={() => void save(true)}>{s.published ? "Save and keep published" : "Publish"}</button>}
      </div>
      <div className="lesson-body">
        {msg && <p className="writer-note" role="status">{msg}</p>}
        {admin ? (
          <label className="syl-title">Course name <input value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} /></label>
        ) : <p className="dsub">From {s.source}.</p>}
        <p className="set-hint">{s.units.length} units · {inScope} topics in scope · read from {s.source}</p>
        {s.tags.length > 0 && (
          <fieldset className="syl-tags" disabled={!admin}>
            <legend>Exclude topics tagged</legend>
            {s.tags.map((g) => (
              <label key={g} className="keypad-check">
                <input type="checkbox" checked={s.exclude_tags.includes(g)}
                       onChange={(e) => setS({ ...s, exclude_tags: e.target.checked ? [...s.exclude_tags, g] : s.exclude_tags.filter((x) => x !== g) })} /> {g}
              </label>
            ))}
          </fieldset>
        )}
        <datalist id="syl-concepts">{nodes.map((n) => <option key={n.id} value={n.name} />)}</datalist>
        {s.units.map((u, ui) => (
          <section key={u.id} className="syl-unit" aria-label={`Unit ${u.number} ${u.title}`}>
            <h4>
              Unit {u.number}:{" "}
              {admin ? <input value={u.title} onChange={(e) => setUnit(ui, { title: e.target.value })} aria-label={`Unit ${u.number} title`} /> : u.title}
            </h4>
            <ol className="syl-topics">
              {u.topics.map((t, ti) => (
                <li key={t.id} className={excluded(t) ? "out" : ""}>
                  <div className="syl-topic">
                    {admin && <input type="checkbox" checked={t.include} onChange={(e) => setTopic(ui, ti, { include: e.target.checked })} aria-label={`Include ${t.number} ${t.title}`} />}
                    <span className="syl-num">{t.number}</span>
                    {admin ? <input className="syl-ttl" value={t.title} onChange={(e) => setTopic(ui, ti, { title: e.target.value })} aria-label={`Topic ${t.number} title`} /> : <span>{t.title}</span>}
                    {t.tags.map((g) => <span key={g} className="syl-tag">{g}</span>)}
                    {excluded(t) && <span className="syl-out">out of scope</span>}
                    {!excluded(t) && <span className="syl-ready" title="Practice problems written for this topic and checked">{ready[t.id] ?? 0} ready</span>}
                    <label className="syl-concept">
                      concept{" "}
                      <input list="syl-concepts" defaultValue={name(t.concept)} key={`${t.id}-${nodes.length}`} disabled={!admin}
                             placeholder="not mapped" aria-label={`Concept for ${t.title}`}
                             onBlur={(e) => { const n = nodes.find((x) => x.name === e.target.value); setTopic(ui, ti, { concept: n ? n.id : null }); }} />
                    </label>
                  </div>
                  {t.objectives.length > 0 && (
                    <details><summary className="set-hint">{t.objectives.length} learning objective{t.objectives.length > 1 ? "s" : ""}</summary>
                      <ul>{t.objectives.map((o, k) => <li key={k}>{o}</li>)}</ul>
                    </details>
                  )}
                </li>
              ))}
            </ol>
          </section>
        ))}
        {admin && <PreparePractice id={s.id} onProgress={loadReady} />}
        {admin && <DeleteSyllabus id={s.id} onDeleted={onClose} />}
      </div>
    </div>
  );
}

/**
 * Practice for every topic, written in advance: each problem is written for
 * the topic's objectives and kept only if an independent solve agrees, so a
 * learner never waits. Runs in the background; about a minute per problem.
 */
function PreparePractice({ id, onProgress }: { id: string; onProgress: () => void }) {
  const [job, setJob] = useState<{ status: string; done: number; total: number; written: number; topic: string; error?: string } | null>(null);
  async function start() {
    try {
      const { job: jid } = await api<{ job: string }>(`/api/syllabi/${id}/prepare`, { method: "POST" });
      announce("Writing practice for each topic. This runs in the background.");
      const tick = async () => {
        const j = await api<NonNullable<typeof job>>(`/api/syllabi/prepare/${jid}`);
        setJob(j);
        onProgress();
        if (j.status === "running") window.setTimeout(() => void tick(), 5000);
        else announce(j.status === "done" ? `Practice ready: ${j.written} new problems.` : `Stopped: ${j.error}`);
      };
      void tick();
    } catch (e) {
      setJob({ status: "error", done: 0, total: 0, written: 0, topic: "", error: (e as Error).message });
    }
  }
  return (
    <section className="syl-prepare" aria-labelledby="syl-prep-h">
      <h4 id="syl-prep-h">Practice for this syllabus</h4>
      <p className="set-hint">
        Learners practising a topic get problems written for its learning objectives, each checked by solving it a
        second time. Written on demand they take about a minute; prepare them now and learners never wait.
      </p>
      <button className="btn" onClick={() => void start()} disabled={job?.status === "running"}>Prepare practice (2 per topic)</button>
      {job && (
        <p className="set-hint" role="status">
          {job.status === "running" ? `Writing… topic ${job.done + 1} of ${job.total}${job.topic ? `: ${job.topic}` : ""} (${job.written} written)`
            : job.status === "done" ? `Done: ${job.written} new problems.` : `Stopped: ${job.error}`}
          {job.status === "running" && job.total > 0 && <progress value={job.done} max={job.total} />}
        </p>
      )}
    </section>
  );
}

/** Deleting takes two presses (no pop-up dialog, which switch and dwell users can't always answer). */
function DeleteSyllabus({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const [sure, setSure] = useState(false);
  return sure ? (
    <span className="syl-delete" role="group" aria-label="Confirm delete">
      Delete this syllabus for everyone? It can be read again from the library document.{" "}
      <button className="btn" onClick={async () => { await api(`/api/syllabi/${id}`, { method: "DELETE" }); onDeleted(); }}>Yes, delete</button>{" "}
      <button className="link" onClick={() => setSure(false)}>Keep it</button>
    </span>
  ) : <button className="link" onClick={() => setSure(true)}>Delete this syllabus…</button>;
}
