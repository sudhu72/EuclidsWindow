import { useCallback, useEffect, useRef, useState } from "react";
import { announce } from "./announce";

interface Status {
  online: boolean;
  provider?: string;
  detail?: string;
}

/**
 * One app-wide notice when the tutor's language model can't be reached, in
 * place of each feature failing on its own: it says what still works and
 * retries by itself (every 15 s while offline, every 60 s otherwise).
 */
export default function TutorStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const was = useRef<boolean | null>(null);

  const check = useCallback(async () => {
    try {
      const r = await fetch("/api/ai/status");
      if (!r.ok) return;
      const s: Status = await r.json();
      setStatus(s);
      if (was.current === true && !s.online) announce("The tutor is offline. Practice, Notebook review and Labs still work.", true);
      if (was.current === false && s.online) announce("The tutor is back online.");
      was.current = s.online;
    } catch {
      /* the app server itself is unreachable: every request will say so */
    }
  }, []);

  useEffect(() => {
    void check();
    const t = window.setInterval(() => void check(), status?.online === false ? 15000 : 60000);
    return () => window.clearInterval(t);
  }, [check, status?.online]);

  if (!status || status.online) return null;
  return (
    <div className="tutor-offline" role="status">
      <strong>The tutor is offline.</strong> {status.detail} Lessons, Ask and Discover need it. Practice grids
      (scored by rules), Notebook review, Labs, the Gallery and Library search still work.{" "}
      <button className="link" onClick={() => void check()}>Try again</button>
    </div>
  );
}
