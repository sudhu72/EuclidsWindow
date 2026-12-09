// Two-way voice for the tutor.
//
// Input (speech to text) runs in the app itself: the browser records, the
// app's server transcribes with Whisper (/api/voice/transcribe), so it works
// the same in every browser and needs nothing installed. Recording stops by
// itself after a pause, for learners who can't easily press a button twice.
// The browser's own recognizer is only a fallback if the server's isn't there.
//
// Output (read aloud) is also the app's own: the server synthesizes speech
// with Kokoro (/api/voice/speak), a sentence at a time so it starts quickly,
// in the voice and at the speed the learner picked. The browser's built-in
// voice is only a fallback.

export type VoiceStatus = {
  /** Read-aloud: the app's own voice, or the browser's as a fallback. */
  backend: "app" | "browser" | "none";
  /** The app's read-aloud voices, id -> name. */
  voices: Record<string, string>;
  detail: string;
  /** Speech input: the app's own recognizer, or the browser's as a fallback. */
  input: "app" | "browser" | "none";
};

/** Stop listening this long after speech ends, or if nothing is said at all. */
const SILENCE_MS = 1300;
const NO_SPEECH_MS = 7000;
const MAX_MS = 30000;

class VoiceService {
  private status: VoiceStatus | null = null;
  private browserVoices: SpeechSynthesisVoice[] = [];

  async detect(): Promise<VoiceStatus> {
    let appTts = false;
    let voices: Record<string, string> = {};
    let appStt = false;
    try {
      const r = await fetch("/api/voice/status");
      const d = await r.json();
      appTts = !!d.tts;
      voices = d.tts?.voices ?? {};
      appStt = !!d.stt && !d.stt.error; // ready, or still loading (requests wait for it)
    } catch {
      /* backend down — try browser */
    }
    const hasBrowserTTS = typeof window !== "undefined" && "speechSynthesis" in window;
    const canRecord = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
    const browserSR = typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
    const input: VoiceStatus["input"] = appStt && canRecord ? "app" : browserSR ? "browser" : "none";
    const inputDetail = input === "app" ? "speech recognition built into the app" : input === "browser" ? "the browser's speech recognition" : "no speech input";
    const backend: VoiceStatus["backend"] = appTts ? "app" : hasBrowserTTS ? "browser" : "none";
    this.status = { backend, voices, detail: inputDetail, input };
    if (hasBrowserTTS) this.browserVoices = window.speechSynthesis.getVoices();
    return this.status;
  }

  getStatus(): VoiceStatus | null {
    return this.status;
  }

  /** Each speak() or cancel() starts a new generation; older playback stops. */
  private generation = 0;
  private playing: HTMLAudioElement | null = null;

  cancel() {
    this.generation++;
    this.playing?.pause();
    this.playing = null;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  /** The learner's read-aloud choices, kept per browser. */
  readPrefs(): { voice: string; speed: number } {
    try {
      return { voice: localStorage.getItem("ew.read.voice") || "warm", speed: Number(localStorage.getItem("ew.read.speed")) || 1 };
    } catch {
      return { voice: "warm", speed: 1 };
    }
  }

  setReadPrefs(voice: string, speed: number) {
    try {
      localStorage.setItem("ew.read.voice", voice);
      localStorage.setItem("ew.read.speed", String(speed));
    } catch { /* this visit only */ }
  }

  // ---- TTS ----
  /**
   * Read `text` aloud. In a language other than English, the app's voice is
   * used where it has one for that language, else the browser's. Resolves
   * false when nothing on this device can speak the language.
   */
  async speak(text: string, lang = "en"): Promise<boolean> {
    const clean = text.trim().slice(0, 4000);
    if (!clean) return true;
    this.cancel();
    const gen = this.generation;
    if (!this.status) await this.detect();
    let tag = "en-US";
    if (lang !== "en") {
      const { languageInfo } = await import("./language");
      const info = await languageInfo(lang);
      tag = info.bcp47;
      if (info.voice !== "app" || this.status?.backend !== "app") return this.speakBrowser(clean, tag);
    }
    if (this.status?.backend === "app") {
      // Sentence by sentence: the first starts playing while the next is made.
      const parts = splitSentences(clean);
      const { voice, speed } = this.readPrefs();
      const fetchPart = (t: string) =>
        fetch("/api/voice/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: t, voice, speed, lang }),
        }).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))));
      let next: Promise<Blob> | null = fetchPart(parts[0]);
      for (let i = 0; i < parts.length; i++) {
        let blob: Blob;
        try {
          blob = await next!;
        } catch {
          if (gen === this.generation) return this.speakBrowser(parts.slice(i).join(" "), tag); // app voice failed: carry on in the browser's
          return true;
        }
        if (gen !== this.generation) return true;
        next = i + 1 < parts.length ? fetchPart(parts[i + 1]) : null;
        next?.catch(() => {}); // handled when awaited
        await this.playBlob(blob, gen);
        if (gen !== this.generation) return true;
      }
      return true;
    }
    return this.speakBrowser(clean, tag);
  }

  private playBlob(blob: Blob, gen: number): Promise<void> {
    return new Promise((resolve) => {
      if (gen !== this.generation) return resolve();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      this.playing = audio;
      const done = () => {
        URL.revokeObjectURL(url);
        if (this.playing === audio) this.playing = null;
        resolve();
      };
      audio.onended = done;
      audio.onerror = done;
      audio.onpause = done; // cancel() pauses
      void audio.play().catch(done);
    });
  }

  private speakBrowser(text: string, tag = "en-US"): Promise<boolean> {
    return new Promise((resolve) => {
      if (!("speechSynthesis" in window)) return resolve(false);
      const all = this.browserVoices.length ? this.browserVoices : window.speechSynthesis.getVoices();
      const best = pickNaturalVoice(all, tag);
      // No voice for the language: say so rather than read it in an English voice.
      if (!best && !tag.startsWith("en")) return resolve(false);
      const u = new SpeechSynthesisUtterance(text);
      u.lang = tag;
      u.rate = 1.0;
      u.pitch = 1.0;
      if (best) u.voice = best;
      u.onend = () => resolve(true);
      u.onerror = () => resolve(true);
      window.speechSynthesis.speak(u);
    });
  }

  // ---- STT (push-to-talk). Returns a stop() function. ----
  async startDictation(
    onResult: (text: string) => void,
    onState: (listening: boolean) => void,
    onError?: (message: string) => void
  ): Promise<() => void> {
    if (!this.status) await this.detect();
    if (this.status?.input === "app") {
      try {
        return await this.dictateApp(onResult, onState, onError);
      } catch (e) {
        // No microphone permission, or no recorder: say so rather than fail silently.
        onState(false);
        onError?.(`Couldn't use the microphone: ${(e as Error).message}`);
        return () => {};
      }
    }
    return this.dictateBrowser(onResult, onState);
  }

  /** Record, stop by itself after a pause, transcribe on the app's server. */
  private async dictateApp(
    onResult: (t: string) => void,
    onState: (l: boolean) => void,
    onError?: (m: string) => void
  ): Promise<() => void> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

    // Silence detection: a running loudness check ends the recording once the
    // speaker pauses, so no second press is needed.
    const ctx = new AudioContext();
    // Some browsers start the context suspended; a suspended analyser reads
    // silence, which would end the recording early.
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const started = performance.now();
    let heard = false;
    let lastSound = started;
    const tick = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      const now = performance.now();
      if (rms > 0.02) { heard = true; lastSound = now; }
      if ((heard && now - lastSound > SILENCE_MS) || (!heard && now - started > NO_SPEECH_MS) || now - started > MAX_MS) stop();
    }, 100);

    function stop() {
      window.clearInterval(tick);
      if (rec.state !== "inactive") rec.stop();
    }
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      onState(false);
      // Send whatever was recorded, even if the loudness check heard nothing
      // (a quiet voice, or an analyser that couldn't run): the server's own
      // silence filter decides, and the learner hears "didn't catch that"
      // instead of nothing at all.
      if (!chunks.length) {
        onError?.("Nothing was recorded. Check that the microphone is allowed for this page.");
        return;
      }
      const type = rec.mimeType || "audio/webm";
      const fd = new FormData();
      fd.append("audio", new Blob(chunks, { type }), type.includes("mp4") ? "speech.mp4" : type.includes("ogg") ? "speech.ogg" : "speech.webm");
      try {
        const r = await fetch("/api/voice/transcribe", { method: "POST", body: fd });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.detail || `HTTP ${r.status}`);
        if (d.text) onResult(d.text);
        else onError?.("Didn't catch that. Try again a little closer to the microphone.");
      } catch (e) {
        onError?.(`Speech recognition failed: ${(e as Error).message}`);
      }
    };
    rec.start();
    onState(true);
    return stop;
  }

  private dictateBrowser(
    onResult: (t: string) => void,
    onState: (l: boolean) => void
  ): () => void {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      onState(false);
      return () => {};
    }
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => onResult(e.results[0][0].transcript);
    rec.onend = () => onState(false);
    rec.onerror = () => onState(false);
    rec.start();
    onState(true);
    return () => rec.stop();
  }
}

/** The most natural English voice the browser has (fallback only). */
function pickNaturalVoice(voices: SpeechSynthesisVoice[], tag = "en-US"): SpeechSynthesisVoice | undefined {
  const base = tag.split("-")[0].toLowerCase();
  const mine = voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(base));
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|neural|premium|enhanced|siri/i.test(v.name) ? 4 : 0) + (/google/i.test(v.name) ? 2 : 0) + (v.lang === tag ? 1 : 0);
  return mine.sort((a, b) => score(b) - score(a))[0];
}

/** Read-aloud chunks: whole sentences, merged up to a few hundred characters. */
function splitSentences(text: string): string[] {
  const sentences = text.replace(/\s+/g, " ").match(/[^.!?।。！？\n]+[.!?।。！？]*\s*/g) ?? [text];
  const out: string[] = [];
  for (const s of sentences) {
    const last = out[out.length - 1];
    // The first sentence goes alone so speech starts at once; after that,
    // a few sentences per request keep the voice's intonation flowing.
    if (last && out.length > 1 && last.length + s.length < 450) out[out.length - 1] = last + s;
    else out.push(s);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

export const voice = new VoiceService();
