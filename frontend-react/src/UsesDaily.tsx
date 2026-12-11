import { useEffect, useState } from "react";
import { openLab, openUses } from "./euclidLink";
import { FIELD_ICONS, todaysUse } from "./usesApi";

/** Today's "maths in the world": one real use, a different one each day. */
export function DailyUse() {
  const [u, setU] = useState<Awaited<ReturnType<typeof todaysUse>>>(null);
  useEffect(() => { void todaysUse().then(setU); }, []);
  if (!u) return null;
  return (
    <section className="daily-use" aria-labelledby="use-h">
      <h4 id="use-h"><span aria-hidden="true">{FIELD_ICONS[u.field] ?? "⌖"} </span>Maths in the world: {u.title}</h4>
      <p>{u.what}</p>
      <p className="set-hint">{u.concept} · {u.field}</p>
      <button className="btn" onClick={() => openUses(u.concept_id, u.index)}>See how, and try it →</button>{" "}
      <button className="link" onClick={() => openUses()}>Where maths is used</button>{" "}
      <button className="link" onClick={() => openLab("logiclab", "fallacies")}>Spot a fallacy</button>
    </section>
  );
}
