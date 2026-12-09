import { useEffect, useState, useSyncExternalStore } from "react";
import Markdown from "./Markdown";
import { announce } from "./announce";
import { languageInfo, useAutoTranslate, useLanguage, useLanguages, type Language } from "./language";
import { panel, translate } from "./translateApi";
import { voice } from "./voice";

/**
 * The translation panel: whatever a 🌐 button (or "Translate selected text")
 * sent here, in the learner's language, with read-aloud in that language.
 * The maths stays as written. Fixed at the bottom right, away from the
 * access dock on the left.
 */
export default function TranslationPanel() {
  const shown = useSyncExternalStore(panel.subscribe, panel.get);
  const [lang, setLang] = useLanguage();
  const [auto, setAuto] = useAutoTranslate();
  const langs = useLanguages();
  const [info, setInfo] = useState<Language | null>(null);
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => { void languageInfo(lang).then(setInfo); }, [lang]);
  useEffect(() => { if (shown) setOpen(true); }, [shown]);
  useEffect(() => {
    if (!shown) return;
    let live = true;
    setBusy(true); setError(""); setOut("");
    translate(shown.text, lang)
      .then((t) => { if (live) { setOut(t); announce(`Translated into ${info?.name ?? lang}.`); } })
      .catch((e) => live && setError((e as Error).message))
      .finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [shown, lang, info?.name]);

  function fromSelection() {
    const t = window.getSelection()?.toString().trim() ?? "";
    if (!t) { announce("Select some text on the page first, then press this again.", true); return; }
    panel.show(t);
  }

  async function listen() {
    if (speaking) { voice.cancel(); setSpeaking(false); return; }
    setSpeaking(true);
    const ok = await voice.speak(out, lang);
    setSpeaking(false);
    if (!ok) announce(`This device has no ${info?.name} voice. Your system's settings can add one.`, true);
  }

  if (lang === "en" && !open) return null;
  if (!open) {
    return (
      <button className="tr-open" onClick={() => setOpen(true)} aria-label={`Open the translation panel (${info?.native ?? ""})`}>
        🌐 {info?.native}
      </button>
    );
  }
  return (
    <section className="tr-panel" aria-labelledby="tr-h">
      <div className="tr-head">
        <h2 id="tr-h">🌐 Translation</h2>
        <label className="sr-only" htmlFor="tr-lang">Language</label>
        <select id="tr-lang" value={lang} onChange={(e) => setLang(e.target.value)}>
          {langs.map((l) => <option key={l.code} value={l.code}>{l.native}{l.native !== l.name ? ` (${l.name})` : ""}</option>)}
        </select>
        <button className="link" onClick={() => { voice.cancel(); setOpen(false); panel.close(); }} aria-label="Close the translation panel">✕</button>
      </div>
      <div className="tr-body" aria-live="polite" aria-busy={busy}>
        {!shown && <p className="set-hint">Press 🌐 beside any text, or select text on the page and press &ldquo;Translate selected text&rdquo;.</p>}
        {busy && <p className="set-hint">Translating into {info?.name}…</p>}
        {error && <p className="status">Couldn&rsquo;t translate: {error}</p>}
        {out && <div lang={info?.bcp47} className="tr-text"><Markdown>{out}</Markdown></div>}
      </div>
      <div className="tr-actions">
        <button className="btn" onMouseDown={(e) => e.preventDefault()} onClick={fromSelection}>Translate selected text</button>
        {out && lang !== "en" && <button className="btn" onClick={() => void listen()}>{speaking ? "⏹ Stop" : `🔊 Listen in ${info?.native}`}</button>}
      </div>
      {lang !== "en" && (
        <label className="tr-auto-toggle">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Show tutor answers and lessons in {info?.native} automatically
        </label>
      )}
      <p className="tr-note">Translated by the app&rsquo;s own model; formulas are kept as written. Check important wording with a teacher.</p>
    </section>
  );
}
