import { useEffect, useState } from "react";
import Markdown from "./Markdown";
import { languageInfo, useAutoTranslate, useLanguage, type Language } from "./language";
import { translate } from "./translateApi";

/**
 * Markdown that appears in the learner's language: for tutor answers and
 * lessons. With a language other than English chosen and automatic
 * translation on, the finished text is translated (maths kept as written)
 * and shown instead, with a switch back to the English. While `final` is
 * false (an answer still streaming in) the English shows, so nothing is
 * translated half-written.
 */
export default function TMarkdown({ children, final = true }: { children: string; final?: boolean }) {
  const [lang] = useLanguage();
  const [auto] = useAutoTranslate();
  const [info, setInfo] = useState<Language | null>(null);
  const [out, setOut] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [original, setOriginal] = useState(false);
  const on = lang !== "en" && auto;

  useEffect(() => { void languageInfo(lang).then(setInfo); }, [lang]);
  useEffect(() => {
    setOut(null);
    setError("");
    if (!on || !final || !children.trim()) return;
    let live = true;
    translate(children, lang)
      .then((t) => { if (live) setOut(t); })
      .catch((e) => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [children, lang, on, final]);

  if (!on) return <Markdown>{children}</Markdown>;
  const showing = out !== null && !original;
  return (
    <div className="tr-auto">
      {showing ? <div lang={info?.bcp47}><Markdown>{out!}</Markdown></div> : <div lang="en"><Markdown>{children}</Markdown></div>}
      {final && children.trim() && (
        <p className="tr-auto-bar">
          {out !== null ? (
            <button type="button" className="link" onClick={() => setOriginal(!original)}>
              {original ? `🌐 Show in ${info?.native ?? ""}` : "Show the English"}
            </button>
          ) : error ? (
            <span>Couldn&rsquo;t translate ({error}); showing the English.</span>
          ) : (
            <span aria-live="polite">🌐 Translating into {info?.native}…</span>
          )}
        </p>
      )}
    </div>
  );
}
