import { test, expect, type Page } from "@playwright/test";
import { axeViolations } from "./helpers";

// Translation and the tutor are mocked: these test the app's behaviour, not
// the model (which is slow, and is checked by the backend's own tests).
async function mock(page: Page) {
  await page.route("**/api/translate", async (route) => {
    const { text, lang } = route.request().postDataJSON() as { text: string; lang: string };
    await route.fulfill({ json: { text: `[${lang}] ${text}`, lang } });
  });
  await page.route("**/api/ai/tutor/stream", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: [
        { meta: { source: "llm", learner_level: "teen", library_grounded: false, sources: [] } },
        { t: "The derivative of $x^2$ is $2x$." },
        { done: true, takeaways: [], next_questions: [] },
      ].map((f) => `data: ${JSON.stringify(f)}\n\n`).join(""),
    }));
}

test("the 🌐 button shows text in the chosen language, marked for screen readers", async ({ page }) => {
  await mock(page);
  await page.goto("/app/#compass");
  await page.getByLabel("Language for read-aloud and translation").selectOption("hi");
  await page.locator(".cr-card-title", { hasText: "An equilateral triangle" }).first().click();
  await page.getByRole("button", { name: "Why it works" }).click();
  await expect(page.locator(".cr-why").getByRole("button", { name: "Read this aloud in हिन्दी" })).toBeVisible();
  await page.locator(".cr-why").getByRole("button", { name: "Show this in हिन्दी" }).click();
  await expect(page.locator(".tr-text")).toContainText("[hi] C lies on the circle");
  await expect(page.locator(".tr-text")).toHaveAttribute("lang", "hi-IN");
  expect(await axeViolations(page, ".tr-panel")).toEqual([]);
  // the panel's own picker re-translates, and the app-wide choice follows
  await page.locator("#tr-lang").selectOption("ta");
  await expect(page.locator(".tr-text")).toContainText("[ta] C lies on the circle");
  await expect(page.getByLabel("Language for read-aloud and translation")).toHaveValue("ta");
});

test("a finished answer is shown translated, with the English a click away", async ({ page }) => {
  await mock(page);
  await page.goto("/app/#chat");
  await page.getByLabel("Language for read-aloud and translation").selectOption("hi");
  const auto = page.getByLabel("🌐 Answers in हिन्दी");
  await expect(auto).toBeChecked();
  await page.locator(".askbox input").fill("What is the derivative of x squared?");
  await page.locator(".askbox button.send").click();
  const answer = page.locator(".ask-thread .tr-auto").last();
  await expect(answer.locator('[lang="hi-IN"]')).toContainText("[hi] The derivative of");
  await expect(answer.locator(".katex").first()).toBeVisible(); // the maths still renders
  await answer.getByRole("button", { name: "Show the English" }).click();
  await expect(answer.locator('[lang="en"]')).toContainText("The derivative of");
  await auto.uncheck();
  await expect(page.locator(".ask-thread .tr-auto")).toHaveCount(0);
});

test("in English there is no translation clutter", async ({ page }) => {
  await page.goto("/app/#compass");
  await page.getByLabel("Language for read-aloud and translation").selectOption("en");
  await expect(page.locator(".tr-open, .tr-panel")).toHaveCount(0);
  await page.locator(".cr-card-title", { hasText: "An equilateral triangle" }).first().click();
  await page.getByRole("button", { name: "Why it works" }).click();
  await expect(page.getByRole("button", { name: /Show this in/ })).toHaveCount(0);
});
