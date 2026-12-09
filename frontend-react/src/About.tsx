import { openEuclid, openPractice } from "./euclidLink";
import { SpeakButton } from "./VoiceControls";

// Contributions from many traditions, each judged the same way: by its proof.
const TRADITIONS: [string, string, string][] = [
  ["Brahmagupta", "rules for calculating with zero", "How did Brahmagupta set out the rules for arithmetic with zero, and why was that a breakthrough?"],
  ["Madhava of Sangamagrama", "infinite series for π and the sine", "How did Madhava of Sangamagrama find infinite series for π and the sine, centuries before calculus in Europe?"],
  ["al-Khwarizmi", "the algebra of balancing equations", "What did al-Khwarizmi's book on completing and balancing teach, and how does it underlie algebra today?"],
  ["Sunzi", "the Chinese remainder theorem", "What is the Chinese remainder theorem from Sunzi's mathematical manual, and how does it work?"],
  ["Ramanujan", "identities that still surprise mathematicians", "Tell me about some of Ramanujan's identities and why they still surprise mathematicians."],
  ["Gödel", "the limits of proof itself", "What do Gödel's incompleteness theorems say about the limits of proof?"],
];

const SPOKEN =
  "Why Euclid's Window. The name honours a method, not a man, a nation or a faith. " +
  "Around 300 BCE, Euclid gathered the mathematics of his time into the Elements: start from a few stated assumptions, " +
  "and accept nothing else unless it follows from them by reasoning anyone can check. We know almost nothing about Euclid himself. " +
  "What survives is the method, and that method is what makes mathematics egalitarian: a theorem is true because its steps hold, " +
  "not because of who proved it, where they lived, or what they believed. " +
  "The window is the other half of the name: a clear view onto a subject that belongs to everyone.";

/**
 * Why the app is called Euclid's Window: the axiomatic method, open to all,
 * and the traditions that contributed to it. Each claim links to the part of
 * the app that puts it into practice.
 */
export default function About({ onAsk }: { onAsk: (q: string) => void }) {
  return (
    <div className="lesson about">
      <div className="lesson-body">
        <h2 className="about-title">Why &ldquo;Euclid&rsquo;s Window&rdquo;</h2>
        <SpeakButton text={SPOKEN} />

        <p className="about-lead">The name honours a method, not a man, a nation or a faith.</p>

        <p>
          Around 300&nbsp;BCE, Euclid gathered the mathematics of his time into the <em>Elements</em>, and its form became
          the template for mathematics ever since: start from a few stated assumptions, and accept nothing else unless it
          follows from them by reasoning anyone can check. We know almost nothing about Euclid himself, not his
          birthplace, his face or his beliefs. What survives is the method, and that is what we are naming.
        </p>

        <p>
          That method is what makes mathematics so egalitarian. A theorem is not true because of who proved it, where
          they lived or which god they prayed to; it is true because the steps hold, and every reader can check them for
          themselves. A student in any city, of any background, has the same authority over a proof as its author.
        </p>

        <section className="about-practice" aria-labelledby="about-how">
          <h3 id="about-how">Justify, don&rsquo;t believe: where the app asks for it</h3>
          <ul>
            <li>
              <button className="link" onClick={() => openEuclid("I.47")}>The axiomatic chain</button> traces any theorem, Pythagoras included, back to
              Euclid&rsquo;s five postulates and five common notions.
            </li>
            <li>
              <button className="link" onClick={() => openPractice("proofs", "proof/I.32")}>Step-by-step proofs</button> accept a step only with a
              reason, and only reasons already proved: no circular arguments.
            </li>
            <li>
              <button className="link" onClick={() => openPractice("mixed", "")}>The Want / Have / Plan / Execute grid</button> asks you to name what
              carries you from what you have to what you want.
            </li>
          </ul>
        </section>

        <p>
          The <strong>window</strong> is the other half of the name: a clear view onto a subject that belongs to everyone.
          Through it, the app celebrates contributions from every tradition, each judged on the same terms, by its proof:
        </p>
        <ul className="about-traditions">
          {TRADITIONS.map(([who, what, ask]) => (
            <li key={who}>
              <button className="link" onClick={() => onAsk(ask)}><strong>{who}</strong></button>: {what}
            </li>
          ))}
        </ul>

        <p className="about-close">
          Names drawn from any one heritage, however proud and deserved, would quietly tie a universal subject to a
          particular identity. <em>Euclid&rsquo;s Window</em> ties it to the one thing all of mathematics shares: the
          discipline of proof.
        </p>
      </div>
    </div>
  );
}
