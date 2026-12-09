import { useCallback, useEffect, useState } from "react";
import { useAuth } from "./auth";
import { accessProfile, setAccessProfile } from "./access";
import { dwellEnabled, setDwell } from "./dwell";
import { announce } from "./announce";

interface Work {
  id: string;
  kind: "lesson" | "practice";
  topic: string;
  note: string;
  done?: boolean;
  score?: number | null;
}
interface Joined {
  id: string;
  name: string;
  display_name: string;
  assignments: Work[];
}
interface TeachClass {
  id: string;
  name: string;
  code: string;
  students: number;
  assignments: Work[];
}
interface Access {
  voice: boolean;
  listen: boolean;
  scan: "off" | "auto" | "step";
  dwell: boolean;
}
interface Cover { unit: string; number: string; solid: number; topics: number }
interface Student {
  member_id: string;
  name: string;
  assignments: { assignment_id: string; done: boolean; score: number | null }[];
  habits: Record<"want" | "have" | "plan" | "execute", number> | null;
  grids: number;
  last_active: string | null;
  access: Access | null;
  coverage?: Cover[] | null;
  constructions?: number;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`);
  return r.json();
}

const APPLIED = "ew.access.teacherAppliedAt";

/** Apply the access profile a teacher set, once per change (the learner can
 *  still adjust it afterwards in Settings). */
export async function applyTeacherAccess(): Promise<void> {
  try {
    const j = await api<{ access: Access | null; access_set_at: string | null }>("/api/classes/joined");
    if (!j.access || !j.access_set_at || localStorage.getItem(APPLIED) === j.access_set_at) return;
    setAccessProfile({ voice: j.access.voice, listen: j.access.listen, scan: j.access.scan, scanSpeak: j.access.scan !== "off" || accessProfile().scanSpeak });
    setDwell(j.access.dwell, dwellEnabled().ms);
    localStorage.setItem(APPLIED, j.access_set_at);
    announce("Your teacher set up how you use the app. You can change it in Settings.");
  } catch { /* no classes, or offline: nothing to apply */ }
}

/** A learner's work from their classes, with Start buttons. Used on Today too. */
export function ClassWork({ onLesson, onPractice, compact }: {
  onLesson: (topic: string) => void;
  onPractice: (topic: string) => void;
  compact?: boolean;
}) {
  const [classes, setClasses] = useState<Joined[] | null>(null);
  useEffect(() => {
    api<{ classes: Joined[] }>("/api/classes/joined").then((j) => setClasses(j.classes)).catch(() => setClasses([]));
  }, []);
  if (!classes?.length) return null;
  const todo = classes.flatMap((c) => c.assignments.map((a) => ({ ...a, cls: c.name })));
  const shown = compact ? todo.filter((a) => !a.done).slice(0, 4) : todo;
  if (compact && !shown.length) return null;
  return (
    <section className="class-work" aria-labelledby="class-work-h">
      <h4 id="class-work-h">📋 From your teacher</h4>
      <ul>
        {shown.map((a) => (
          <li key={a.id} className={a.done ? "done" : ""}>
            <span>
              {a.done ? "✅ " : ""}<strong>{a.kind === "lesson" ? "Lesson" : "Practice"}:</strong> {a.topic}
              {a.note && <em> · {a.note}</em>}
              {!compact && <span className="set-hint"> · {a.cls}</span>}
            </span>
            <button className="btn" onClick={() => (a.kind === "lesson" ? onLesson(a.topic) : onPractice(a.topic))}>
              {a.done ? "Again" : "Start"} →
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function JoinClass({ onJoined }: { onJoined: () => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  return (
    <form
      className="class-join"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const c = await api<{ name: string }>("/api/classes/join", { method: "POST", body: JSON.stringify({ code, display_name: name }) });
          setMsg(`You joined ${c.name}.`);
          announce(`You joined ${c.name}.`);
          setCode("");
          onJoined();
          void applyTeacherAccess();
        } catch (err) {
          setMsg((err as Error).message);
        }
      }}
    >
      <h4>Join a class</h4>
      <label>Class code <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={12} placeholder="e.g. K7QF3M" required /></label>
      <label>Your name <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="What your teacher calls you" required /></label>
      <button className="send" type="submit">Join</button>
      {msg && <p className="set-hint" role="status">{msg}</p>}
    </form>
  );
}

const AREAS = ["want", "have", "plan", "execute"] as const;

function Habit({ v }: { v: number | undefined }) {
  if (v === undefined) return <span className="set-hint">–</span>;
  const tone = v >= 2.5 ? "good" : v >= 1.5 ? "mid" : "low";
  return <span className={`habit ${tone}`} title={`${v} of 3`}>{v.toFixed(1)}</span>;
}

function ClassDetail({ cls, onChange }: { cls: TeachClass; onChange: () => void }) {
  const [data, setData] = useState<{ assignments: Work[]; students: Student[]; class?: { syllabus_id: string | null; syllabus_title: string | null } } | null>(null);
  const [syllabi, setSyllabi] = useState<{ id: string; title: string; published: boolean }[]>([]);
  useEffect(() => { api<{ id: string; title: string; published: boolean }[]>("/api/syllabi").then((l) => setSyllabi(l.filter((x) => x.published))).catch(() => {}); }, []);
  async function pickSyllabus(id: string) {
    await api(`/api/classes/${cls.id}/syllabus`, { method: "PUT", body: JSON.stringify({ syllabus_id: id || null }) });
    load();
  }
  const [kind, setKind] = useState<"lesson" | "practice">("lesson");
  const [topic, setTopic] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(() => {
    api<{ assignments: Work[]; students: Student[] }>(`/api/classes/${cls.id}/progress`).then(setData).catch(() => setData(null));
  }, [cls.id]);
  useEffect(load, [load]);

  async function assign(e: React.FormEvent) {
    e.preventDefault();
    await api(`/api/classes/${cls.id}/assignments`, { method: "POST", body: JSON.stringify({ kind, topic, note }) });
    setTopic("");
    setNote("");
    load();
    onChange();
  }
  async function unassign(id: string) {
    await api(`/api/classes/${cls.id}/assignments/${id}`, { method: "DELETE" });
    load();
    onChange();
  }
  async function setAccess(s: Student, patch: Partial<Access>) {
    const next: Access = { voice: false, listen: false, scan: "off", dwell: false, ...(s.access || {}), ...patch };
    // Show the change at once; the save follows.
    setData((d) => d && { ...d, students: d.students.map((x) => (x.member_id === s.member_id ? { ...x, access: next } : x)) });
    await api(`/api/classes/${cls.id}/members/${s.member_id}/access`, { method: "PUT", body: JSON.stringify(next) }).catch(load);
  }

  return (
    <div className="class-detail">
      <p className="class-code">
        Students join at <strong>Explore → Classes</strong> with the code <code>{cls.code}</code>
      </p>
      <label className="class-syl">
        Follows syllabus{" "}
        <select value={data?.class?.syllabus_id ?? ""} onChange={(e) => void pickSyllabus(e.target.value)} aria-label="Syllabus this class follows">
          <option value="">None</option>
          {syllabi.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </label>
      <form className="class-assign" onSubmit={assign}>
        <h4>Set work</h4>
        <select value={kind} onChange={(e) => setKind(e.target.value as "lesson" | "practice")} aria-label="Kind of work">
          <option value="lesson">Lesson</option>
          <option value="practice">Practice (want / have / plan / execute)</option>
        </select>
        <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic, e.g. Pythagorean theorem" required aria-label="Topic" />
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional), e.g. by Friday" aria-label="Note" />
        <button className="send" type="submit">Assign</button>
      </form>
      {!data ? (
        <p className="set-hint">Loading…</p>
      ) : !data.students.length ? (
        <p className="set-hint">No students yet. Share the code <code>{cls.code}</code>.</p>
      ) : (
        <div className="class-table-wrap">
          <table className="class-table">
            <caption className="set-hint">Habits are the mean score (out of 3) for each step of the practice grids.</caption>
            <thead>
              <tr>
                <th scope="col">Student</th>
                {data.assignments.map((a) => (
                  <th scope="col" key={a.id} title={a.note}>
                    {a.kind === "lesson" ? "📖" : "✏️"} {a.topic}
                    <button className="link" onClick={() => void unassign(a.id)} aria-label={`Remove ${a.topic}`}>✕</button>
                  </th>
                ))}
                {AREAS.map((h) => <th scope="col" key={h}>{h[0].toUpperCase() + h.slice(1)}</th>)}
                {(data.students[0]?.coverage ?? []).map((c) => <th scope="col" key={c.unit} title={c.unit}>U{c.number || "?"}</th>)}
                <th scope="col" title="Compass Room constructions built">Built</th>
                <th scope="col">Last active</th>
                <th scope="col">Access</th>
              </tr>
            </thead>
            <tbody>
              {data.students.map((s) => (
                <tr key={s.member_id}>
                  <th scope="row">{s.name}</th>
                  {s.assignments.map((a) => (
                    <td key={a.assignment_id}>{a.done ? `✅${a.score !== null ? ` ${Math.round(a.score * 100)}%` : ""}` : "—"}</td>
                  ))}
                  {AREAS.map((h) => <td key={h}><Habit v={s.habits?.[h]} /></td>)}
                  {(s.coverage ?? []).map((c) => <td key={c.unit} title={`${c.unit}: ${c.solid} of ${c.topics} topics solid`}>{c.solid}/{c.topics}</td>)}
                  <td title="Compass Room constructions built">{s.constructions ?? 0}</td>
                  <td>{s.last_active ? new Date(s.last_active + "Z").toLocaleDateString() : "never"}</td>
                  <td className="class-access">
                    {(["voice", "listen", "dwell"] as const).map((k) => (
                      <label key={k} title={{ voice: "Voice input and the access dock", listen: "Read answers aloud", dwell: "Dwell to click (eye gaze, head pointer)" }[k]}>
                        <input type="checkbox" checked={!!s.access?.[k]} onChange={(e) => void setAccess(s, { [k]: e.target.checked })} />
                        {{ voice: "🎤", listen: "🔊", dwell: "👁" }[k]}
                      </label>
                    ))}
                    <select value={s.access?.scan ?? "off"} onChange={(e) => void setAccess(s, { scan: e.target.value as Access["scan"] })} aria-label={`Switch scanning for ${s.name}`}>
                      <option value="off">No switches</option>
                      <option value="auto">1 switch</option>
                      <option value="step">2 switches</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Teaching() {
  const [classes, setClasses] = useState<TeachClass[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const load = useCallback(() => {
    api<TeachClass[]>("/api/classes/teaching").then((cs) => {
      setClasses(cs);
      setOpen((o) => o ?? cs[0]?.id ?? null);
    }).catch(() => {});
  }, []);
  useEffect(load, [load]);
  const cls = classes.find((c) => c.id === open);
  return (
    <section className="class-teaching" aria-labelledby="teach-h">
      <h4 id="teach-h">Classes I teach</h4>
      <div className="chips">
        {classes.map((c) => (
          <button key={c.id} className={`chip ${c.id === open ? "active" : ""}`} onClick={() => setOpen(c.id)}>
            {c.name} · {c.students}
          </button>
        ))}
        <form
          className="class-new"
          onSubmit={async (e) => {
            e.preventDefault();
            const c = await api<TeachClass>("/api/classes", { method: "POST", body: JSON.stringify({ name }) });
            setName("");
            setOpen(c.id);
            load();
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New class name" required aria-label="New class name" />
          <button className="btn" type="submit">Create</button>
        </form>
      </div>
      {cls && <ClassDetail key={cls.id} cls={cls} onChange={load} />}
    </section>
  );
}

export default function Classes({ onLesson, onPractice }: { onLesson: (t: string) => void; onPractice: (t: string) => void }) {
  const { user } = useAuth();
  const [n, setN] = useState(0);
  return (
    <div className="lesson">
      <div className="lesson-bar">
        <strong style={{ flex: 1 }}>Classes</strong>
      </div>
      <div className="lesson-body">
        <p className="dsub">
          Teachers set lessons and practice and see each student&rsquo;s progress and habits; students join with a code.
        </p>
        <ClassWork key={n} onLesson={onLesson} onPractice={onPractice} />
        <JoinClass onJoined={() => setN((x) => x + 1)} />
        {user ? (
          <Teaching />
        ) : (
          <p className="set-hint">
            Teaching a class? <a href="#login">Log in or create an account</a> to create one.
          </p>
        )}
      </div>
    </div>
  );
}
