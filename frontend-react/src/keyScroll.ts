// Keyboard scrolling for the whole app.
//
// The app is fixed to the window's height and each page scrolls inside its
// own panel (.lesson-body and the like), not the document. Arrow keys, Page
// Up/Down, Home/End and Space scroll whatever holds keyboard focus, so after a
// click on a tab or a toolbar button (focus outside the panel, or on <body>)
// they did nothing. This sends those keys to the visible page's scroller,
// unless the focused element uses them itself (text boxes, menus, sliders,
// radio groups, tab bars, the Compass Room canvas ...).

const OWN_KEYS = "input, textarea, select, [contenteditable=''], [contenteditable='true'], [role=slider], [role=spinbutton], " +
  "[role=listbox], [role=menu], [role=menubar], [role=tablist], [role=radiogroup], [role=grid], [role=tree], [role=combobox], " +
  "[role=application], video, audio, .cr-canvas, .cg-svg, .mq-editable-field, math-field";

const STEP = 48;

function scroller(): HTMLElement | null {
  const main = document.getElementById("main");
  if (!main) return null;
  // the biggest visible element inside <main> that can scroll vertically
  let best: HTMLElement | null = null;
  let area = 0;
  for (const el of Array.from(main.querySelectorAll<HTMLElement>("*"))) {
    if (el.scrollHeight <= el.clientHeight + 2) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== "auto" && oy !== "scroll") continue;
    const r = el.getBoundingClientRect();
    const a = r.width * r.height;
    if (a > area && r.height > 0) { best = el; area = a; }
  }
  return best;
}

/** The nearest area around `el` that can scroll further in the direction asked (a panel, a list), if any. */
function scrollableAround(el: Element | null, down: boolean): HTMLElement | null {
  for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 2
        && (down ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0)) return n;
  }
  return null;
}

export function installKeyScroll(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const keys = ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "];
    if (!keys.includes(e.key)) return;
    const t = e.target as HTMLElement | null;
    const onPage = !t || t === document.body || t === document.documentElement;
    if (t && !onPage && t.closest(OWN_KEYS)) return;
    // Space, Home and End belong to buttons and links when they have focus.
    if ((e.key === " " || e.key === "Home" || e.key === "End") && !onPage) return;
    const down = ["ArrowDown", "PageDown", "End", " "].includes(e.key) && !(e.key === " " && e.shiftKey);
    // The browser doesn't reliably scroll the panel around a focused button, so do it here:
    // the nearest scrollable area around the focus, else the page's own scroller.
    const s = (t && !onPage && scrollableAround(t, down)) || scroller();
    if (!s) return;
    const page = Math.max(STEP, s.clientHeight * 0.85);
    const by = { ArrowDown: STEP, ArrowUp: -STEP, PageDown: page, PageUp: -page, " ": e.shiftKey ? -page : page }[e.key];
    e.preventDefault();
    if (e.key === "Home") s.scrollTo({ top: 0 });
    else if (e.key === "End") s.scrollTo({ top: s.scrollHeight });
    else s.scrollBy({ top: by ?? 0 });
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
