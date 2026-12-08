import Markdown from "./Markdown";
import { openPractice } from "./euclidLink";

interface Section {
  title: string;
  body: string;
  ask: string;
  practise?: [string, string];
}

// A guided tour from propositional logic to second-order logic and Gödel,
// each stop with a lesson to go deeper and practice to make it stick.
const SECTIONS: Section[] = [
  {
    title: "1. Propositional logic: sentences and connectives",
    body: `Whole statements $P, Q, R$ are true or false, joined by connectives:
$\\lnot P$ (not), $P \\land Q$ (and), $P \\lor Q$ (or), $P \\to Q$ (if…then), $P \\leftrightarrow Q$ (iff).
A **truth table** tries every assignment: with $n$ letters there are $2^n$ rows. A formula true in every row is a
**tautology**, such as $P \\lor \\lnot P$; an argument is **valid** when no row makes the premises true and the
conclusion false.`,
    ask: "Explain propositional logic: connectives, truth tables, tautologies and valid arguments, with examples.",
    practise: ["logic_basics", "Practise truth tables and validity"],
  },
  {
    title: "2. First-order logic: objects, predicates, quantifiers",
    body: `First-order logic looks *inside* sentences: objects $a, b$, predicates $\\mathrm{Dog}(x)$, relations
$\\mathrm{Loves}(x, y)$, and two quantifiers over **objects**: $\\forall x$ (for all) and $\\exists x$ (there exists).

| English | First-order logic |
|---|---|
| All A are B | $\\forall x\\,(A(x) \\to B(x))$ |
| Some A is B | $\\exists x\\,(A(x) \\land B(x))$ |
| No A is B | $\\forall x\\,(A(x) \\to \\lnot B(x))$ |

Order matters: $\\forall x\\,\\exists y\\,\\mathrm{Loves}(x, y)$ (everyone loves someone) is weaker than
$\\exists y\\,\\forall x\\,\\mathrm{Loves}(x, y)$ (someone is loved by everyone). Negation flips quantifiers:
$\\lnot\\forall x\\,\\varphi \\equiv \\exists x\\,\\lnot\\varphi$.`,
    ask: "Teach first-order logic: predicates, the quantifiers ∀ and ∃, translating English, and why quantifier order matters.",
    practise: ["logic_basics", "Practise translating and negating"],
  },
  {
    title: "3. Natural deduction: proving, one justified line at a time",
    body: `A proof is a list of lines, each justified by a **rule** citing earlier lines, like Euclid citing
earlier propositions. Each connective has an *introduction* and an *elimination* rule:
$\\to$E is modus ponens (from $A \\to B$ and $A$, get $B$); $\\to$I discharges an assumption (assume $A$, reach
$B$, conclude $A \\to B$); $\\forall$E instantiates ($\\forall x\\,P(x)$ gives $P(t)$); $\\forall$I generalises
from an *arbitrary* name; $\\exists$E reasons from a *fresh* witness.`,
    ask: "Explain natural deduction (Fitch style): introduction and elimination rules, assumptions and subproofs, with a worked proof of modus tollens.",
    practise: ["logic_proofs", "Prove it: natural deduction, checked step by step"],
  },
  {
    title: "4. Second-order logic: quantifying over properties",
    body: `Second-order logic also quantifies over **properties** (sets, relations): $\\forall X$, $\\exists X$.
That buys real power. Induction becomes a *single* axiom,
$\\forall X\\,[(X(0) \\land \\forall n\\,(X(n) \\to X(n{+}1))) \\to \\forall n\\, X(n)]$, where first-order arithmetic
needs infinitely many, and it pins the natural numbers down exactly (up to isomorphism), which no first-order
theory can. Equality can be *defined* (Leibniz): $a = b$ iff $\\forall X\\,(X(a) \\to X(b))$.
The cost: no proof system for full second-order logic is complete.`,
    ask: "Explain second-order logic: quantifying over properties, the induction axiom, Leibniz equality, and why it is more expressive but has no complete proof system.",
    practise: ["logic_proofs", "Prove it: second-order induction and Leibniz equality"],
  },
  {
    title: "5. Soundness, completeness and Gödel",
    body: `A proof system is **sound** if everything it proves is true in every model, and **complete** if it proves
everything that is. Gödel showed (1929) first-order logic is complete. Then (1931) his **incompleteness theorems**:
any consistent, effectively axiomatised theory containing basic arithmetic has true sentences it cannot prove, and
cannot prove its own consistency. Euclid's dream of deriving *everything* from axioms has a limit, and logic is how we
know exactly where it is.`,
    ask: "Explain soundness and completeness, Gödel's completeness theorem, and then Gödel's incompleteness theorems in plain words.",
  },
];

/** First- and second-order logic, as a short guided tutorial in the Logic Lab. */
export default function LogicTutorial({ onAsk }: { onAsk: (q: string) => void }) {
  return (
    <div className="logic-tour">
      <p className="dsub">
        From true-or-false sentences to quantifiers over properties: five stops, each with a lesson that goes deeper
        and practice that is checked step by step.
      </p>
      {SECTIONS.map((s) => (
        <section key={s.title} className="logic-stop" aria-labelledby={`lt-${s.title.slice(0, 2)}`}>
          <h4 id={`lt-${s.title.slice(0, 2)}`}>{s.title}</h4>
          <Markdown>{s.body}</Markdown>
          <div className="euc-actions">
            <button className="btn" onClick={() => onAsk(s.ask)}>Learn this in a lesson →</button>
            {s.practise && (
              <button className="send" onClick={() => openPractice(s.practise![0], "")}>{s.practise[1]} →</button>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
