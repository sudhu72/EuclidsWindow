import { useEffect, useRef, useState } from "react";
import {
  animate,
  getStory,
  pollAnimation,
  queueAnimation,
  reviseAct,
  type AnimationJob,
  type ManimViz,
  type StoryManifest,
} from "./animateApi";

/**
 * On-demand Manim animation for a topic: by default a narrated, multi-act
 * story video built from `context` (the lesson scene or tutor answer).
 *
 * Queues the render and polls it, so a slow clip reports progress instead of
 * holding a request open for minutes. If the backend declines to queue one
 * (no animation id came back), it falls back to the synchronous pipeline,
 * which always produces something.
 */
export default function Animation({
  topic,
  level = "teen",
  context = "",
  priorKnowledge = "",
}: {
  topic: string;
  level?: string;
  context?: string;
  /** From the audience probes: what this learner already knows. */
  priorKnowledge?: string;
}) {
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [viz, setViz] = useState<ManimViz | null>(null);
  const [job, setJob] = useState<AnimationJob | null>(null);
  const [err, setErr] = useState("");
  // Story videos: the storyboard behind the mp4, so the player can show
  // chapters and map "I lost the thread here" (press M) to one act.
  const [jobId, setJobId] = useState<string | null>(null);
  const [story, setStory] = useState<StoryManifest | null>(null);
  const [mark, setMark] = useState<{ time: number; act: number } | null>(null);
  const [note, setNote] = useState("");
  const [revising, setRevising] = useState<AnimationJob | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!jobId) return;
    let live = true;
    getStory(jobId)
      .then((m) => live && setStory(m))
      .catch(() => live && setStory(null));
    return () => {
      live = false;
    };
  }, [jobId]);

  function actAt(t: number): number {
    if (!story) return 0;
    const acts = story.parts.filter((p) => p.kind === "act");
    const hit = acts.find((p) => t >= p.start && t < p.start + p.duration);
    if (hit) return hit.act_index ?? 0;
    return t < (acts[0]?.start ?? 0) ? acts[0]?.act_index ?? 0 : acts[acts.length - 1]?.act_index ?? 0;
  }

  function lostThread() {
    const v = videoRef.current;
    if (!v || !story) return;
    v.pause();
    setMark({ time: v.currentTime, act: actAt(v.currentTime) });
  }

  async function submitRevision() {
    if (!jobId || !mark) return;
    setRevising({ id: "", status: "queued", progress: 2, stage: "Starting" });
    try {
      const started = await reviseAct(jobId, note, mark.time, mark.act);
      const done = await pollAnimation(started.id, setRevising);
      if (done.status !== "completed" || !done.url) throw new Error(done.error || "Revision failed");
      setViz((prev) => (prev ? { ...prev, data: { ...prev.data, url: done.url! } } : prev));
      setJobId(done.id);
      setMark(null);
      setNote("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setRevising(null);
    }
  }

  async function run() {
    setState("loading");
    setErr("");
    setJob(null);
    setViz(null);
    setStory(null);
    setMark(null);
    try {
      const id = await queueAnimation(topic, level, context, "story", priorKnowledge);
      if (id) {
        const done = await pollAnimation(id, setJob);
        if (done.status === "completed" && done.url) {
          setJobId(done.id);
          setViz({
            viz_type: "manim",
            title: done.scene_name || topic,
            data: { url: done.url, format: done.format || "gif" },
          });
          setState("done");
          return;
        }
        if (done.error) throw new Error(done.error);
      }
      // Nothing queued — render inline instead.
      const v = await animate(topic, level, context);
      if (!v) throw new Error("No animation could be produced.");
      setViz(v);
      setState("done");
    } catch (e) {
      setState("error");
      setErr((e as Error).message);
    }
  }

  const url = viz?.data?.url;

  return (
    <div className="anim">
      {state !== "done" && (
        <button className="btn anim-btn" onClick={() => void run()} disabled={state === "loading"}>
          {state === "loading" ? "🎬 Rendering animation…" : "🎬 Animate this (story video)"}
        </button>
      )}

      {state === "loading" && job && (
        <div className="viz-progress">
          <div className="viz-progress-bar" style={{ width: `${Math.max(6, job.progress)}%` }} />
          <span className="viz-progress-label">
            {job.stage || job.status} · {job.progress}%
          </span>
        </div>
      )}

      {state === "error" && <div className="anim-err">Animation failed: {err}</div>}

      {state === "done" && url && (
        <div className="anim-media">
          {viz?.data?.format === "gif" ? (
            <img src={url} alt={viz?.title || "animation"} />
          ) : (
            // Not muted: story videos carry a voice-over. The click on
            // "Animate this" counts as user activation, so autoplay with sound
            // is allowed; if a browser still blocks it, the controls remain.
            <video
              ref={videoRef}
              src={url}
              controls
              autoPlay
              playsInline
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === "m" || e.key === "M") && story) {
                  e.preventDefault();
                  lostThread();
                }
              }}
            />
          )}
          {story && (
            <div className="story-chapters">
              {story.parts
                .filter((p) => p.kind === "act")
                .map((p) => (
                  <button
                    key={p.k}
                    className={`chip ${mark && mark.act === p.act_index ? "active" : ""}`}
                    title={story.story.acts[p.act_index ?? 0]?.narration}
                    onClick={() => {
                      const v = videoRef.current;
                      if (v) {
                        v.currentTime = p.start + 0.05;
                        void v.play();
                      }
                    }}
                  >
                    {(p.act_index ?? 0) + 1}. {story.story.acts[p.act_index ?? 0]?.title}
                  </button>
                ))}
            </div>
          )}
          <div className="story-tools">
            {story && !mark && !revising && (
              <button className="link" onClick={lostThread} title="Or press M while the video plays">
                I lost the thread here (M)
              </button>
            )}
            <button className="link" onClick={() => setState("idle")}>
              re-render
            </button>
          </div>
          {mark && story && !revising && (
            <div className="story-fix">
              <div className="story-fix-head">
                Act {mark.act + 1}, <b>{story.story.acts[mark.act]?.title}</b>, at {Math.floor(mark.time)}s. What
                lost you?
              </div>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                placeholder="e.g. I don't see why the blue area equals the red one; or: too fast; or: what is a 'factor'?"
              />
              <div className="story-fix-actions">
                <button className="send" onClick={() => void submitRevision()}>
                  Redo this act
                </button>
                <button className="link" onClick={() => setMark(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {revising && (
            <div className="viz-progress">
              <div className="viz-progress-bar" style={{ width: `${Math.max(6, revising.progress)}%` }} />
              <span className="viz-progress-label">
                {revising.stage || revising.status} · {revising.progress}%
              </span>
            </div>
          )}
          {err && <div className="anim-err">{err}</div>}
        </div>
      )}
    </div>
  );
}
