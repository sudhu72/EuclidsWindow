// Screen-reader announcements. Streamed answers, feedback and scores appear
// without a page change, so a screen reader says nothing unless told. Two
// visually hidden live regions (polite for results, assertive for errors)
// are created once; announce() puts a short plain-text message in one.
// Streaming text is never put in a live region token by token: that would
// make the reader chatter. Announce once, when the content is complete.

let regions: { polite: HTMLElement; assertive: HTMLElement } | null = null;

function region(kind: "polite" | "assertive"): HTMLElement {
  if (!regions) {
    const make = (live: "polite" | "assertive") => {
      const el = document.createElement("div");
      el.className = "sr-only";
      el.setAttribute("aria-live", live);
      el.setAttribute("aria-atomic", "true");
      el.setAttribute("role", live === "assertive" ? "alert" : "status");
      document.body.appendChild(el);
      return el;
    };
    regions = { polite: make("polite"), assertive: make("assertive") };
  }
  return regions[kind];
}

/** Markdown/LaTeX to something a speech engine reads sensibly. */
export function plainText(md: string, limit = 400): string {
  const text = md
    .replace(/\$\$?([^$]+)\$\$?/g, "$1")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/[#*_`>{}|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? `${text.slice(0, limit).replace(/\s\S*$/, "")}…` : text;
}

export function announce(message: string, assertive = false): void {
  if (typeof document === "undefined" || !message) return;
  const el = region(assertive ? "assertive" : "polite");
  // Clearing first makes a repeated identical message announce again.
  el.textContent = "";
  window.setTimeout(() => {
    el.textContent = message;
  }, 60);
}

/** Move keyboard / screen-reader focus to new content without scrolling twice. */
export function focusNew(el: HTMLElement | null): void {
  if (!el) return;
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: false });
}
