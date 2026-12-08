/** A library source, titled for a reader ("Geometry toolkit", p.3). */
export interface Source {
  title: string;
  page?: number | null;
}

/** "Based on: …" under an answer: the reference material it drew on, so the
 *  answer itself never has to name files or "the source". */
export default function BasedOn({ sources }: { sources?: Source[] | null }) {
  if (!sources?.length) return null;
  return (
    <p className="based-on">
      📚 Based on:{" "}
      {sources.map((s, i) => (
        <span key={i}>
          {i > 0 && " · "}
          <cite>{s.title}</cite>
          {s.page ? `, p.${s.page}` : ""}
        </span>
      ))}
    </p>
  );
}
