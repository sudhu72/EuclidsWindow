// Early-years activities (K–5): each makes an endless supply of questions
// with a picture to draw, the same picture in words (for screen readers and
// read-aloud), four answer choices and an explanation.

export type Pic =
  | { kind: "dots"; groups: number[]; emoji?: string }
  | { kind: "tenframes"; a: number; b: number }
  | { kind: "blocks"; hundreds: number; tens: number; ones: number }
  | { kind: "clock"; h: number; m: number }
  | { kind: "coins"; coins: number[] }
  | { kind: "shape"; sides: number; name: string }
  | { kind: "ruler"; length: number }
  | { kind: "fraction"; parts: number; shaded: number; style: "pie" | "bar" }
  | { kind: "fractions2"; a: [number, number] }
  | { kind: "array"; rows: number; cols: number }
  | { kind: "rect"; w: number; h: number }
  | { kind: "numberline"; from: number; to: number; mark: number; step: number }
  | { kind: "hundredths"; shaded: number }
  | { kind: "cubes"; l: number; w: number; h: number }
  | { kind: "text"; text: string };

export interface Question {
  skill: string;           // concept name, recorded on the learner's map
  prompt: string;
  pic: Pic;
  described: string;       // the picture, in words
  choices: string[];
  answer: string;
  explain: string;
}

export interface Activity { id: string; title: string; icon: string; band: "K–2" | "3–5"; make: () => Question }

const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
const shuffle = <T,>(xs: T[]): T[] => xs.map((x) => [Math.random(), x] as const).sort((p, q) => p[0] - q[0]).map((p) => p[1]);

/** Four distinct choices including the answer, near it so they make you think. */
function numberChoices(ans: number, spread = 3, min = 0): string[] {
  const set = new Set<number>([ans]);
  for (let t = 0; set.size < 4 && t < 60; t++) {
    const c = ans + pick([-1, 1]) * rnd(1, spread);
    if (c >= min) set.add(c);
  }
  for (let c = ans + 1; set.size < 4; c++) set.add(c);
  return shuffle([...set]).map(String);
}

/** Four distinct choices: the answer, the likely mistakes, then filler. */
function choicesOf(answer: string, likely: string[], filler: () => string): string[] {
  const set = new Set<string>([answer]);
  for (const c of likely) if (set.size < 4) set.add(c);
  for (let t = 0; set.size < 4 && t < 50; t++) set.add(filler());
  return shuffle([...set]);
}

const SHAPES: [number, string][] = [[3, "triangle"], [4, "square"], [5, "pentagon"], [6, "hexagon"], [8, "octagon"]];
const COIN_NAME: Record<number, string> = { 1: "penny", 5: "nickel", 10: "dime", 25: "quarter" };
const timeWords = (h: number, m: number) =>
  m === 0 ? `${h} o'clock` : m === 30 ? `half past ${h}` : m === 15 ? `quarter past ${h}` : m === 45 ? `quarter to ${h === 12 ? 1 : h + 1}` : `${h}:${String(m).padStart(2, "0")}`;

export const ACTIVITIES: Activity[] = [
  { id: "count", title: "How many?", icon: "🍎", band: "K–2", make: () => {
    const n = rnd(3, 20), groups: number[] = [];
    for (let left = n; left > 0; left -= 5) groups.push(Math.min(5, left));
    return { skill: "Counting", prompt: "How many apples are there?", pic: { kind: "dots", groups, emoji: "🍎" },
      described: `Apples in rows of five: ${groups.join(", ")}.`, choices: numberChoices(n, 2, 1), answer: String(n),
      explain: `Count the full rows of 5 first${groups.length > 1 ? `: ${groups.filter((g) => g === 5).map(() => 5).join(" + ")}` : ""}, then the rest. There are ${n}.` };
  } },
  { id: "compare", title: "Bigger or smaller?", icon: "⚖️", band: "K–2", make: () => {
    const a = rnd(1, 99), b = Math.random() < 0.15 ? a : rnd(1, 99);
    const ans = a > b ? ">" : a < b ? "<" : "=";
    return { skill: "Comparing Numbers", prompt: `Which sign goes between ${a} and ${b}?`, pic: { kind: "text", text: `${a}  ?  ${b}` },
      described: `${a}, a box, then ${b}.`, choices: [">", "<", "="], answer: ans,
      explain: a === b ? "They are the same number, so they are equal: =." : `${Math.max(a, b)} is bigger${Math.floor(a / 10) !== Math.floor(b / 10) ? " (compare the tens first)" : ""}. The open mouth faces the bigger number: ${a} ${ans} ${b}.` };
  } },
  { id: "tenframe", title: "Ten-frame adding", icon: "🔟", band: "K–2", make: () => {
    const a = rnd(2, 10), b = rnd(1, 10);
    return { skill: "Addition", prompt: `${a} + ${b} = ?`, pic: { kind: "tenframes", a, b },
      described: `One ten-frame with ${a} dots and another with ${b} dots.`, choices: numberChoices(a + b, 2, 1), answer: String(a + b),
      explain: a + b > 10 ? `Fill the first frame to 10 (it needs ${10 - a} more), then ${a + b - 10} are left over: 10 + ${a + b - 10} = ${a + b}.` : `Count on from ${a}: ${a + b}.` };
  } },
  { id: "place", title: "Tens and ones", icon: "🧱", band: "K–2", make: () => {
    const hundreds = Math.random() < 0.4 ? rnd(1, 3) : 0, tens = rnd(0, 9), ones = rnd(0, 9);
    const n = 100 * hundreds + 10 * tens + ones;
    return { skill: "Place Value", prompt: "What number do the blocks show?", pic: { kind: "blocks", hundreds, tens, ones },
      described: `${hundreds ? `${hundreds} hundred squares, ` : ""}${tens} ten rods and ${ones} single cubes.`,
      choices: choicesOf(String(n), [String(100 * hundreds + 10 * ones + tens), String(n + 10), String(Math.max(0, n - 1))], () => String(rnd(1, 399))),
      answer: String(n), explain: `${hundreds ? `${hundreds} hundreds, ` : ""}${tens} tens and ${ones} ones make ${n}.` };
  } },
  { id: "skip", title: "Skip counting", icon: "🦘", band: "K–2", make: () => {
    const step = pick([2, 5, 10, 3]), start = step * rnd(0, 4), seq = [0, 1, 2, 3].map((i) => start + i * step);
    return { skill: "Skip Counting", prompt: `What comes next? ${seq.join(", ")}, …`, pic: { kind: "numberline", from: start, to: start + 5 * step, mark: start + 4 * step, step },
      described: `A number line jumping by ${step}s: ${seq.join(", ")}, then a missing number.`, choices: numberChoices(start + 4 * step, step, 0), answer: String(start + 4 * step),
      explain: `Each jump adds ${step}: ${seq[3]} + ${step} = ${start + 4 * step}.` };
  } },
  { id: "clock", title: "Telling the time", icon: "🕒", band: "K–2", make: () => {
    const h = rnd(1, 12), m = pick([0, 0, 30, 15, 45, 5 * rnd(1, 11)]);
    const words = timeWords(h, m), others = new Set([words]);
    while (others.size < 4) { const hh = rnd(1, 12), mm = pick([0, 30, 15, 45, m]); others.add(timeWords(hh, mm)); }
    return { skill: "Telling Time", prompt: "What time does the clock show?", pic: { kind: "clock", h, m },
      described: `A clock with the short hour hand ${m ? `between ${h} and ${h === 12 ? 1 : h + 1}` : `on ${h}`} and the long minute hand on ${m === 0 ? 12 : m / 5}.`,
      choices: shuffle([...others]), answer: words,
      explain: `The short hand gives the hour (${h}); the long hand points to ${m === 0 ? "12, so it is exactly on the hour" : `${m / 5}, and ${m / 5} × 5 = ${m} minutes`}. It is ${words}.` };
  } },
  { id: "coins", title: "Counting coins", icon: "🪙", band: "K–2", make: () => {
    const coins = Array.from({ length: rnd(2, 5) }, () => pick([1, 5, 10, 25])).sort((a, b) => b - a), total = coins.reduce((s, c) => s + c, 0);
    return { skill: "Money and Coins", prompt: "How many cents altogether?", pic: { kind: "coins", coins },
      described: `Coins: ${coins.map((c) => COIN_NAME[c]).join(", ")}.`, choices: numberChoices(total, 5, 1).map((c) => `${c}¢`), answer: `${total}¢`,
      explain: `Start with the biggest coins: ${coins.join(" + ")} = ${total} cents.` };
  } },
  { id: "shapes", title: "Name the shape", icon: "🔷", band: "K–2", make: () => {
    const [sides, name] = pick(SHAPES);
    const pic: Pic = { kind: "shape", sides, name };
    const described = `A shape with ${sides} straight sides.`;
    return Math.random() < 0.5
      ? { skill: "2D and 3D Shapes", prompt: "What is this shape called?", pic, described,
          choices: choicesOf(name, SHAPES.map((sh) => sh[1]).filter((x) => x !== name), () => pick(SHAPES)[1]), answer: name,
          explain: `It has ${sides} sides, so it is a ${name}.` }
      : { skill: "2D and 3D Shapes", prompt: "How many corners does this shape have?", pic, described,
          choices: numberChoices(sides, 2, 3), answer: String(sides), explain: `A ${name} has ${sides} sides and ${sides} corners: count them around.` };
  } },
  { id: "ruler", title: "How long?", icon: "📏", band: "K–2", make: () => {
    const len = rnd(2, 12);
    return { skill: "Measuring Length", prompt: "How long is the pencil, in centimetres?", pic: { kind: "ruler", length: len },
      described: `A pencil lying along a ruler, starting at 0 and ending at ${len}.`, choices: numberChoices(len, 2, 1).map((c) => `${c} cm`), answer: `${len} cm`,
      explain: `It starts at 0 and ends at ${len}, so it is ${len} cm long.` };
  } },
  { id: "fraction", title: "What fraction?", icon: "🍕", band: "3–5", make: () => {
    const parts = pick([2, 3, 4, 5, 6, 8]), shaded = rnd(1, parts - 1), style = pick(["pie", "bar"] as const);
    const opts = new Set([`${shaded}/${parts}`, `${parts - shaded}/${parts}`, `${shaded}/${parts + 1}`, `1/${parts}`]);
    while (opts.size < 4) opts.add(`${rnd(1, 4)}/${rnd(5, 9)}`);
    return { skill: "Fractions", prompt: "What fraction is shaded?", pic: { kind: "fraction", parts, shaded, style },
      described: `A ${style === "pie" ? "circle" : "bar"} cut into ${parts} equal parts with ${shaded} shaded.`, choices: shuffle([...opts]), answer: `${shaded}/${parts}`,
      explain: `${parts} equal parts make the bottom number; ${shaded} shaded is the top: ${shaded}/${parts}.` };
  } },
  { id: "equivalent", title: "Equal fractions", icon: "🟰", band: "3–5", make: () => {
    const b = pick([2, 3, 4, 5]), a = rnd(1, b - 1), k = rnd(2, 4);
    const ans = `${a * k}/${b * k}`, opts = new Set([ans, `${a + k}/${b + k}`, `${a * k}/${b + k}`, `${a}/${b * k}`]);
    while (opts.size < 4) opts.add(`${rnd(1, 5)}/${rnd(6, 12)}`);
    return { skill: "Equivalent Fractions", prompt: `Which fraction is equal to ${a}/${b}?`, pic: { kind: "fractions2", a: [a, b] },
      described: `A bar showing ${a} of ${b} equal parts shaded.`, choices: shuffle([...opts]), answer: ans,
      explain: `Multiply top and bottom by the same number (${k}): ${a}×${k} / ${b}×${k} = ${ans}. Cutting each part into ${k} keeps the same amount shaded.` };
  } },
  { id: "array", title: "Arrays: multiply", icon: "🟦", band: "3–5", make: () => {
    const rows = rnd(2, 9), cols = rnd(2, 9);
    return { skill: "Multiplication", prompt: `${rows} rows of ${cols}. How many in all?`, pic: { kind: "array", rows, cols },
      described: `Dots in ${rows} rows with ${cols} in each row.`, choices: numberChoices(rows * cols, Math.max(rows, cols), 1), answer: String(rows * cols),
      explain: `${rows} × ${cols} = ${rows * cols}. Turn it sideways and it is ${cols} × ${rows}: the same total.` };
  } },
  { id: "area", title: "Area and perimeter", icon: "🟩", band: "3–5", make: () => {
    const w = rnd(2, 9), h = rnd(2, 7), area = Math.random() < 0.5;
    const ans = area ? w * h : 2 * (w + h);
    return { skill: "Area and Perimeter", prompt: area ? "What is the area, in square units?" : "What is the perimeter, in units?", pic: { kind: "rect", w, h },
      described: `A rectangle ${w} squares long and ${h} squares tall.`, choices: choicesOf(String(ans), [String(area ? 2 * (w + h) : w * h), String(w + h)], () => String(ans + rnd(-4, 4))), answer: String(ans),
      explain: area ? `Area counts the squares inside: ${w} × ${h} = ${ans}.` : `Perimeter is the distance around: ${w} + ${h} + ${w} + ${h} = ${ans}.` };
  } },
  { id: "round", title: "Rounding", icon: "🎯", band: "3–5", make: () => {
    const to = pick([10, 100]), n = to === 10 ? rnd(11, 99) : rnd(110, 990), ans = Math.round(n / to) * to;
    return { skill: "Rounding and Estimation", prompt: `Round ${n} to the nearest ${to}.`, pic: { kind: "numberline", from: Math.floor(n / to) * to, to: Math.floor(n / to) * to + to, mark: n, step: to / 10 },
      described: `A number line from ${Math.floor(n / to) * to} to ${Math.floor(n / to) * to + to}, with ${n} marked.`,
      choices: choicesOf(String(ans), [String(Math.floor(n / to) * to), String(Math.floor(n / to) * to + to), String(ans + to)], () => String(ans + to * rnd(2, 4))), answer: String(ans),
      explain: `${n} is closer to ${ans} (halfway is ${Math.floor(n / to) * to + to / 2}; at halfway we round up).` };
  } },
  { id: "decimal", title: "Decimals", icon: "💯", band: "3–5", make: () => {
    const s = rnd(1, 99), ans = (s / 100).toFixed(2);
    const opts = new Set([ans, (s / 10).toFixed(1), `0.${String(s).padStart(2, "0").split("").reverse().join("")}`, ((s + 10) / 100).toFixed(2)]);
    while (opts.size < 4) opts.add((rnd(1, 99) / 100).toFixed(2));
    return { skill: "Decimals", prompt: "What decimal is shaded?", pic: { kind: "hundredths", shaded: s },
      described: `A 10 by 10 grid of 100 squares with ${s} shaded.`, choices: shuffle([...opts]).slice(0, 4), answer: ans,
      explain: `${s} out of 100 is ${s} hundredths: ${ans}. Each full column of 10 is one tenth.` };
  } },
  { id: "factors", title: "Factors", icon: "🧩", band: "3–5", make: () => {
    const n = pick([12, 18, 20, 24, 30, 36, 28, 15, 16]), divisors = Array.from({ length: n }, (_, i) => i + 1).filter((d) => n % d === 0 && d > 1 && d < n);
    const f = pick(divisors), wrong = shuffle(Array.from({ length: 12 }, (_, i) => i + 2).filter((d) => n % d !== 0)).slice(0, 3);
    // Rows of five, not f rows: an array of f rows would give the answer away.
    const groups: number[] = [];
    for (let left = n; left > 0; left -= 5) groups.push(Math.min(5, left));
    return { skill: "Factors and Multiples", prompt: `Which number is a factor of ${n}?`, pic: { kind: "dots", groups, emoji: "●" },
      described: `${n} dots in rows of five. Can they be split into equal rows with none left over?`, choices: shuffle([f, ...wrong]).map(String), answer: String(f),
      explain: `${n} = ${f} × ${n / f}: ${n} dots make ${f} equal rows, so ${f} divides ${n} with nothing left over.` };
  } },
  { id: "volume", title: "Volume of a box", icon: "📦", band: "3–5", make: () => {
    const l = rnd(2, 5), w = rnd(2, 4), h = rnd(1, 4);
    return { skill: "Volume and Capacity", prompt: "How many unit cubes fill the box?", pic: { kind: "cubes", l, w, h },
      described: `A box ${l} cubes long, ${w} cubes wide and ${h} cubes tall.`, choices: numberChoices(l * w * h, 6, 1), answer: String(l * w * h),
      explain: `One layer is ${l} × ${w} = ${l * w} cubes; ${h} layer${h > 1 ? "s" : ""} make ${l * w * h}.` };
  } },
];

