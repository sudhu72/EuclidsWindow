import { useState } from "react";
import { openRoom } from "./euclidLink";
import { PROBLEMS } from "./roomProblems";

/**
 * Today's construction: the next Compass Room problem not yet built, in the
 * room's own order (postulates first). Once all are built, one to revisit,
 * a different one each day.
 */
export function DailyConstruction() {
  const [built] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem("ew.compassRoom") || "{}") as Record<string, number>; } catch { return {}; }
  });
  const open = PROBLEMS.filter((p) => !p.impossible);
  const done = open.filter((p) => built[p.id] !== undefined).length;
  const next = open.find((p) => built[p.id] === undefined);
  const p = next ?? open[Math.floor(Date.now() / 86_400_000) % open.length];
  const ref = p.euclid?.replace("I.Post.", "Postulate ").replace("I.CN.", "Common notion ");
  return (
    <section className="daily-room" aria-labelledby="room-h">
      <h4 id="room-h">⊙ {next ? "Today's construction" : "Revisit a construction"}: {p.title}{ref && !p.title.startsWith("Postulate") ? <span className="set-hint"> ({ref})</span> : null}</h4>
      <p>{p.task}</p>
      <p className="set-hint">
        Par {p.classic} move{p.classic === 1 ? "" : "s"} · {done} of {open.length} built in the Compass Room
      </p>
      <button className="btn" onClick={() => openRoom(p.id)}>Construct it →</button>{" "}
      <button className="link" onClick={() => openRoom()}>All constructions</button>
    </section>
  );
}
