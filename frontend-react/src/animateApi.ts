// On-demand Manim animation.
//
// Story mode (the default for queued renders) builds a narrated, multi-act
// video (~45-75 s): a storyboard, an opening question, 4-6 animated acts and
// a recap, joined into one MP4. Pass the lesson/tutor text as `context` so
// the video follows the same example. It takes a few minutes, so it always
// runs as a job and reports `stage` while polling.
//
// Two routes exist. /api/ai/animate runs the pipeline (template -> LLM ->
// generic fallback) synchronously and always returns a clip, which is fine for
// short renders but holds the request open. /api/ai/visualize with
// style="animation" queues the same work and hands back an animation id to poll
// through /api/animations/{id}, so a slow render reports progress instead of
// blocking. Named pre-built scenes go through /api/animations/render.

export interface ManimViz {
  viz_type: string;
  title?: string;
  data: { url?: string; format?: string; scene_name?: string };
}

export interface AnimationJob {
  id: string;
  status: string; // pending | rendering | completed | error
  progress: number;
  scene_name?: string | null;
  stage?: string | null;
  url?: string | null;
  format?: string | null;
  error?: string | null;
}

/** Terminal states for an animation job — note "completed", not "done". */
const TERMINAL = new Set(["completed", "error", "not_found", "failed"]);

async function json<T>(resp: Response): Promise<T> {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(
      (data as { detail?: string; message?: string }).detail ||
        (data as { message?: string }).message ||
        `HTTP ${resp.status}`
    );
  }
  return data as T;
}

/** Synchronous render — kept for short clips and as the queue's fallback. */
export async function animate(topic: string, level = "teen", context = ""): Promise<ManimViz | null> {
  const d = await json<{ visualization?: ManimViz | null }>(
    await fetch("/api/ai/animate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: topic, quality: "low", output_format: "gif", learner_level: level,
        mode: "quick", context: context.slice(0, 8000),
      }),
    })
  );
  const viz = d.visualization ?? null;
  return viz && viz.data?.url ? viz : null;
}

/** Queue an animation for a topic. Returns the id to poll, if one was queued. */
export async function queueAnimation(
  topic: string,
  level = "teen",
  context = "",
  mode: "story" | "quick" = "story",
  priorKnowledge = ""
): Promise<string | null> {
  const d = await json<{ animation_id?: string | null }>(
    await fetch("/api/ai/visualize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: topic,
        style: "animation",
        quality: "low",
        output_format: "gif",
        async_render: true,
        learner_level: level,
        mode,
        context: context.slice(0, 8000),
        prior_knowledge: priorKnowledge.slice(0, 1000),
      }),
    })
  );
  return d.animation_id ?? null;
}

/** Render a named pre-built Manim scene. */
export const renderScene = async (
  sceneName: string,
  quality = "low",
  outputFormat = "gif",
  background = true
) =>
  json<AnimationJob>(
    await fetch("/api/animations/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scene_name: sceneName,
        quality,
        output_format: outputFormat,
        background,
      }),
    })
  );

export const getAnimation = async (id: string) =>
  json<AnimationJob>(await fetch(`/api/animations/${encodeURIComponent(id)}`));

export const listAnimationJobs = async (limit = 12) =>
  json<{ jobs: AnimationJob[] }>(await fetch(`/api/animations/jobs?limit=${limit}`));

export const deleteAnimation = async (id: string) =>
  json<{ deleted: boolean }>(
    await fetch(`/api/animations/${encodeURIComponent(id)}`, { method: "DELETE" })
  );

/** Poll an animation job to a terminal state. */
export async function pollAnimation(
  id: string,
  onProgress: (job: AnimationJob) => void,
  intervalMs = 2000,
  timeoutMs = 900000 // story renders take a few minutes
): Promise<AnimationJob> {
  const started = Date.now();
  for (;;) {
    const job = await getAnimation(id);
    onProgress(job);
    if (TERMINAL.has(job.status)) return job;
    if (Date.now() - started > timeoutMs) {
      return { ...job, status: "error", error: "Timed out waiting for the render." };
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/** Storyboard + part timings of a finished story video (chapters, press-M mapping). */
export interface StoryPart {
  k: number;
  kind: "opening" | "act" | "recap";
  act_index: number | null;
  file: string;
  start: number;
  duration: number;
}

export interface StoryManifest {
  job_id: string;
  topic: string;
  level: string;
  story: {
    title: string;
    question?: string;
    hook: string;
    acts: { title: string; visual: string; narration: string; seconds: number }[];
    recap: string;
    method?: string;
    question_type?: string;
  };
  parts: StoryPart[];
  total: number;
  revisions: { act_index: number; feedback: string }[];
}

export const getStory = async (id: string) =>
  json<StoryManifest>(await fetch(`/api/animations/${encodeURIComponent(id)}/story`));

/** "I lost the thread here": rewrite + re-render the act at `time`; returns the new job to poll. */
export const reviseAct = async (id: string, feedback: string, time?: number, actIndex?: number) =>
  json<AnimationJob>(
    await fetch(`/api/animations/${encodeURIComponent(id)}/revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedback, time, act_index: actIndex }),
    })
  );
