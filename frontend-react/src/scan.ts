// Switch scanning over the whole app, for learners who use one or two
// switches (most switch interfaces send Space and Enter).
//
// Two levels, so no control is more than a few steps away: the highlight
// moves over *groups* (the top bar, a row of chips, a form, a card...), a
// press enters the group, then it moves over that group's controls and a
// press picks one. A group with one control picks it straight away. Going
// twice round a group without a pick returns to the groups.
//   auto: the highlight moves on a timer; any switch press picks
//   step: Space moves, Enter picks
// Picking a text field focuses it and, for voice users, starts dictation
// (the access dock listens for "ew:dictate"). The page is re-read at every
// step, so new answers and opened panels join the scan as they appear.

import { accessProfile, onAccessChange, type AccessProfile } from "./access";
import { voice } from "./voice";

const CONTROL = [
  "button", "a[href]", "summary", "select", "input:not([type=hidden])", "textarea", "math-field",
  "[role=button]", "[role=tab]", "[contenteditable=true]",
].join(",");
const GROUP = [
  "header", "nav", "form", "fieldset", "[role=group]", "[role=tablist]", "[role=dialog]",
  ".chips", ".lesson-bar", "section", "aside", "details", "article",
].join(",");
const TEXT = "input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, math-field, [contenteditable=true]";

let stop: (() => void) | null = null;

function visible(el: Element): boolean {
  const h = el as HTMLElement;
  if ((h as HTMLButtonElement).disabled || h.getAttribute("aria-disabled") === "true" || h.closest("[hidden],[inert],[aria-hidden=true]")) return false;
  const r = h.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(h).visibility !== "hidden";
}

/** The page's controls, grouped by their nearest grouping ancestor, in reading order. */
function groups(): Element[][] {
  const out = new Map<Element, Element[]>();
  for (const el of document.querySelectorAll(CONTROL)) {
    if (!visible(el) || el.closest(".keypad-scan")) continue;
    // A label wrapping a checkbox scans as the checkbox.
    const g = el.parentElement?.closest(GROUP) ?? document.body;
    if (!out.has(g)) out.set(g, []);
    out.get(g)!.push(el);
  }
  return [...out.values()];
}

function name(el: Element): string {
  const h = el as HTMLElement;
  const label = h.getAttribute("aria-label") || h.title || (h as HTMLInputElement).placeholder || h.innerText || "";
  return label.replace(/\s+/g, " ").trim().slice(0, 80) || el.tagName.toLowerCase();
}

function groupName(g: Element[]): string {
  const box = g[0].parentElement?.closest(GROUP);
  const label = box?.getAttribute("aria-label") || box?.querySelector("h1,h2,h3,h4,h5,legend,summary")?.textContent;
  return (label?.trim() || g.slice(0, 3).map(name).join(", ")).slice(0, 90);
}

export function installScan(): void {
  stop?.();
  stop = null;
  const run = (p: AccessProfile) => {
    stop?.();
    stop = p.scan === "off" ? null : start(p);
  };
  run(accessProfile());
  onAccessChange(run);
}

function start(p: AccessProfile): () => void {
  let level: "group" | "item" = "group";
  let gi = -1;
  let ii = -1;
  let laps = 0;
  let lit: Element[] = [];
  document.body.classList.add("scanning");

  const say = (t: string) => {
    if (p.scanSpeak) { voice.cancel(); void voice.speak(t); }
  };
  const light = (els: Element[]) => {
    lit.forEach((e) => e.classList.remove("scan-hi", "scan-group"));
    lit = els;
    els.forEach((e) => e.classList.add("scan-group"));
    (els[0] as HTMLElement | undefined)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const advance = () => {
    const gs = groups();
    if (!gs.length) return;
    if (level === "group") {
      gi = (gi + 1) % gs.length;
      light(gs[gi]);
      say(gs[gi].length > 1 ? `${groupName(gs[gi])}, ${gs[gi].length} choices` : name(gs[gi][0]));
    } else {
      const items = gs[gi] ?? [];
      ii += 1;
      if (ii >= items.length) {
        ii = 0;
        laps += 1;
        if (laps >= 2 || !items.length) { level = "group"; gi -= 1; return advance(); }
      }
      level = "item";
      lit.forEach((e) => e.classList.remove("scan-hi", "scan-group"));
      lit = [items[ii]];
      items[ii].classList.add("scan-hi");
      (items[ii] as HTMLElement).scrollIntoView?.({ block: "nearest", inline: "nearest" });
      say(name(items[ii]));
    }
  };

  const pick = (el: Element) => {
    lit.forEach((e) => e.classList.remove("scan-hi", "scan-group"));
    lit = [];
    level = "group";
    gi -= 1; // the next step re-reads the page and lands on the same group
    if (el.matches(TEXT)) {
      (el as HTMLElement).focus();
      if (accessProfile().voice) window.dispatchEvent(new CustomEvent("ew:dictate"));
    } else (el as HTMLElement).click();
  };

  const select = () => {
    const gs = groups();
    if (level === "group") {
      const g = gs[gi];
      if (!g) return advance();
      if (g.length === 1) return pick(g[0]);
      level = "item";
      ii = -1;
      laps = 0;
      advance();
    } else {
      const el = gs[gi]?.[ii];
      if (el) pick(el);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    if (p.scan === "step" && e.key === " ") advance();
    else select();
  };
  window.addEventListener("keydown", onKey, true);
  const timer = p.scan === "auto" ? window.setInterval(advance, p.scanSpeed) : 0;
  if (p.scan === "step") advance();

  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.clearInterval(timer);
    lit.forEach((e) => e.classList.remove("scan-hi", "scan-group"));
    document.body.classList.remove("scanning");
  };
}
