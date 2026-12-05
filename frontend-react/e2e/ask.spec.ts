import { test, expect } from "@playwright/test";

test("shell renders with Today and Learn tabs", async ({ page }) => {
  await page.goto("/app/");
  await expect(page.locator(".brand")).toContainText("Euclid");
  await expect(page.locator(".tab", { hasText: "Today" })).toBeVisible();
  await expect(page.locator(".tab", { hasText: "Learn" })).toBeVisible();
});

// Chat became Learn's Ask mode; old #chat links land there.
test("Ask streams answers into a thread and renders KaTeX", async ({ page }) => {
  await page.goto("/app/#chat");
  await expect(page.locator("h3", { hasText: "Ask the tutor" })).toBeVisible();
  await expect(page.locator(".ask-aloud")).toContainText("Read answers aloud");

  const input = page.locator(".askbox input");
  await input.fill("State the Pythagorean theorem and give its formula.");
  await page.locator(".askbox button.send").click();

  const answer = page.locator(".ask-thread .bubble.assistant").last();
  await expect(answer).toBeVisible({ timeout: 120_000 });
  const text = (await answer.textContent()) ?? "";
  expect(text).toMatch(/pythag/i);
  await expect(answer.locator(".katex").first()).toBeVisible();
  await expect(page.locator(".ask-thread .bubble.user")).toHaveCount(1);
});
