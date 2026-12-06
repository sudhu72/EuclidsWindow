// Dwell to click, for eye-gaze trackers, head pointers and anyone who can
// move a pointer but not press a button. Rest the pointer on a control and
// it is pressed after the dwell time; a ring fills to show the countdown.
//
// - The countdown resets only when the pointer moves to a different control,
//   so the small jitter of eye gaze doesn't restart it.
// - A control fires once, then waits for the pointer to leave it, so a
//   resting gaze can't click repeatedly.
// - Text fields (and maths lines) only take focus; they are never "clicked".
// - A surface marked data-dwell-position (the geometry canvas while a point
//   is picked up) is clicked where the pointer rests, and the countdown
//   restarts whenever the pointer moves to a new spot.

const CLICKABLE = [
  "button", "a[href]", "summary", "select", "label",
  "input[type=checkbox]", "input[type=radio]", "input[type=submit]",
  "[role=button]", "[role=tab]", "[role=menuitem]", "[role=gridcell]", ".chip", ".key",
].join(",");
const FOCUSABLE = "input, textarea, math-field, [contenteditable=true]";
const POSITION = "[data-dwell-position]";
const SPOT_PX = 14; // moving further than this on a position surface is a new spot

let installed: (() => void) | null = null;

export function dwellEnabled(): { on: boolean; ms: number } {
  try {
    return { on: localStorage.getItem("ew.dwell") === "1", ms: Number(localStorage.getItem("ew.dwellMs")) || 1200 };
  } catch {
    return { on: false, ms: 1200 };
  }
}

export function setDwell(on: boolean, ms: number): void {
  try {
    localStorage.setItem("ew.dwell", on ? "1" : "0");
    localStorage.setItem("ew.dwellMs", String(ms));
  } catch { /* this visit only */ }
  installDwell();
}

/** Start or stop dwell clicking to match the saved preference. */
export function installDwell(): void {
  installed?.();
  installed = null;
  const { on, ms } = dwellEnabled();
  if (!on) return;

  const ring = document.createElement("div");
  ring.className = "dwell-ring";
  ring.setAttribute("aria-hidden", "true");
  ring.style.setProperty("--dwell-ms", `${ms}ms`);
  document.body.appendChild(ring);

  let target: Element | null = null;
  let fired: Element | null = null;
  let timer = 0;
  let anchor: [number, number] = [0, 0];
  let last: [number, number] = [0, 0];

  const reset = () => {
    window.clearTimeout(timer);
    ring.classList.remove("on");
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return; // touch taps already click
    last = [e.clientX, e.clientY];
    const el = (e.target as Element | null)?.closest?.(`${CLICKABLE}, ${FOCUSABLE}, ${POSITION}`) ?? null;
    const usable = el && !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true";
    ring.style.left = `${e.clientX}px`;
    ring.style.top = `${e.clientY}px`;
    if (el === target) {
      // Same control: only a position surface restarts, and only for a new spot.
      if (!el?.matches(POSITION) || Math.hypot(e.clientX - anchor[0], e.clientY - anchor[1]) < SPOT_PX) return;
      fired = null;
    }
    target = usable ? el : null;
    if (fired && el !== fired) fired = null; // left the control that fired: it may fire again
    reset();
    if (!target || target === fired) return;
    anchor = [e.clientX, e.clientY];
    ring.classList.remove("on");
    void ring.offsetWidth; // restart the CSS animation
    ring.classList.add("on");
    timer = window.setTimeout(() => {
      ring.classList.remove("on");
      if (!target) return;
      fired = target;
      if (target.matches(FOCUSABLE)) (target as HTMLElement).focus();
      else if (target.matches(POSITION) || !(target instanceof HTMLElement)) {
        // A click event at the spot: position surfaces need to know where, and
        // SVG controls (geometry points) have no .click() method.
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: last[0], clientY: last[1] }));
      } else target.click();
    }, ms);
  };
  const onLeave = () => { target = null; reset(); };

  document.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("pointerleave", onLeave);
  window.addEventListener("blur", onLeave);
  installed = () => {
    reset();
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerleave", onLeave);
    window.removeEventListener("blur", onLeave);
    ring.remove();
  };
}
