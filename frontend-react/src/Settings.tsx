import { useEffect, useState } from "react";
import { accessProfile, onAccessChange, setAccessProfile, setWay, waysOn, WAYS, type ScanMode } from "./access";
import TuningPanel from "./TuningPanel";
import { useAuth } from "./auth";
import { dwellEnabled, setDwell } from "./dwell";
import { voice } from "./voice";
import { clearSettingsPick, peekSettingsPick } from "./euclidLink";
import {
  AgentInfo,
  AppSettings,
  HARDWARE_PRESETS,
  OllamaModel,
  PROVIDERS,
  SettingsPatch,
  getAgents,
  getModels,
  getSettings,
  pullModel,
  saveSettings,
  testLlm,
  testTarget,
} from "./settingsApi";

/**
 * Native port of the classic #tab-settings panel: provider choice, hardware
 * presets, local model management, feature toggles, media models, and the agent
 * roster. Library/RAG management lives in its own Library tab, so it isn't
 * duplicated here.
 */
/**
 * Fields the user can edit here. `cloud_keys_set` is read-only and the API keys
 * are write-only, so both are handled separately.
 */
const EDITABLE: (keyof AppSettings)[] = [
  "llm_provider",
  "cloud_llm_model",
  "local_ai_enabled",
  "local_llm_model",
  "local_media_enabled",
  "local_diffusion_model",
  "local_music_model",
  "local_media_device",
  "local_multi_agent_enabled",
  "local_web_rag_enabled",
  "fast_mode_enabled",
  "local_music_timeout_seconds",
  "local_music_fast_mode",
  "local_diffusion_timeout_seconds",
];

/**
 * Server settings (the AI provider and its API key, models, the shared
 * library's crawler, tuning) are the administrator's; everyone else sees
 * their own profile and how the server is run.
 */
export default function Settings() {
  const { user, loading } = useAuth();
  if (loading) return null;
  return user?.is_admin ? <AdminSettings /> : <LearnerSettings signedIn={!!user} />;
}

function LearnerSettings({ signedIn }: { signedIn: boolean }) {
  return (
    <div className="lesson">
      <div className="lesson-bar">
        <strong style={{ flex: 1 }}>Settings</strong>
      </div>
      <div className="lesson-body">
        <p className="dsub">
          Your learning level is in the header, and on Today. The AI model, API keys and the reference library
          are managed by this server&rsquo;s administrator.
        </p>
        <SetupNotice signedIn={signedIn} />
        <AccessSettings />
        <GuestProfile />
      </div>
    </div>
  );
}

/** On a server with no administrator yet, say so plainly: the model, keys and
 *  library settings stay hidden until someone creates that account. */
function SetupNotice({ signedIn }: { signedIn: boolean }) {
  const [s, setS] = useState<{ needs_admin: boolean; admin_email_set: boolean } | null>(null);
  useEffect(() => {
    fetch("/api/setup").then((r) => (r.ok ? r.json() : null)).then(setS).catch(() => {});
  }, []);
  if (s?.needs_admin) {
    return (
      <div className="setup-notice" role="note">
        <strong>This server has no administrator yet.</strong> The AI model, API keys and the reference library are
        set by the administrator.{" "}
        {s.admin_email_set
          ? <>Register with the address in <code>ADMIN_EMAIL</code> to become it.</>
          : <><a href="#login">Create an account</a>: the first one registered becomes the administrator.</>}
        {signedIn && " (You're logged in with an account that isn't the administrator.)"}
      </div>
    );
  }
  if (!signedIn) {
    return (
      <p className="set-hint" style={{ margin: "0 0 8px" }}>
        Are you this server&rsquo;s administrator? <a href="#login">Log in</a> to change the AI model, keys and library.
      </p>
    );
  }
  return null;
}

function AdminSettings() {
  const [s, setS] = useState<AppSettings | null>(null);
  // GET /api/settings returns *effective* settings — with fast mode on, the
  // backend substitutes a fast local_llm_model into the response. Writing the
  // whole object back would persist that derived value over the user's real
  // choice, so we diff against what we loaded and send only genuine edits.
  const [baseline, setBaseline] = useState<AppSettings | null>(null);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [recommended, setRecommended] = useState<Record<string, unknown>[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [preset, setPreset] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [pulling, setPulling] = useState("");

  // Local edits are held in `s` and flushed by Save, so a slow PUT never makes
  // the controls feel laggy.
  const patch = (p: Partial<AppSettings>) => setS((prev) => (prev ? { ...prev, ...p } : prev));

  async function loadAll() {
    try {
      const [settings, m, a] = await Promise.all([
        getSettings(),
        getModels().catch(() => ({ available: [], recommended: [] })),
        getAgents().catch(() => ({ agents: [] })),
      ]);
      setS(settings);
      setBaseline(settings);
      setModels(m.available);
      setRecommended(m.recommended);
      setAgents(a.agents);
    } catch (e) {
      setStatus(`Could not load settings: ${(e as Error).message}`);
    }
  }
  useEffect(() => {
    void loadAll();
  }, []);

  function applyPreset(id: string) {
    setPreset(id);
    const hw = HARDWARE_PRESETS.find((p) => p.id === id);
    if (hw) patch({ local_llm_model: hw.model, local_media_device: hw.device });
  }

  async function save() {
    if (!s || !baseline || busy) return;
    const body: SettingsPatch = {};
    for (const key of EDITABLE) {
      if (s[key] !== baseline[key]) {
        (body as Record<string, unknown>)[key] = s[key];
      }
    }
    // Keys are write-only: send one only when the user typed a fresh value.
    if (apiKey.trim()) {
      (body as Record<string, unknown>)[`${s.llm_provider}_api_key`] = apiKey.trim();
    }
    if (Object.keys(body).length === 0) {
      setStatus("No changes.");
      return;
    }

    setBusy(true);
    setStatus("Saving…");
    try {
      const saved = await saveSettings(body);
      setS(saved);
      setBaseline(saved);
      setApiKey("");
      setStatus("Saved.");
    } catch (e) {
      setStatus(`Save failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function runTest(target: "ollama" | "diffusion" | "music") {
    setBusy(true);
    setStatus(`Testing ${target}…`);
    try {
      const r = await testTarget(target);
      setStatus(`${target}: ${r.success ? "✓" : "✗"} ${r.message || ""}`);
    } catch (e) {
      setStatus(`${target} test failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function runProviderTest() {
    setBusy(true);
    setStatus("Testing provider…");
    try {
      const r = await testLlm();
      setStatus(`Provider: ${r.available ? "✓ reachable" : "✗ unavailable"} ${r.message || ""}`);
    } catch (e) {
      setStatus(`Provider test failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function pull(name: string) {
    if (!name || pulling) return;
    setPulling(name);
    setStatus(`Pulling ${name}… this can take several minutes.`);
    try {
      const r = await pullModel(name);
      setStatus(r.message || (r.success ? `Pulled ${name}.` : `Pull failed.`));
      const m = await getModels();
      setModels(m.available);
    } catch (e) {
      setStatus(`Pull failed: ${(e as Error).message}`);
    } finally {
      setPulling("");
    }
  }

  // Opened from a link to one section (e.g. the Evaluation page's advice): scroll
  // there once it is on the page. The cloud routing list loads separately, so
  // look for a few frames; with no cloud provider it falls back to the provider choice.
  useEffect(() => {
    const pick = peekSettingsPick();
    if (!s || !pick) return;
    let tries = 0;
    const id = window.setInterval(() => {
      const el = document.getElementById(`set-${pick}`) ?? (pick === "routing" && tries > 10 ? document.getElementById("set-provider") : null);
      if (el || ++tries > 20) {
        window.clearInterval(id);
        clearSettingsPick();
        el?.scrollIntoView({ block: "start" });
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [s]);

  if (!s) {
    return (
      <div className="lesson">
        <div className="lesson-body">
          <div className="empty">{status || "Loading settings…"}</div>
        </div>
      </div>
    );
  }

  const isCloud = s.llm_provider !== "ollama";
  const presetDesc = HARDWARE_PRESETS.find((p) => p.id === preset)?.desc;

  return (
    <div className="lesson">
      <div className="lesson-bar">
        <strong style={{ flex: 1 }}>Settings</strong>
        <span className="status">{status}</span>
        <button className="send" onClick={() => void save()} disabled={busy}>
          Save
        </button>
      </div>

      <div className="lesson-body">
        <p className="dsub">Manage local models and generation options.</p>

        <section className="set-group" id="set-provider">
          <h4>Reasoning provider</h4>
          <label className="set-row">
            <span>Provider</span>
            <select
              value={s.llm_provider}
              onChange={(e) => patch({ llm_provider: e.target.value })}
            >
              {PROVIDERS.map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </label>

          {isCloud && (
            <>
              <label className="set-row">
                <span>Model</span>
                <input
                  value={s.cloud_llm_model ?? ""}
                  onChange={(e) => patch({ cloud_llm_model: e.target.value })}
                  placeholder="e.g. claude-sonnet-5"
                />
              </label>
              <label className="set-row">
                <span>API key</span>
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={s.cloud_keys_set?.[s.llm_provider] ? "•••••• (saved — type to replace)" : "Paste your API key"}
                />
              </label>
            </>
          )}
          <div className="set-actions">
            <button className="btn-ghost" onClick={() => void runProviderTest()} disabled={busy}>
              Test connection
            </button>
          </div>
        </section>

        {isCloud && <CloudFeatures provider={(PROVIDERS.find(([id]) => id === s.llm_provider)?.[1] ?? s.llm_provider).replace(/\s*\(.*\)$/, "")} />}

        <section className="set-group" id="set-local-model">
          <h4>Local model</h4>
          <label className="set-row">
            <span>Hardware preset</span>
            <select value={preset} onChange={(e) => applyPreset(e.target.value)}>
              <option value="">— Select your hardware —</option>
              {HARDWARE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
          {presetDesc && <p className="set-hint">{presetDesc}</p>}

          <label className="set-row">
            <span>Model</span>
            <select
              value={s.local_llm_model}
              onChange={(e) => patch({ local_llm_model: e.target.value })}
            >
              {/* A preset can name a model that isn't pulled yet — keep it selectable. */}
              {!models.some((m) => m.name === s.local_llm_model) && (
                <option value={s.local_llm_model}>{s.local_llm_model} (not installed)</option>
              )}
              {models.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} · {m.size_gb.toFixed(1)} GB{m.loaded ? " · loaded" : ""}
                </option>
              ))}
            </select>
          </label>
          {s.effective_llm_model && s.effective_llm_model !== s.local_llm_model && (
            <p className="set-hint">
              Fast mode is running <strong>{s.effective_llm_model}</strong> instead. Your choice
              above is kept and restored when you turn fast mode off.
            </p>
          )}
          <div className="set-actions">
            <button className="btn-ghost" onClick={() => void runTest("ollama")} disabled={busy}>
              Test model
            </button>
            <button className="btn-ghost" onClick={() => void loadAll()} disabled={busy}>
              Refresh
            </button>
            {!models.some((m) => m.name === s.local_llm_model) && (
              <button
                className="btn-ghost"
                onClick={() => void pull(s.local_llm_model)}
                disabled={!!pulling}
              >
                {pulling === s.local_llm_model ? "Pulling…" : `Pull ${s.local_llm_model}`}
              </button>
            )}
          </div>

          {recommended.length > 0 && (
            <details className="set-details">
              <summary>Recommended models ({recommended.length})</summary>
              <ul className="set-reco">
                {recommended.map((r, i) => {
                  const name = String(r.name ?? r.model ?? "");
                  const installed = models.some((m) => m.name === name);
                  return (
                    <li key={i}>
                      <span>
                        <strong>{name}</strong>
                        {r.description ? <em> — {String(r.description)}</em> : null}
                      </span>
                      {installed ? (
                        <span className="set-ok">installed</span>
                      ) : (
                        <button className="link" onClick={() => void pull(name)} disabled={!!pulling} aria-label={`Download the model ${name}`}>
                          {pulling === name ? "pulling…" : "pull"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </section>

        <section className="set-group">
          <h4>Features</h4>
          {([
            ["local_ai_enabled", "Local AI reasoning", "Route uncurated questions to the local model."],
            ["local_multi_agent_enabled", "Multi-agent pipeline",
              s.fast_mode_enabled && s.effective_multi_agent_enabled === false
                ? "Suspended while fast mode is on; your setting is kept."
                : "Use the JSON-plan planner with visualization codegen."],
            ["local_web_rag_enabled", "Web RAG enrichment", "Pull in web context for long-tail topics."],
            ["fast_mode_enabled", "Fast mode", "Trade some depth for lower latency."],
          ] as [keyof AppSettings, string, string][]).map(([key, label, hint]) => (
            <label key={key} className="set-check">
              <input
                type="checkbox"
                checked={Boolean(s[key])}
                onChange={(e) => patch({ [key]: e.target.checked } as Partial<AppSettings>)}
              />
              <span>
                <strong>{label}</strong>
                <em>{hint}</em>
              </span>
            </label>
          ))}
        </section>

        <section className="set-group">
          <h4>Media generation</h4>
          <label className="set-check">
            <input
              type="checkbox"
              checked={s.local_media_enabled}
              onChange={(e) => patch({ local_media_enabled: e.target.checked })}
            />
            <span>
              <strong>Enable media generation</strong>
              <em>Diffusion images and generated music (needs a GPU for reasonable speed).</em>
            </span>
          </label>

          <label className="set-row">
            <span>Device</span>
            <select
              value={s.local_media_device}
              onChange={(e) => patch({ local_media_device: e.target.value })}
            >
              {["cpu", "mps", "cuda"].map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="set-row">
            <span>Diffusion model</span>
            <input
              value={s.local_diffusion_model}
              onChange={(e) => patch({ local_diffusion_model: e.target.value })}
              placeholder="stabilityai/sdxl-turbo"
            />
          </label>
          <label className="set-row">
            <span>Diffusion timeout (s)</span>
            <input
              type="number"
              min={1}
              value={s.local_diffusion_timeout_seconds}
              onChange={(e) => patch({ local_diffusion_timeout_seconds: +e.target.value })}
            />
          </label>
          <label className="set-row">
            <span>Music model</span>
            <input
              value={s.local_music_model}
              onChange={(e) => patch({ local_music_model: e.target.value })}
              placeholder="facebook/musicgen-small"
            />
          </label>
          <label className="set-row">
            <span>Music timeout (s)</span>
            <input
              type="number"
              min={1}
              value={s.local_music_timeout_seconds}
              onChange={(e) => patch({ local_music_timeout_seconds: +e.target.value })}
            />
          </label>
          <label className="set-check">
            <input
              type="checkbox"
              checked={s.local_music_fast_mode}
              onChange={(e) => patch({ local_music_fast_mode: e.target.checked })}
            />
            <span><strong>Music fast mode</strong><em>Shorter, quicker clips.</em></span>
          </label>
          <div className="set-actions">
            <button className="btn-ghost" onClick={() => void runTest("diffusion")} disabled={busy}>
              Test diffusion
            </button>
            <button className="btn-ghost" onClick={() => void runTest("music")} disabled={busy}>
              Test music
            </button>
          </div>
        </section>

        <AccessSettings />
        <GuestProfile />

        <section className="set-group" id="set-tuning">
          <h4>Model tuning</h4>
          <TuningPanel />
        </section>

        <section className="set-group">
          <h4>Agents</h4>
          {agents.length === 0 ? (
            <p className="set-hint">No agents reporting.</p>
          ) : (
            <ul className="set-agents">
              {agents.map((a) => (
                <li key={a.id}>
                  <span className={`set-dot set-dot-${a.status}`} aria-hidden="true" />
                  <span className="set-agent-name">{a.name}</span>
                  <span className="set-agent-meta">
                    {a.status}
                    {a.run_count != null ? ` · ${a.run_count} runs` : ""}
                    {a.last_run_ms != null ? ` · ${a.last_run_ms} ms` : ""}
                  </span>
                  {a.last_error && <span className="set-agent-err">{a.last_error}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** Who this browser's data belongs to when not logged in, and how to point
 *  the MCP server (or another tool) at the same profile. */
interface CloudUse { calls: number; input_tokens: number; output_tokens: number }
interface CloudFeature { id: string; label: string; about: string; cloud: boolean; default: boolean; usage: { today: CloudUse; week: CloudUse } }

/**
 * Which features use the paid cloud model; the rest run on the local models.
 * Frequent, light features default to local; the ones where quality matters
 * most (lessons, grading, proofs) default to the cloud. Usage is counted per
 * feature from what the provider reports, so the cost can be steered.
 */
function CloudFeatures({ provider }: { provider: string }) {
  const [features, setFeatures] = useState<CloudFeature[]>([]);
  const [on, setOn] = useState<Set<string>>(new Set());
  const [balanced, setBalanced] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const load = () => fetch("/api/settings/cloud-usage").then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d) return;
    setFeatures(d.features);
    setBalanced(d.balanced);
    setOn(new Set(d.features.filter((f: CloudFeature) => f.cloud).map((f: CloudFeature) => f.id)));
  }).catch(() => {});
  useEffect(() => { void load(); }, []);
  const toggle = (id: string, v: boolean) => setOn((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; });
  async function save(ids: string[]) {
    try {
      await saveSettings({ cloud_features: ids });
      setOn(new Set(ids));
      setNote(`Saved: ${ids.length ? `${provider} for ${ids.length} feature${ids.length === 1 ? "" : "s"}, local models for the rest` : "local models for everything"}.`);
      void load();
    } catch (e) {
      setNote(`Couldn't save: ${(e as Error).message}`);
    }
  }
  const k = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const total = features.reduce((a, f) => a + f.usage.week.calls, 0);
  if (!features.length) return null;
  return (
    <section className="set-group" id="set-routing" aria-labelledby="cloud-h">
      <h4 id="cloud-h">Use {provider} for</h4>
      <p className="set-hint cloud-hint">
        Each feature ticked here uses {provider} (a paid API call each time); the others run on the local models, free.
        If {provider} fails, a ticked feature falls back to the local model.
      </p>
      <div className="cloud-presets" role="group" aria-label="Presets">
        <button className="btn-ghost" onClick={() => void save(balanced)}>Balanced (recommended)</button>
        <button className="btn-ghost" onClick={() => void save(features.map((f) => f.id))}>Everything</button>
        <button className="btn-ghost" onClick={() => void save([])}>Nothing (all local)</button>
      </div>
      <table className="cloud-table">
        <caption className="sr-only">Features, whether each uses {provider}, and its calls and tokens</caption>
        <thead>
          <tr><th scope="col">Feature</th><th scope="col">{provider}</th><th scope="col">Calls today</th><th scope="col">Last 7 days</th></tr>
        </thead>
        <tbody>
          {features.map((f) => (
            <tr key={f.id}>
              <th scope="row"><strong>{f.label}</strong><span className="set-hint cloud-about">{f.about}</span></th>
              <td><input type="checkbox" checked={on.has(f.id)} onChange={(e) => toggle(f.id, e.target.checked)} aria-label={`Use ${provider} for ${f.label}`} /></td>
              <td>{f.usage.today.calls}</td>
              <td title={`${f.usage.week.input_tokens} tokens in, ${f.usage.week.output_tokens} out`}>
                {f.usage.week.calls} calls · {k(f.usage.week.input_tokens + f.usage.week.output_tokens)} tokens
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="set-actions">
        <button className="send" onClick={() => void save([...on])}>Save choices</button>
        <span className="set-hint" role="status">{note || `${total} ${provider} call${total === 1 ? "" : "s"} in the last 7 days.`}</span>
        <a href="#usage" className="link">Usage &amp; cost →</a>
      </div>
      <AskRouting provider={provider} />
    </section>
  );
}

/**
 * Ask by difficulty: keep Ask on the local model but send the questions it
 * gets wrong most (proofs, derivations, university level) to the cloud model.
 * Overrides Ask's tick above while on. The Evaluation page measures the trade.
 */
function AskRouting({ provider }: { provider: string }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => { getSettings().then((s) => setOn(s.ask_routing === "difficulty")).catch(() => {}); }, []);
  async function change(v: boolean) {
    try {
      await saveSettings({ ask_routing: v ? "difficulty" : "off" });
      setOn(v);
      setNote(v ? `Saved: hard questions in Ask now go to ${provider}.` : "Saved: Ask follows the feature choice above.");
    } catch (e) {
      setNote(`Couldn't save: ${(e as Error).message}`);
    }
  }
  if (on === null) return null;
  return (
    <div className="ask-routing">
      <label className="set-check">
        <input type="checkbox" checked={on} onChange={(e) => void change(e.target.checked)} />
        <span>
          <strong>Ask by difficulty</strong>
          <em>
            Ask stays on the local model, but proofs, derivations and university-level questions go to {provider}.
            While on, this replaces Ask&rsquo;s tick above. Compare the two on the <a href="#eval">Evaluation</a> page.
          </em>
        </span>
      </label>
      {note && <span className="set-hint" role="status">{note}</span>}
    </div>
  );
}

function GuestProfile() {
  const [info, setInfo] = useState<{ guest_id?: string | null; logged_in?: boolean } | null>(null);
  useEffect(() => {
    fetch("/api/guest").then((r) => r.json()).then(setInfo).catch(() => setInfo(null));
  }, []);
  if (!info || info.logged_in) return null;
  return (
    <section className="set-group">
      <h4>Your guest profile</h4>
      <p className="set-hint" style={{ margin: "0 0 8px" }}>
        Without logging in, your notebook, lessons and practice belong to this browser. Log in to keep
        them across devices.
      </p>
      {info.guest_id && (
        <p className="set-hint" style={{ margin: 0 }}>
          Guest ID <code>{info.guest_id}</code>. Set <code>EUCLID_GUEST</code> to it so the MCP server
          works in the same profile.
        </p>
      )}
    </section>
  );
}

/** Per-browser access settings: dwell to click, and the read-aloud voice. */
function AccessSettings() {
  const [dwell, setDwellState] = useState(dwellEnabled);
  const [ways, setWays] = useState(() => waysOn());
  const [prof, setProf] = useState(accessProfile);
  useEffect(() => onAccessChange((p) => { setProf(p); setWays(waysOn(p)); setDwellState(dwellEnabled()); }), []);
  const [read, setRead] = useState(() => voice.readPrefs());
  const [voices, setVoices] = useState<Record<string, string>>({});
  useEffect(() => {
    voice.detect().then((s) => setVoices(s.voices)).catch(() => {});
  }, []);
  const saveDwell = (on: boolean, ms: number) => {
    setDwell(on, ms);
    setDwellState({ on, ms });
  };
  const saveRead = (v: string, speed: number) => {
    voice.setReadPrefs(v, speed);
    setRead({ voice: v, speed });
  };
  return (
    <section className="set-group" aria-labelledby="access-h">
      <h4 id="access-h">Accessibility</h4>
      <fieldset className="access-ways">
        <legend>How I use the app <em>(pick any; each turns on the right tools on every page)</em></legend>
        {WAYS.map((w) => (
          <label key={w.id} className="set-check">
            <input type="checkbox" checked={ways.has(w.id)} onChange={(e) => setWay(w.id, e.target.checked)} />
            <span>{w.label}<em> {w.hint}</em></span>
          </label>
        ))}
      </fieldset>
      {prof.scan !== "off" && (
        <p className="access-row">
          <label>
            Switches{" "}
            <select value={prof.scan} onChange={(e) => setAccessProfile({ scan: e.target.value as ScanMode })} aria-label="Switch scanning">
              <option value="auto">One switch (the highlight moves by itself)</option>
              <option value="step">Two switches (Space moves, Enter picks)</option>
            </select>
          </label>
          {prof.scan === "auto" && (
            <label>
              Speed{" "}
              <select value={prof.scanSpeed} onChange={(e) => setAccessProfile({ scanSpeed: Number(e.target.value) })} aria-label="Scanning speed">
                <option value={800}>Fast</option>
                <option value={1500}>Medium</option>
                <option value={2500}>Slow</option>
                <option value={4000}>Very slow</option>
              </select>
            </label>
          )}
          <label className="keypad-check">
            <input type="checkbox" checked={prof.scanSpeak} onChange={(e) => setAccessProfile({ scanSpeak: e.target.checked })} /> Speak while scanning
          </label>
        </p>
      )}
      <label className="set-check">
        <input type="checkbox" checked={dwell.on} onChange={(e) => saveDwell(e.target.checked, dwell.ms)} />
        <span>
          Dwell to click
          <em> Rest the pointer on a button to press it, for eye-gaze, head pointers or a mouse you can move but not click.</em>
        </span>
      </label>
      {dwell.on && (
        <p className="access-row">
          <label>
            Dwell time{" "}
            <select value={dwell.ms} onChange={(e) => saveDwell(true, Number(e.target.value))} aria-label="Dwell time">
              {[600, 900, 1200, 1600, 2000, 3000].map((ms) => <option key={ms} value={ms}>{(ms / 1000).toFixed(1)} s</option>)}
            </select>
          </label>
        </p>
      )}
      <p className="access-row">
        <label>
          Read-aloud voice{" "}
          <select value={read.voice} onChange={(e) => saveRead(e.target.value, read.speed)} aria-label="Read-aloud voice">
            {Object.entries(Object.keys(voices).length ? voices : { warm: "Warm (US)" }).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>
          Speed{" "}
          <select value={read.speed} onChange={(e) => saveRead(read.voice, Number(e.target.value))} aria-label="Read-aloud speed">
            {[0.7, 0.85, 1, 1.15, 1.3].map((v) => <option key={v} value={v}>{v === 1 ? "Normal" : v < 1 ? `Slower (${v}×)` : `Faster (${v}×)`}</option>)}
          </select>
        </label>
        <button className="btn-ghost" onClick={() => void voice.speak("x squared plus three x equals ten. This is how answers will sound.")}>
          Test
        </button>
      </p>
    </section>
  );
}
