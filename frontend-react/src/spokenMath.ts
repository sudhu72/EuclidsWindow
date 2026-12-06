// Spoken maths -> LaTeX, for writing without a pen or keyboard.
//
// "x squared plus three x equals ten"          -> x^{2}+3x=10
// "the fraction a plus b over two end fraction" -> \frac{a+b}{2}
// "square root of open bracket x plus one close bracket" -> \sqrt{(x+1)}
//
// A small recursive-descent parser over the words a speech recogniser
// returns. Precedence follows how people speak: "over" binds the atoms on
// either side ("a over b plus c" is a/b + c); longer groups use brackets or
// "the fraction ... end fraction". Words it doesn't know are reported, so the
// caller can ask the tutor model instead of guessing.

export interface SpokenResult {
  latex: string;
  unknown: string[];
}

const SMALL: Record<string, number> = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, million: 1_000_000 };
const ORDINAL_DENOMS: Record<string, string> = {
  half: "2", halves: "2", third: "3", thirds: "3", quarter: "4", quarters: "4", fourth: "4", fourths: "4",
  fifth: "5", fifths: "5", sixth: "6", sixths: "6", eighth: "8", eighths: "8", tenth: "10", tenths: "10",
};
const GREEK = ["alpha", "beta", "gamma", "delta", "theta", "lambda", "mu", "sigma", "phi", "omega", "epsilon", "rho", "tau"];
const LETTER_ALIASES: Record<string, string> = { ex: "x", why: "y", zed: "z", zee: "z", see: "c", bee: "b", are: "r", tee: "t", queue: "q", cue: "q" };
const FUNCTIONS: Record<string, string> = {
  sine: "\\sin", sin: "\\sin", cosine: "\\cos", cos: "\\cos", tangent: "\\tan", tan: "\\tan",
  log: "\\log", logarithm: "\\log", ln: "\\ln", exp: "\\exp",
};
// Multi-word phrases, longest first, rewritten to one token before parsing.
const PHRASES: [RegExp, string][] = [
  [/\bplus or minus\b/g, " ±pm "],
  [/\bis less than or equal to\b|\bless than or equal to\b|\bat most\b/g, " ±le "],
  [/\bis greater than or equal to\b|\bgreater than or equal to\b|\bat least\b/g, " ±ge "],
  [/\bis not equal to\b|\bnot equal to\b|\bdoes not equal\b/g, " ±ne "],
  [/\bis less than\b|\bless than\b/g, " ±lt "],
  [/\bis greater than\b|\bgreater than\b|\bmore than\b/g, " ±gt "],
  [/\bis equal to\b|\bequal to\b|\bequals\b|\bequal\b/g, " ±eq "],
  [/\bmultiplied by\b|\btimes\b/g, " ±times "],
  [/\bdivided by\b/g, " ±div "],
  [/\bto the power of\b|\braised to the power of\b|\braised to\b|\bto the\b/g, " ±pow "],
  [/\bsquare root of\b|\bsquare root\b|\broot of\b/g, " ±sqrt "],
  [/\bcube root of\b|\bcube root\b/g, " ±cbrt "],
  [/\bend (?:of )?(?:the )?absolute value\b/g, " ±endabs "],
  [/\bend (?:of )?(?:the )?power\b|\bend exponent\b/g, " ±endpow "],
  [/\babsolute value of\b|\babsolute value\b|\bmodulus of\b/g, " ±abs "],
  [/\bnatural log of\b|\bnatural log\b|\bnatural logarithm of\b/g, " ln "],
  // Whisper often hears "end fraction" as "and fraction".
  [/\b(?:end|and) (?:of |the )?fraction\b/g, " ±endfrac "],
  [/\bthe fraction\b|\bfraction\b/g, " ±frac "],
  [/\b(?:end|and) (?:of |the )?root\b/g, " ±endroot "],
  [/\bopen (?:bracket|parenthesis|paren|brackets)\b|\bleft (?:bracket|parenthesis|paren)\b/g, " ( "],
  [/\bclose (?:bracket|parenthesis|paren|brackets)\b|\bright (?:bracket|parenthesis|paren)\b/g, " ) "],
  [/\bsubscript\b|\bsub\b/g, " ±sub "],
  [/\bto the (\w+?)(?:th|st|nd|rd) power\b/g, " ±pow $1 "],
  [/\bdegrees?\b/g, " ±deg "],
  [/\bpercent\b|\bper cent\b/g, " ±pct "],
  [/\bfactorial\b/g, " ±fact "],
  [/\binfinity\b/g, " ±inf "],
  [/\bintegral of\b|\bintegral\b/g, " ±int "],
  [/\bd ?x\b/g, " ±dx "],
];
const IGNORE = new Set(["the", "of", "and", "is", "a", "an", "then", "by", "with", "please", "um", "uh"]);

type Tok = string;

function tokenize(text: string): Tok[] {
  let s = ` ${text.toLowerCase()} `
    .replace(/[,;!?:"]/g, " ")
    .replace(/(\d)\s*\.\s*(\d)/g, "$1.$2")
    // Recognisers end sentences with a full stop; only a decimal point survives.
    .replace(/\.(?!\d)|(?<!\d)\./g, " ")
    .replace(/×/g, " ±times ").replace(/÷/g, " ±div ").replace(/−/g, " minus ")
    .replace(/\+/g, " plus ").replace(/=/g, " ±eq ").replace(/\^/g, " ±pow ")
    .replace(/\//g, " over ").replace(/\(/g, " ( ").replace(/\)/g, " ) ");
  for (const [re, rep] of PHRASES) s = s.replace(re, rep);
  // "a half" / "one third": the article or number is the numerator.
  return s.split(/\s+/).filter(Boolean);
}

/** Collapse runs of number words ("twenty five point three") into digits. */
function readNumber(toks: Tok[], i: number): [string, number] | null {
  if (/^-?\d+(\.\d+)?$/.test(toks[i])) return [toks[i], i + 1];
  let total = 0, current = 0, j = i;
  // What the last word was decides what may follow: "twenty five" is one
  // number, "three four" is two (spoken coordinates).
  let last: "none" | "units" | "teen" | "tens" | "scale" = "none";
  while (j < toks.length) {
    const w = toks[j];
    if (w in SMALL && SMALL[w] < 10 && (last === "none" || last === "tens" || last === "scale")) {
      current += SMALL[w]; last = "units";
    } else if (w in SMALL && SMALL[w] >= 10 && (last === "none" || last === "scale")) {
      current += SMALL[w]; last = "teen";
    } else if (w in TENS && (last === "none" || last === "scale")) {
      current += TENS[w]; last = "tens";
    } else if (w in SCALES && last !== "none" && last !== "scale") {
      if (SCALES[w] === 100) current *= 100;
      else { total += current * SCALES[w]; current = 0; }
      last = "scale";
    } else if (w === "and" && last === "scale" && j + 1 < toks.length && (toks[j + 1] in SMALL || toks[j + 1] in TENS)) {
      /* "one hundred and five" */
    } else break;
    j++;
  }
  if (last === "none") return null;
  let out = String(total + current);
  if (toks[j] === "point" && j + 1 < toks.length && (toks[j + 1] in SMALL || /^\d+$/.test(toks[j + 1]))) {
    j++;
    let digits = "";
    while (j < toks.length && ((toks[j] in SMALL && SMALL[toks[j]] < 10) || /^\d+$/.test(toks[j]))) {
      digits += /^\d+$/.test(toks[j]) ? toks[j] : String(SMALL[toks[j]]);
      j++;
    }
    out += "." + digits;
  }
  return [out, j];
}

class Parser {
  i = 0;
  unknown: string[] = [];
  constructor(private toks: Tok[]) {}

  peek(): Tok | undefined { return this.toks[this.i]; }

  /** A whole expression, up to an optional stop token. Pieces are kept
   *  separate so "over" can take the last whole atom as its numerator. */
  seq(stops: string[] = []): string {
    const pieces: { atom: boolean; s: string }[] = [];
    while (this.i < this.toks.length) {
      const t = this.peek()!;
      if (stops.includes(t)) break;
      const op = this.operator(t);
      if (op !== null) {
        this.i++;
        pieces.push({ atom: false, s: op });
        continue;
      }
      if (t === "over") {
        this.i++;
        const last = pieces.length && pieces[pieces.length - 1].atom ? pieces.pop()!.s : "\\square";
        pieces.push({ atom: true, s: `\\frac{${last}}{${this.atomWithPostfix(stops) ?? "\\square"}}` });
        continue;
      }
      // "a" is the letter only when nothing else could be meant ("a plus b",
      // "a squared"); otherwise it's the article and skipped.
      const next = this.toks[this.i + 1];
      const letterA = t === "a" && (next === undefined || this.operator(next) !== null
        || ["squared", "cubed", "over", "±pow", "±sub", ")"].includes(next));
      const article = (t === "a" || t === "an") && next !== undefined && next in ORDINAL_DENOMS;
      if (IGNORE.has(t) && !letterA && !article) {
        // "is" between two expressions means equals ("x is 5").
        if (t === "is" && pieces.length) pieces.push({ atom: false, s: "=" });
        this.i++;
        continue;
      }
      const atom = this.atomWithPostfix(stops);
      if (atom === null) {
        this.unknown.push(t);
        this.i++;
        continue;
      }
      pieces.push({ atom: true, s: atom });
    }
    return pieces.map((p) => p.s).join("");
  }

  operator(t: Tok): string | null {
    switch (t) {
      case "plus": case "add": return "+";
      case "minus": case "subtract": case "negative": return "-";
      case "±times": return "\\times ";
      case "±div": return "\\div ";
      case "±eq": return "=";
      case "±ne": return "\\ne ";
      case "±lt": return "<";
      case "±gt": return ">";
      case "±le": return "\\le ";
      case "±ge": return "\\ge ";
      case "±pm": return "\\pm ";
      case "±dx": return "\\,dx";
      default: return null;
    }
  }

  atomWithPostfix(stops: string[]): string | null {
    let a = this.atom(stops);
    if (a === null) return null;
    for (;;) {
      const t = this.peek();
      if (t === "squared") { this.i++; a = `${a}^{2}`; }
      else if (t === "cubed") { this.i++; a = `${a}^{3}`; }
      else if (t === "±pow") {
        this.i++;
        // "to the power n plus one end power": a whole expression up to the end marker.
        const end = this.toks.indexOf("±endpow", this.i);
        const exp = end !== -1 ? this.seq(["±endpow"]) : this.atomWithPostfix(stops);
        if (this.peek() === "±endpow") this.i++;
        a = `${a}^{${exp || "\\square"}}`;
      }
      else if (t === "±sub") { this.i++; a = `${a}_{${this.atom(stops) ?? "\\square"}}`; }
      else if (t === "±fact") { this.i++; a = `${a}!`; }
      else if (t === "±deg") { this.i++; a = `${a}^{\\circ}`; }
      else if (t === "±pct") { this.i++; a = `${a}\\%`; }
      else break;
    }
    return a;
  }

  atom(stops: string[]): string | null {
    const t = this.peek();
    if (t === undefined || stops.includes(t)) return null;
    const num = readNumber(this.toks, this.i);
    if (num) {
      this.i = num[1];
      const den = this.peek();
      // "three quarters", "one half", "a third"
      if (den && den in ORDINAL_DENOMS) { this.i++; return `\\frac{${num[0]}}{${ORDINAL_DENOMS[den]}}`; }
      return num[0];
    }
    if (t === "minus" || t === "negative") {
      // Only reached where an atom is required ("absolute value of minus three").
      this.i++;
      const a = this.atomWithPostfix(stops);
      return a === null ? null : `-${a}`;
    }
    if ((t === "a" || t === "an") && this.toks[this.i + 1] in ORDINAL_DENOMS) {
      this.i += 2;
      return `\\frac{1}{${ORDINAL_DENOMS[this.toks[this.i - 1]]}}`;
    }
    if (t === "(") {
      this.i++;
      const inner = this.seq([")"]);
      if (this.peek() === ")") this.i++;
      return `\\left(${inner}\\right)`;
    }
    if (t === "±frac") {
      this.i++;
      const top = this.seq(["over", "±endfrac"]);
      if (this.peek() === "over") this.i++;
      const bottom = this.seq(["±endfrac"]);
      if (this.peek() === "±endfrac") this.i++;
      return `\\frac{${top || "\\square"}}{${bottom || "\\square"}}`;
    }
    if (t === "±sqrt" || t === "±cbrt") {
      this.i++;
      const explicitEnd = this.toks.indexOf("±endroot", this.i) !== -1;
      const body = explicitEnd ? this.seq(["±endroot"]) : this.atomWithPostfix(stops);
      if (this.peek() === "±endroot") this.i++;
      return t === "±sqrt" ? `\\sqrt{${body ?? "\\square"}}` : `\\sqrt[3]{${body ?? "\\square"}}`;
    }
    if (t === "±abs") {
      this.i++;
      const explicitEnd = this.toks.indexOf("±endabs", this.i) !== -1;
      const body = explicitEnd ? this.seq(["±endabs"]) : this.atomWithPostfix(stops);
      if (this.peek() === "±endabs") this.i++;
      return `\\left|${body || "\\square"}\\right|`;
    }
    if (t === "blank" || t === "box" || t === "something") { this.i++; return "\\square "; }
    if (t === "±int") { this.i++; return "\\int "; }
    if (t === "±inf") { this.i++; return "\\infty "; }
    if (t in FUNCTIONS) {
      this.i++;
      const arg = this.atomWithPostfix(stops);
      return arg ? `${FUNCTIONS[t]}\\left(${arg}\\right)` : FUNCTIONS[t];
    }
    if (t === "pi") { this.i++; return "\\pi "; }
    if (GREEK.includes(t)) { this.i++; return `\\${t} `; }
    if (t === "e" && this.toks[this.i + 1] === "±pow") { this.i++; return "e"; }
    if (/^[a-z]$/.test(t)) { this.i++; return t; }
    if (t in LETTER_ALIASES) { this.i++; return LETTER_ALIASES[t]; }
    return null;
  }
}

export function spokenToLatex(text: string): SpokenResult {
  const p = new Parser(tokenize(text));
  const latex = p.seq().replace(/\s+$/g, "");
  return { latex, unknown: p.unknown };
}

/** Whole-utterance commands for the writer ("new line", "undo", ...). */
export type VoiceCommand = "newline" | "undo" | "read" | "delete" | "clear" | "graph" | "send";

export function voiceCommand(text: string): VoiceCommand | null {
  const t = text.toLowerCase().replace(/[.!?]/g, "").trim();
  if (/^(new|next) line$|^enter$/.test(t)) return "newline";
  if (/^undo( that)?$|^scratch that$/.test(t)) return "undo";
  if (/^read (it|that|this|the line|line|it back)( back)?$|^read$/.test(t)) return "read";
  if (/^delete (the )?line$/.test(t)) return "delete";
  if (/^clear( all| everything| the page)?$/.test(t)) return "clear";
  if (/^graph (it|that|this)$/.test(t)) return "graph";
  if (/^(insert|send) (it|that|this)$/.test(t)) return "send";
  return null;
}

/** Spoken numbers inside other commands ("point a at three four"). */
export function wordsToNumbers(text: string): string {
  const toks = text.toLowerCase().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < toks.length;) {
    const n = readNumber(toks, i);
    if (n) { out.push(n[0]); i = n[1]; }
    else { out.push(toks[i]); i++; }
  }
  return out.join(" ").replace(/\bminus (\d)/g, "-$1").replace(/\bnegative (\d)/g, "-$1");
}

/** Which lines a spoken graph command means. */
export type GraphCommand = { lines: number[] } | { all: true } | { clear: true };

/**
 * "graph one and two", "graph lines 1, 3 and 4", "graph lines two to four",
 * "graph all", "clear the graph". ("graph it" means the current line and is
 * handled by voiceCommand.) Line numbers are 1-based, as shown on screen.
 */
export function graphCommand(text: string): GraphCommand | null {
  const t = wordsToNumbers(text.toLowerCase().replace(/[.!?,]/g, " ")).replace(/\s+/g, " ").trim();
  if (/^(clear|hide|remove|close) (the )?graphs?$|^stop graphing$/.test(t)) return { clear: true };
  if (/^graph (all|everything|all (the )?lines|every line)$/.test(t)) return { all: true };
  const m = t.match(/^(?:graph|plot|draw|add) (?:lines? |equations? )?([\d\s]+(?:(?:and|to|through|&)\s*[\d\s]+)*)$/);
  if (!m) return null;
  const lines = new Set<number>();
  const range = m[1].match(/^(\d+)\s*(?:to|through)\s*(\d+)$/);
  if (range) {
    const [a, b] = [Number(range[1]), Number(range[2])];
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) lines.add(i);
  } else {
    for (const n of m[1].match(/\d+/g) ?? []) lines.add(Number(n));
  }
  return lines.size ? { lines: [...lines].sort((a, b) => a - b) } : null;
}
