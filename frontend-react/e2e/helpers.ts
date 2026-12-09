import { expect, type Page } from "@playwright/test";
import path from "node:path";

/** WCAG 2.1 AA violations on the page (or a part of it), with axe-core from node_modules. */
export async function axeViolations(page: Page, selector?: string): Promise<string[]> {
  // Playwright runs from frontend-react (see playwright.config.ts)
  await page.addScriptTag({ path: path.resolve(process.cwd(), "node_modules/axe-core/axe.min.js") });
  return page.evaluate(async (sel) => {
    const axe = (window as unknown as { axe: { run: (ctx: unknown, opts: unknown) => Promise<{ violations: { id: string }[] }> } }).axe;
    const r = await axe.run(sel ? document.querySelector(sel) : document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } });
    return r.violations.map((v) => v.id);
  }, selector ?? null);
}

/** A Compass Room step, typed into its command line. */
export async function say(page: Page, command: string): Promise<void> {
  const box = page.locator("#cr-cmd");
  await box.fill(command);
  await box.press("Enter");
  await expect(box).toHaveValue(""); // cleared only when the step was taken
}

export async function openRoomProblem(page: Page, title: string): Promise<void> {
  // via another page, so the room opens on its menu even when it is already showing a problem
  await page.goto("/app/#labs");
  await page.goto("/app/#compass");
  await page.locator(".cr-card-title", { hasText: title }).first().click();
  await expect(page.locator(".cr-canvas")).toBeVisible();
}

/**
 * Opening a Practice problem looks up its prerequisites with the large
 * problem-solving model; in a test that only follows a link, that call just
 * loads the model and slows the tutor tests that run after it. Answer it here.
 */
export async function noPrereqLookup(page: Page): Promise<void> {
  await page.route("**/api/practice/prereqs?*", (route) => route.fulfill({ json: [] }));
}

export const I1 = ["circle A B", "circle B A", "meet circle A B / circle B A as C upper", "segment C A", "segment C B"];
