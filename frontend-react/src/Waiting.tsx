import { useEffect, useState } from "react";

/**
 * A long model call (a whole lesson, a discovery path) can take a minute.
 * One unchanging status line reads as "stuck"; this says what is happening,
 * how long it has been and how long it usually takes, and offers Cancel.
 * The steps are what the request does, not a fake progress bar.
 */
export default function Waiting({ what, usually, onCancel }: { what: string; usually: string; onCancel?: () => void }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setSecs((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="waiting" role="status" aria-live="off">
      <span className="waiting-dot" aria-hidden="true" />
      <span>
        {what} <span className="waiting-time">{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>
        <span className="waiting-usual"> · usually {usually}</span>
      </span>
      {onCancel && <button className="link" onClick={onCancel}>Cancel</button>}
    </div>
  );
}
