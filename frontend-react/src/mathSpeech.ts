// LaTeX -> how a person says it, for reading a line of maths aloud.
//
// The mirror of spokenMath.ts: what the app reads back uses the same words a
// learner dictates ("x squared plus the fraction a plus b over two end
// fraction"), so listening and speaking share one vocabulary. Grouping is
// spoken explicitly (fraction ... end fraction, open bracket ... close
// bracket) because a listener can't see where a group ends.

const SIMPLE: Record<string, string> = {
  "+": "plus", "-": "minus", "=": "equals", "<": "is less than", ">": "is greater than",
  "\\times": "times", "\\cdot": "times", "\\div": "divided by", "\\pm": "plus or minus",
  "\\le": "is less than or equal to", "\\leq": "is less than or equal to",
  "\\ge": "is greater than or equal to", "\\geq": "is greater than or equal to",
  "\\ne": "is not equal to", "\\neq": "is not equal to", "\\approx": "is approximately",
  "\\pi": "pi", "\\infty": "infinity", "\\%": "percent", "\\circ": "degrees", ",": ",",
  "!": "factorial", "\\int": "the integral of", "\\sum": "the sum", "\\to": "tends to",
  "\\square": "blank", "\\placeholder": "blank", "\\$": "dollars",
};
const FUNCS: Record<string, string> = {
  "\\sin": "sine of", "\\cos": "cosine of", "\\tan": "tangent of", "\\log": "log of",
  "\\ln": "natural log of", "\\exp": "e to the", "\\lim": "the limit",
};
const GREEK = ["alpha", "beta", "gamma", "delta", "epsilon", "theta", "lambda", "mu", "sigma", "phi", "omega", "rho", "tau"];

/** Read one brace group (or a single token) starting at i; returns [content, nextIndex]. */
function group(s: string, i: number): [string, number] {
  while (s[i] === " ") i++;
  if (s[i] === "{") {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === "{") depth++;
      else if (s[j] === "}" && --depth === 0) return [s.slice(i + 1, j), j + 1];
    }
    return [s.slice(i + 1), s.length];
  }
  if (s[i] === "\\") {
    const m = s.slice(i).match(/^\\[a-zA-Z]+/);
    if (m) return [m[0], i + m[0].length];
  }
  return [s[i] ?? "", i + 1];
}

/** Is a spoken group short enough to say without "end fraction" etc.? */
const simple = (latex: string) => /^\s*(-?\d+(\.\d+)?|[a-zA-Z]|\\pi|\\theta)\s*$/.test(latex);

function speak(s: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === " " || c === "{" || c === "}") { i++; continue; }
    if (/\d/.test(c) || (c === "." && /\d/.test(s[i + 1] ?? ""))) {
      const m = s.slice(i).match(/^\d*\.?\d+/)!;
      out.push(m[0].replace(".", " point "));
      i += m[0].length;
      continue;
    }
    if (c === "^") {
      const [g, j] = group(s, i + 1);
      i = j;
      if (g === "2") out.push("squared");
      else if (g === "3") out.push("cubed");
      else if (g === "\\circ") out.push("degrees");
      else if (simple(g)) out.push("to the power", ...speak(g));
      else out.push("to the power", ...speak(g), "end power");
      continue;
    }
    if (c === "_") {
      const [g, j] = group(s, i + 1);
      i = j;
      out.push("sub", ...speak(g));
      continue;
    }
    if (c === "(" || c === "[") { out.push("open bracket"); i++; continue; }
    if (c === ")" || c === "]") { out.push("close bracket"); i++; continue; }
    if (c === "|") { out.push("absolute value"); i++; continue; }
    if (c === "\\") {
      const m = s.slice(i).match(/^\\([a-zA-Z]+|.)/);
      const cmd = m ? m[0] : "\\";
      i += cmd.length;
      if (cmd === "\\frac" || cmd === "\\dfrac" || cmd === "\\tfrac") {
        const [a, j] = group(s, i);
        const [b, k] = group(s, j);
        i = k;
        if (simple(a) && simple(b)) out.push(...speak(a), "over", ...speak(b));
        else out.push("the fraction", ...speak(a), "over", ...speak(b), "end fraction");
        continue;
      }
      if (cmd === "\\sqrt") {
        let index = "";
        if (s[i] === "[") {
          const end = s.indexOf("]", i);
          index = s.slice(i + 1, end);
          i = end + 1;
        }
        const [a, j] = group(s, i);
        i = j;
        const root = index === "3" ? "the cube root of" : index ? `the root ${speak(index).join(" ")} of` : "the square root of";
        out.push(root, ...speak(a), ...(simple(a) ? [] : ["end root"]));
        continue;
      }
      if (cmd === "\\left" || cmd === "\\right") {
        const d = s[i];
        i++;
        if (d === "(" || d === "[") out.push("open bracket");
        else if (d === ")" || d === "]") out.push("close bracket");
        else if (d === "|") out.push(cmd === "\\left" ? "the absolute value of" : "end absolute value");
        continue;
      }
      if (cmd === "\\text" || cmd === "\\mathrm" || cmd === "\\operatorname") {
        const [g, j] = group(s, i);
        i = j;
        out.push(g);
        continue;
      }
      if (cmd === "\\placeholder") { const [, j] = group(s, i); i = j; out.push("blank"); continue; }
      if (cmd in SIMPLE) { out.push(SIMPLE[cmd]); continue; }
      if (cmd in FUNCS) { out.push(FUNCS[cmd]); continue; }
      const name = cmd.slice(1);
      if (GREEK.includes(name)) { out.push(name); continue; }
      if (name === "," || name === ";" || name === "!" || name === " ") continue;
      out.push(name);
      continue;
    }
    if (c in SIMPLE) { out.push(SIMPLE[c]); i++; continue; }
    if (/[a-zA-Z]/.test(c)) {
      // "dx" in an integral reads as "d x"; other letters one at a time.
      out.push(c);
      i++;
      continue;
    }
    i++;
  }
  return out;
}

export function latexToSpeech(latex: string): string {
  return speak(latex).join(" ").replace(/\s+/g, " ").replace(/ ,/g, ",").trim();
}
