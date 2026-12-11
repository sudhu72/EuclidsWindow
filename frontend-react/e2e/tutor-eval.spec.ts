import { test, expect } from "@playwright/test";
import { axeViolations } from "./helpers";

const block = (correct: number) => ({ n: 2, correct, level_fit: 4, clarity: 4, failed: 0 });
const row = (id: string, correct: number | null, extra = {}) => ({
  id, area: id.startsWith("geo") ? "Geometry" : "Algebra", level: "teen", question: `Question ${id}`,
  text: "**An answer** with $x^2$.", ttft_s: 1.2, total_s: 14.0, timed_out: false, error: null, loops: false,
  grades: { claude: { correct: correct === 1 ? "yes" : "no", answers: true, level_fit: 4, clarity: 4, error: correct === 1 ? "" : "wrong angle" },
            local: { correct: "yes", answers: true, level_fit: 4, clarity: 4, error: "" } },
  verdict: { correct, level_fit: 4, clarity: 4, answers: true, disagree: correct === 0 },
  ...extra,
});
const REPORT = {
  id: "20261211-210000-abcd", created_at: "2026-12-11T21:00:00+00:00", model: "qwen3:4b-instruct", size: "quick", limit_s: 180,
  judges: { claude: "claude-haiku-4-5-20251001", local: "llama3.1:8b" }, judges_used: ["claude", "local"], notes: [],
  results: [row("alg-teen", 1), row("geo-college", 0), row("geo-adult", null, { timed_out: true, text: "", total_s: 181 })],
  summary: { ...block(0.33), n: 3, timeouts: 1, errors: 0, loops: 0, disagreements: 1, ttft_median_s: 1.2, total_median_s: 14, total_max_s: 14,
             by_area: { Algebra: block(1), Geometry: block(0) }, by_level: { teen: block(0.33) } },
  advice: [{ kind: "tuning", link: "tuning", finding: "Geometry: 0% correct against 33% overall.", action: "A tuning run with more Geometry examples may help." }],
};

test("the tutor model eval shows a run, its advice and each graded answer", async ({ page }) => {
  await page.route("**/api/eval/tutor/status", (r) => r.fulfill({ json: { running: false } }));
  await page.route("**/api/eval/tutor/runs?*", (r) => r.fulfill({ json: { runs: [{
    id: REPORT.id, created_at: REPORT.created_at, model: REPORT.model, size: "quick", n: 3, correct: 0.33,
    total_median_s: 14, timeouts: 1, loops: 0 }] } }));
  await page.route(`**/api/eval/tutor/runs/${REPORT.id}`, (r) => r.fulfill({ json: REPORT }));
  await page.goto("/app/#eval");

  const te = page.locator(".tutor-eval");
  await expect(te.locator(".te-meta")).toContainText("qwen3:4b-instruct");
  await expect(te.locator(".eval-stat", { hasText: "Correct" })).toContainText("33%");
  await expect(te.locator(".eval-stat", { hasText: "Timed out" })).toContainText("1");
  await expect(te.locator(".te-advice li")).toContainText("Geometry: 0% correct");

  // a wrong answer opens to show both judges' grades and the answer itself
  const wrong = te.locator(".te-answer", { hasText: "Question geo-college" });
  await expect(wrong).toHaveClass(/bad/);
  await wrong.locator("summary").click();
  await expect(wrong.locator(".te-grades")).toContainText("wrong angle");
  await expect(wrong.locator(".te-text strong")).toHaveText("An answer");
  await expect(te.locator(".te-answer", { hasText: "Question geo-adult" })).toContainText("timeout");
  expect(await axeViolations(page, ".tutor-eval")).toEqual([]);

  // the stored-lessons check no longer has a live mode
  await expect(page.getByRole("checkbox", { name: "Live" })).toHaveCount(0);

  await te.getByRole("button", { name: "Open Model tuning →" }).click();
  await expect(page).toHaveURL(/#settings$/);
});

test("starting a run shows its progress", async ({ page }) => {
  let started = false;
  await page.route("**/api/eval/tutor/runs?*", (r) => r.fulfill({ json: { runs: [] } }));
  await page.route("**/api/eval/tutor/status", (r) => r.fulfill({ json: started
    ? { running: true, phase: "answering", done: 2, total: 8, current: "Why is 7 × 8 the same as 8 × 7?" }
    : { running: false } }));
  await page.route("**/api/eval/tutor", async (r) => {
    expect(r.request().postDataJSON()).toEqual({ size: "quick", limit_s: 180, judges: ["claude", "local"], routing: true });
    started = true;
    await r.fulfill({ json: { running: true, phase: "loading the model", done: 0, total: 8, current: "" } });
  });
  await page.goto("/app/#eval");
  await page.getByLabel("Questions", { exact: true }).selectOption("quick");
  await page.getByRole("checkbox", { name: /Route by difficulty/ }).check();
  await page.getByRole("button", { name: "Evaluate the model" }).click();
  await expect(page.locator(".te-progress")).toContainText("Answering 3 of 8: Why is 7 × 8", { timeout: 6000 });
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
});
