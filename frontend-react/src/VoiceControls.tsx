// Shared voice-input/voice-output buttons, built on the voice service in
// ./voice (Voicebox when running locally, browser Web Speech API otherwise —
// works with zero install). Drop a MicButton next to any text input and a
// SpeakButton next to any generated text to give it voice I/O.
import { useEffect, useRef, useState } from "react";
import { voice, type VoiceStatus } from "./voice";
import { announce } from "./announce";
import { getLanguage, languageInfo, useLanguage } from "./language";
import { panel, translate } from "./translateApi";

/**
 * Read text aloud in the learner's language: translated first when that
 * isn't English. Says so (rather than reading it in the wrong voice) when
 * this device has no voice for the language.
 */
export async function speakInLanguage(text: string, lang = getLanguage()): Promise<void> {
  if (lang === "en") { await voice.speak(text); return; }
  const info = await languageInfo(lang);
  let said: string;
  try {
    said = await translate(text, lang);
  } catch (e) {
    announce(`Couldn't translate into ${info.name}: ${(e as Error).message}. Reading it in English.`, true);
    await voice.speak(text);
    return;
  }
  const ok = await voice.speak(said, lang);
  if (!ok) {
    announce(`This device has no ${info.name} voice, so the translation is shown instead.`, true);
    panel.show(text);
  }
}

export function MicButton({
  onDictate,
  onListening,
  disabled,
}: {
  /** Called with the transcribed text once dictation ends. */
  onDictate: (text: string) => void;
  /** Optional: told whenever listening starts/stops, for a "Listening…" placeholder etc. */
  onListening?: (listening: boolean) => void;
  disabled?: boolean;
}) {
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const stopDictation = useRef<(() => void) | null>(null);

  useEffect(() => {
    voice.detect().then(setStatus);
  }, []);

  function setListeningBoth(l: boolean) {
    setListening(l);
    onListening?.(l);
  }

  async function toggle() {
    if (listening) {
      stopDictation.current?.();
      return;
    }
    stopDictation.current = await voice.startDictation(onDictate, setListeningBoth, (m) => announce(m, true));
  }

  return (
    <button
      type="button"
      className={`icon ${listening ? "on" : ""}`}
      title={listening ? "Listening… stops by itself when you pause" : `Voice input (${status?.detail ?? "detecting…"})`}
      aria-label="Dictate with your voice"
      onClick={() => void toggle()}
      disabled={disabled}
    >
      {listening ? "⏹" : "🎤"}
    </button>
  );
}

export function SpeakButton({ text, disabled }: { text: string; disabled?: boolean }) {
  const [speaking, setSpeaking] = useState(false);
  const [lang] = useLanguage();
  const [native, setNative] = useState("");
  useEffect(() => { void languageInfo(lang).then((l) => setNative(l.code === "en" ? "" : l.native)); }, [lang]);

  async function toggle() {
    if (speaking) {
      voice.cancel();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    if (native) announce(`Translating and reading in ${native}…`);
    try { await speakInLanguage(text, lang); } finally { setSpeaking(false); }
  }

  const label = native ? `Read this aloud in ${native}` : "Read this aloud";
  return (
    <>
      <button
        type="button"
        className={`icon ${speaking ? "on" : ""}`}
        title={label}
        aria-label={label}
        onClick={() => void toggle()}
        disabled={disabled || !text.trim()}
      >
        {speaking ? "⏹" : "🔊"}
      </button>
      {native && <TranslateButton text={text} native={native} disabled={disabled} />}
    </>
  );
}

/** Show this text in the learner's language, in the translation panel. */
export function TranslateButton({ text, native, disabled }: { text: string; native: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="icon"
      title={`Show this in ${native}`}
      aria-label={`Show this in ${native}`}
      onClick={() => panel.show(text)}
      disabled={disabled || !text.trim()}
    >
      🌐
    </button>
  );
}
