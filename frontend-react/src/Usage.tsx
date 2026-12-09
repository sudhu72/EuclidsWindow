import { useCallback, useEffect, useState } from "react";
import { announce } from "./announce";

interface Tally { calls: number; input_tokens: number; output_tokens: number; cost: number; unpriced: string[]; cloud_calls: number; local_calls: number }
interface Price { input: number; output: number; provider?: string; source?: string; as_of?: string }
interface Report {
  currency: string;
  today: Tally; week: Tally;
  period: Tally & { days: number };
  month: Tally & { projected_cost: number; days_so_far: number; days_in_month: number };
  daily: (Tally & { day: string })[];
  by_feature: (Tally & { id: string; label: string })[];
  by_model: (Tally & { model: string; local: boolean; price: Price | null })[];
  prices: Record<string, Price>;
}

const usd = (n: number) => (n === 0 ? "$0" : n < 0.01 ? "<$0.01" : `$${n.toFixed(n < 10 ? 2 : 0)}`);
const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const PROVIDER: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Google Gemini", xai: "xAI Grok" };

/**
 * Usage & cost: every model call the app makes, the tokens it used and what
 * that costs, for the cloud providers (Anthropic, OpenAI, Gemini, Grok) and the
 * local models (free, but counted, since they are the machine's load). Costs
 * are estimates from a price table whose source and date are shown, and which
 * can be edited, since prices change.
 */
export default function Usage() {
  const [days, setDays] = useState(30);
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    fetch(`/api/usage?days=${days}`)
      .then(async (res) => { if (!res.ok) throw new Error(res.status === 403 || res.status === 401 ? "Only an administrator can see usage and cost." : `HTTP ${res.status}`); return res.json(); })
      .then((d: Report) => { setR(d); setError(""); })
      .catch((e) => setError((e as Error).message));
  }, [days]);
  useEffect(load, [load]);

  if (error) return <div className="lesson"><div className="lesson-body"><h2 className="about-title">Usage &amp; cost</h2><p className="status">{error}</p></div></div>;
  if (!r) return <div className="lesson"><div className="lesson-body"><p className="status">Adding up usage…</p></div></div>;
  const maxDay = Math.max(0.0001, ...r.daily.map((d) => d.cost));
  const unpriced = [...new Set([...r.period.unpriced, ...r.month.unpriced])];
  return (
    <div className="lesson usage">
      <div className="lesson-bar">
        <strong style={{ flex: 1 }}>Usage &amp; cost</strong>
        <label className="set-hint">Period{" "}
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 30, 90].map((n) => <option key={n} value={n}>last {n} days</option>)}
          </select>
        </label>
        <button className="btn" onClick={load}>Refresh</button>
      </div>
      <div className="lesson-body">
        <p className="dsub">
          What it costs to run the app: every call to a cloud model (Anthropic, OpenAI, Gemini, Grok) with the tokens
          it used and an estimated cost, and the local models&rsquo; calls, which cost nothing per call but are the
          machine&rsquo;s work. Which features may use a cloud model is chosen in <a href="#settings">Settings</a>.
        </p>

        <div className="usage-cards">
          <Card title="Today" t={r.today} />
          <Card title="Last 7 days" t={r.week} />
          <Card title={`This month (${r.month.days_so_far} of ${r.month.days_in_month} days)`} t={r.month}
                extra={<span>Projected for the month: <strong>{usd(r.month.projected_cost)}</strong></span>} />
        </div>

        {unpriced.length > 0 && (
          <p className="usage-warn" role="note">
            ⚠ No price set for {unpriced.join(", ")}: {unpriced.length === 1 ? "its" : "their"} calls are counted
            but not costed, so the totals are too low. Set a price below.
          </p>
        )}

        <section aria-labelledby="usage-daily-h">
          <h3 id="usage-daily-h">Cost per day</h3>
          <ol className="usage-bars" aria-label={`Estimated cost per day, last ${r.period.days} days`}>
            {r.daily.map((d) => (
              <li key={d.day} title={`${d.day}: ${usd(d.cost)}, ${d.cloud_calls} cloud and ${d.local_calls} local calls`}>
                <span className="usage-bar" style={{ height: `${Math.max(d.cost > 0 ? 4 : 1, (d.cost / maxDay) * 100)}%` }} />
                <span className="sr-only">{d.day}: {usd(d.cost)}, {d.cloud_calls} cloud calls</span>
              </li>
            ))}
          </ol>
          <p className="set-hint usage-axis"><span>{r.daily[0]?.day}</span><span>highest day {usd(maxDay === 0.0001 ? 0 : maxDay)}</span><span>{r.daily[r.daily.length - 1]?.day}</span></p>
        </section>

        <section aria-labelledby="usage-feat-h">
          <h3 id="usage-feat-h">By feature, last {r.period.days} days</h3>
          <table className="usage-table">
            <thead><tr><th scope="col">Feature</th><th scope="col">Cloud calls</th><th scope="col">Local calls</th><th scope="col">Tokens in</th><th scope="col">Tokens out</th><th scope="col">Est. cost</th></tr></thead>
            <tbody>
              {r.by_feature.length === 0 && <tr><td colSpan={6} className="set-hint">No model calls yet in this period.</td></tr>}
              {r.by_feature.map((f) => (
                <tr key={f.id}><th scope="row">{f.label}</th><td>{f.cloud_calls}</td><td>{f.local_calls}</td><td>{tok(f.input_tokens)}</td><td>{tok(f.output_tokens)}</td><td>{usd(f.cost)}{f.unpriced.length ? " +?" : ""}</td></tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="usage-model-h">
          <h3 id="usage-model-h">By model, last {r.period.days} days</h3>
          <table className="usage-table">
            <thead><tr><th scope="col">Model</th><th scope="col">Calls</th><th scope="col">Tokens in</th><th scope="col">Tokens out</th><th scope="col">Price (per million in / out)</th><th scope="col">Est. cost</th></tr></thead>
            <tbody>
              {r.by_model.length === 0 && <tr><td colSpan={6} className="set-hint">No model calls yet in this period.</td></tr>}
              {r.by_model.map((m) => (
                <tr key={m.model}>
                  <th scope="row">{m.local ? `${m.model.slice(6)} (local)` : m.model}</th>
                  <td>{m.calls}</td><td>{tok(m.input_tokens)}</td><td>{tok(m.output_tokens)}</td>
                  <td>{m.local ? "free (this machine)" : m.price ? `$${m.price.input} / $${m.price.output}` : <strong>not set</strong>}</td>
                  <td>{m.local ? "$0" : m.price ? usd(m.cost) : "?"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <Prices prices={r.prices} missing={unpriced} onSaved={load} />
        <p className="set-hint usage-note">
          Estimates: standard prices only, so prompt caching or batch discounts would make the real bill lower, and
          long-prompt surcharges higher. Your provider&rsquo;s billing page is the authority.
        </p>
      </div>
    </div>
  );
}

function Card({ title, t, extra }: { title: string; t: Tally; extra?: React.ReactNode }) {
  return (
    <div className="usage-card">
      <h3>{title}</h3>
      <p className="usage-cost">{usd(t.cost)}{t.unpriced.length ? <span className="set-hint"> + unpriced</span> : null}</p>
      <p className="set-hint">{t.cloud_calls} cloud call{t.cloud_calls === 1 ? "" : "s"} · {t.local_calls} local · {tok(t.input_tokens)} tokens in, {tok(t.output_tokens)} out</p>
      {extra && <p className="set-hint">{extra}</p>}
    </div>
  );
}

/** The price table: every price with its source and date; edit one, or add a model. */
function Prices({ prices, missing, onSaved }: { prices: Record<string, Price>; missing: string[]; onSaved: () => void }) {
  const [model, setModel] = useState(missing.find((m) => !m.includes(" ")) ?? "");
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => { if (!model && missing.length) setModel(missing.find((m) => !m.includes(" ")) ?? ""); }, [missing, model]);
  function pick(m: string) {
    setModel(m);
    setInput(String(prices[m]?.input ?? ""));
    setOutput(String(prices[m]?.output ?? ""));
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/usage/prices", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: model.trim(), input: Number(input), output: Number(output), provider: prices[model.trim()]?.provider ?? "" }),
    });
    if (!res.ok) { setMsg(`Couldn't save (HTTP ${res.status}).`); return; }
    setMsg(`Saved the price for ${model.trim()}.`);
    announce(`Saved the price for ${model.trim()}.`);
    onSaved();
  }
  const rows = Object.entries(prices).sort(([, a], [, b]) => (a.provider ?? "").localeCompare(b.provider ?? ""));
  return (
    <section aria-labelledby="usage-price-h">
      <h3 id="usage-price-h">Prices</h3>
      <table className="usage-table">
        <thead><tr><th scope="col">Model</th><th scope="col">Provider</th><th scope="col">US$ per million tokens in / out</th><th scope="col">Source</th><th scope="col"><span className="sr-only">Edit</span></th></tr></thead>
        <tbody>
          {rows.map(([m, p]) => (
            <tr key={m}>
              <th scope="row">{m}</th><td>{PROVIDER[p.provider ?? ""] ?? p.provider ?? ""}</td>
              <td>${p.input} / ${p.output}</td>
              <td className="usage-src">{p.source}{p.as_of ? `, ${p.as_of}` : ""}</td>
              <td><button className="link" onClick={() => pick(m)} aria-label={`Edit the price for ${m}`}>edit</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="usage-price-form" onSubmit={(e) => void save(e)}>
        <label>Model <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. gpt-6.2-astra" required /></label>
        <label>$ per million in <input value={input} onChange={(e) => setInput(e.target.value)} inputMode="decimal" required pattern="[0-9]*[.]?[0-9]+" /></label>
        <label>$ per million out <input value={output} onChange={(e) => setOutput(e.target.value)} inputMode="decimal" required pattern="[0-9]*[.]?[0-9]+" /></label>
        <button className="send" type="submit">Save price</button>
        {msg && <span className="set-hint" role="status">{msg}</span>}
      </form>
    </section>
  );
}
