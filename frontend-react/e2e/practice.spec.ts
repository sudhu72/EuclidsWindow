import { test, expect } from "@playwright/test";

// Solve became Practice's "Your own problem"; old #solve links land there.
test("own problem opens the Want / Have / Plan grid", async ({ page }) => {
  await page.goto("/app/#solve");
  await expect(page.locator(".pr-own h4")).toContainText("Your own problem");
  await page.locator('.pr-own textarea[aria-label="Your problem"]').fill("how many ways to make change for a dollar");
  await page.locator(".pr-own button.send", { hasText: "Start" }).click();
  await expect(page.locator(".pr-problem")).toContainText("change for a dollar");
  for (const box of ["Want", "Have", "Plan", "Working"]) {
    await expect(page.locator(`textarea[aria-label="${box}"]`)).toBeVisible();
  }
});

test("Library lists uploaded documents", async ({ page }) => {
  await page.goto("/app/#library");
  await expect(page.locator('input[type="file"]')).toBeVisible();
  await expect(page.locator("h4", { hasText: "Your library" })).toBeVisible();
});
