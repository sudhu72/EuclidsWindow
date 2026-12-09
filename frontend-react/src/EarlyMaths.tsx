import { useEffect, useRef, useState } from "react";
import { ACTIVITIES, type Activity, type Pic, type Question } from "./earlyActivities";
import { SpeakButton } from "./VoiceControls";
import { accessProfile } from "./access";
import { announce } from "./announce";
import { voice } from "./voice";
import { authHeaders } from "./auth";

/**
 * Early maths, K–5: hands-on picture questions with big answer buttons, so
 * a young learner can play by touch, mouse, keyboard, switch or eye gaze.
 * Every picture is also described in words and can be read aloud; a wrong
 * answer gets the explanation and another try. Answers feed the map on Today.
 */
export default function EarlyMaths({ start }: { start?: string | null }) {
  const startAct = ACTIVITIES.find((a) => a.id === start) ?? null;
  const [band, setBand] = useState<"K–2" | "3–5">(startAct?.band ?? "K–2");
  const [act, setAct] = useState<Activity | null>(startAct);
  const [q, setQ] = useState<Question | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const [tries, setTries] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);

  function next(a: Activity | null = act) {
    if (!a) return;
    const nq = a.make();
    setQ(nq);
    setPicked(null);
    setTries(0);
    const p = accessProfile();
    if (p.listen || p.voice) { voice.cancel(); void voice.speak(`${nq.prompt} ${nq.described}`); }
    window.setTimeout(() => cardRef.current?.focus(), 0);
  }
  function choose(c: string) {
    if (!q || picked === q.answer) return;
    setPicked(c);
    const ok = c === q.answer;
    setTries((t) => t + 1);
    if (ok) setStreak((s) => s + 1); else setStreak(0);
    const msg = ok ? `Yes! ${q.explain}` : `Not quite. ${q.explain} Try again.`;
    announce(msg);
    if (accessProfile().listen || accessProfile().voice) { voice.cancel(); void voice.speak(msg); }
    if (tries === 0) {
      void fetch("/api/early/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ skill: q.skill, correct: ok }),
      }).catch(() => {});
    }
  }
  useEffect(() => { if (act) next(act); }, [act]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!act) {
    return (
      <div className="lesson">
        <div className="lesson-bar">
          <strong style={{ flex: 1 }}>Early maths</strong>
          <div className="pr-mode" role="group" aria-label="Grade band">
            {(["K–2", "3–5"] as const).map((b) => (
              <button key={b} className={band === b ? "on" : ""} aria-pressed={band === b} onClick={() => setBand(b)}>Grades {b}</button>
            ))}
          </div>
        </div>
        <div className="lesson-body">
          <p className="dsub">Pick a game. Every question has a picture, big answer buttons, and can be read aloud.</p>
          <div className="em-grid">
            {ACTIVITIES.filter((a) => a.band === band).map((a) => (
              <button key={a.id} className="em-card" onClick={() => setAct(a)}>
                <span className="em-icon" aria-hidden="true">{a.icon}</span>
                <strong>{a.title}</strong>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const solved = picked === q?.answer;
  return (
    <div className="lesson">
      <div className="lesson-bar">
        <button className="btn" onClick={() => setAct(null)}>← All games</button>
        <strong style={{ flex: 1 }}>{act.icon} {act.title}</strong>
        <span className="em-streak" aria-live="polite">⭐ {streak} in a row</span>
      </div>
      {q && (
        <div className="lesson-body em-play">
          <div className="em-q" ref={cardRef} tabIndex={-1} aria-label={`${q.prompt} ${q.described}`}>
            <h3>{q.prompt}</h3>
            <div className="em-pic" role="img" aria-label={q.described}><Picture pic={q.pic} /></div>
            <p className="em-desc">{q.described}</p>
            <SpeakButton text={`${q.prompt} ${q.described}`} />
          </div>
          <div className="em-choices" role="group" aria-label="Answers">
            {q.choices.map((c) => (
              <button key={c} className={`em-choice ${picked === c ? (c === q.answer ? "right" : "wrong") : ""}`}
                      onClick={() => choose(c)} disabled={solved && c !== q.answer} aria-pressed={picked === c}>
                {c}
              </button>
            ))}
          </div>
          {picked && (
            <div className={`em-feedback ${solved ? "ok" : "no"}`} role="status">
              {solved ? "🎉 Yes! " : "🤔 Not quite. "}{q.explain}{!solved && " Try another answer."}
            </div>
          )}
          {solved && <button className="send em-next" onClick={() => next()} autoFocus>Next question →</button>}
        </div>
      )}
    </div>
  );
}

/** The picture for a question, drawn in SVG (described in words beside it). */
function Picture({ pic }: { pic: Pic }) {
  switch (pic.kind) {
    case "text":
      return <div className="em-text">{pic.text}</div>;
    case "dots":
      return (
        <div className="em-dots">
          {pic.groups.map((g, i) => <div key={i}>{Array.from({ length: g }, (_, j) => <span key={j}>{pic.emoji ?? "●"}</span>)}</div>)}
        </div>
      );
    case "tenframes":
      return <div className="em-frames">{[pic.a, pic.b].map((n, f) => <TenFrame key={f} n={n} color={f ? "#2563eb" : "#dc2626"} />)}</div>;
    case "blocks":
      return (
        <svg viewBox="0 0 360 120" className="em-svg">
          {Array.from({ length: pic.hundreds }, (_, i) => <rect key={`h${i}`} x={6 + i * 58} y={10} width={50} height={50} fill="#fde68a" stroke="#b45309" />)}
          {Array.from({ length: pic.tens }, (_, i) => <rect key={`t${i}`} x={6 + pic.hundreds * 58 + i * 14} y={10} width={10} height={100} fill="#93c5fd" stroke="#1d4ed8" />)}
          {Array.from({ length: pic.ones }, (_, i) => <rect key={`o${i}`} x={14 + pic.hundreds * 58 + pic.tens * 14 + (i % 3) * 14} y={70 + Math.floor(i / 3) * 14} width={10} height={10} fill="#86efac" stroke="#15803d" />)}
        </svg>
      );
    case "clock": {
      const ha = ((pic.h % 12) + pic.m / 60) * 30 - 90, ma = pic.m * 6 - 90, rad = Math.PI / 180;
      return (
        <svg viewBox="0 0 200 200" className="em-svg em-clock">
          <circle cx={100} cy={100} r={90} fill="#fff" stroke="#1c1917" strokeWidth={4} />
          {Array.from({ length: 12 }, (_, i) => <text key={i} x={100 + 72 * Math.cos(((i + 1) * 30 - 90) * rad)} y={106 + 72 * Math.sin(((i + 1) * 30 - 90) * rad)} textAnchor="middle" fontSize={18} fontWeight={600}>{i + 1}</text>)}
          <line x1={100} y1={100} x2={100 + 45 * Math.cos(ha * rad)} y2={100 + 45 * Math.sin(ha * rad)} stroke="#1c1917" strokeWidth={7} strokeLinecap="round" />
          <line x1={100} y1={100} x2={100 + 70 * Math.cos(ma * rad)} y2={100 + 70 * Math.sin(ma * rad)} stroke="#2563eb" strokeWidth={4} strokeLinecap="round" />
          <circle cx={100} cy={100} r={5} />
        </svg>
      );
    }
    case "coins":
      return (
        <div className="em-coins">
          {pic.coins.map((c, i) => <span key={i} className={`em-coin c${c}`}>{c}¢</span>)}
        </div>
      );
    case "shape": {
      const pts = Array.from({ length: pic.sides }, (_, i) => {
        const a = (2 * Math.PI * i) / pic.sides - Math.PI / 2 + (pic.sides === 4 ? Math.PI / 4 : 0);
        return `${100 + 70 * Math.cos(a)},${100 + 70 * Math.sin(a)}`;
      });
      return <svg viewBox="0 0 200 200" className="em-svg"><polygon points={pts.join(" ")} fill="#c4b5fd" stroke="#5b21b6" strokeWidth={4} /></svg>;
    }
    case "ruler":
      return (
        <svg viewBox="0 0 400 90" className="em-svg">
          <rect x={10} y={10} width={30 * pic.length} height={18} rx={4} fill="#fbbf24" stroke="#92400e" />
          <polygon points={`${10 + 30 * pic.length},10 ${22 + 30 * pic.length},19 ${10 + 30 * pic.length},28`} fill="#fde68a" stroke="#92400e" />
          <rect x={10} y={40} width={372} height={40} fill="#fef9c3" stroke="#a16207" />
          {Array.from({ length: 13 }, (_, i) => <g key={i}><line x1={10 + 30 * i} y1={40} x2={10 + 30 * i} y2={58} stroke="#1c1917" /><text x={10 + 30 * i} y={74} fontSize={12} textAnchor="middle">{i}</text></g>)}
        </svg>
      );
    case "fraction":
      if (pic.style === "pie") {
        return (
          <svg viewBox="0 0 200 200" className="em-svg">
            {Array.from({ length: pic.parts }, (_, i) => {
              const a0 = (2 * Math.PI * i) / pic.parts - Math.PI / 2, a1 = (2 * Math.PI * (i + 1)) / pic.parts - Math.PI / 2;
              const big = a1 - a0 > Math.PI ? 1 : 0;
              return <path key={i} d={`M100,100 L${100 + 80 * Math.cos(a0)},${100 + 80 * Math.sin(a0)} A80,80 0 ${big} 1 ${100 + 80 * Math.cos(a1)},${100 + 80 * Math.sin(a1)} Z`}
                           fill={i < pic.shaded ? "#f97316" : "#fff"} stroke="#1c1917" strokeWidth={2} />;
            })}
          </svg>
        );
      }
      return <Bar parts={pic.parts} shaded={pic.shaded} />;
    case "fractions2":
      return <Bar parts={pic.a[1]} shaded={pic.a[0]} />;
    case "array":
      return (
        <svg viewBox={`0 0 ${pic.cols * 30 + 10} ${pic.rows * 30 + 10}`} className="em-svg em-array">
          {Array.from({ length: pic.rows * pic.cols }, (_, i) => <circle key={i} cx={20 + (i % pic.cols) * 30} cy={20 + Math.floor(i / pic.cols) * 30} r={10} fill="#3b82f6" />)}
        </svg>
      );
    case "rect":
      return (
        <svg viewBox={`0 0 ${pic.w * 30 + 20} ${pic.h * 30 + 20}`} className="em-svg">
          {Array.from({ length: pic.w * pic.h }, (_, i) => <rect key={i} x={10 + (i % pic.w) * 30} y={10 + Math.floor(i / pic.w) * 30} width={30} height={30} fill="#bbf7d0" stroke="#15803d" />)}
          <rect x={10} y={10} width={pic.w * 30} height={pic.h * 30} fill="none" stroke="#14532d" strokeWidth={4} />
        </svg>
      );
    case "numberline": {
      const span = pic.to - pic.from || 1, X = (v: number) => 20 + ((v - pic.from) / span) * 360;
      const ticks = Math.round(span / pic.step);
      return (
        <svg viewBox="0 0 400 80" className="em-svg">
          <line x1={20} y1={40} x2={380} y2={40} stroke="#1c1917" strokeWidth={2} />
          {Array.from({ length: ticks + 1 }, (_, i) => { const v = pic.from + i * pic.step; const major = i === 0 || i === ticks || i % 5 === 0;
            return <g key={i}><line x1={X(v)} y1={major ? 30 : 34} x2={X(v)} y2={major ? 50 : 46} stroke="#1c1917" />{major && <text x={X(v)} y={68} fontSize={13} textAnchor="middle">{v}</text>}</g>; })}
          <circle cx={X(pic.mark)} cy={40} r={7} fill="#dc2626" />
        </svg>
      );
    }
    case "hundredths":
      return (
        <svg viewBox="0 0 210 210" className="em-svg">
          {Array.from({ length: 100 }, (_, i) => <rect key={i} x={5 + Math.floor(i / 10) * 20} y={5 + (i % 10) * 20} width={20} height={20} fill={i < pic.shaded ? "#a78bfa" : "#fff"} stroke="#6d28d9" strokeWidth={0.8} />)}
        </svg>
      );
    case "cubes": {
      const s = 22, dx = 11, dy = 9, cubes = [];
      for (let z = 0; z < pic.h; z++) for (let y = pic.w - 1; y >= 0; y--) for (let x = 0; x < pic.l; x++) {
        const px = 20 + x * s + y * dx, py = 30 + (pic.h - 1 - z) * s + (pic.w - 1 - y) * dy;
        cubes.push(<g key={`${x}${y}${z}`}><polygon points={`${px},${py} ${px + s},${py} ${px + s + dx},${py - dy} ${px + dx},${py - dy}`} fill="#fde68a" stroke="#92400e" />
          <rect x={px} y={py} width={s} height={s} fill="#fbbf24" stroke="#92400e" />
          <polygon points={`${px + s},${py} ${px + s + dx},${py - dy} ${px + s + dx},${py + s - dy} ${px + s},${py + s}`} fill="#f59e0b" stroke="#92400e" /></g>);
      }
      return <svg viewBox={`0 0 ${40 + pic.l * s + pic.w * dx} ${40 + pic.h * s + pic.w * dy}`} className="em-svg">{cubes}</svg>;
    }
  }
}

function TenFrame({ n, color }: { n: number; color: string }) {
  return (
    <svg viewBox="0 0 170 72" className="em-svg em-frame">
      {Array.from({ length: 10 }, (_, i) => (
        <g key={i}>
          <rect x={5 + (i % 5) * 32} y={4 + Math.floor(i / 5) * 32} width={32} height={32} fill="#fff" stroke="#1c1917" />
          {i < n && <circle cx={21 + (i % 5) * 32} cy={20 + Math.floor(i / 5) * 32} r={11} fill={color} />}
        </g>
      ))}
    </svg>
  );
}

function Bar({ parts, shaded }: { parts: number; shaded: number }) {
  return (
    <svg viewBox="0 0 330 60" className="em-svg">
      {Array.from({ length: parts }, (_, i) => <rect key={i} x={5 + (320 / parts) * i} y={5} width={320 / parts} height={50} fill={i < shaded ? "#f97316" : "#fff"} stroke="#1c1917" strokeWidth={2} />)}
    </svg>
  );
}
