import { test, expect } from "@playwright/test";
import { axeViolations } from "./helpers";

test("Where maths is used: browse a field, open a use, try its problem", async ({ page }) => {
  await page.goto("/app/#uses");
  await expect(page.locator("h3", { hasText: "Where maths is used" })).toBeVisible();
  await page.locator(".chips .chip", { hasText: "Medicine & biology" }).click();
  await expect(page.getByRole("heading", { name: /Medicine & biology/ })).toBeVisible();
  await page.locator(".uses-item").first().click();
  const open = page.locator(".use-card[open]");
  await expect(open).toHaveCount(1);
  await expect(open.locator(".use-field-name")).toHaveText("Medicine & biology");
  await open.getByRole("button", { name: "Show the answer" }).click();
  await expect(open.locator(".use-answer")).toBeVisible();
  expect(await axeViolations(page, ".where-used")).toEqual([]);
});

test("search finds eigenvalues in the real world", async ({ page }) => {
  await page.goto("/app/#uses");
  await page.getByRole("searchbox").fill("eigen");
  await expect(page.locator(".uses-item-concept", { hasText: "Eigenvalues" }).first()).toBeVisible();
});

test("the Concept Graph lists a concept's uses and opens one", async ({ page }) => {
  await page.goto("/app/#concepts");
  const find = page.getByPlaceholder("Find a concept…");
  await find.fill("Topology");
  await find.press("Enter");
  const line = page.locator(".cg-room", { hasText: "Where it’s used" });
  await expect(line).toBeVisible();
  await line.locator("button").first().click();
  await expect(page.getByRole("heading", { name: "Where Topology is used" })).toBeVisible();
  await expect(page.locator(".use-card[open]")).toHaveCount(1);
});

test("Today shows maths in the world, and Labs links to the index", async ({ page }) => {
  await page.goto("/app/#today");
  await expect(page.locator(".daily-use h4")).toContainText("Maths in the world");
  await page.locator(".daily-use").getByRole("button", { name: "See how, and try it →" }).click();
  await expect(page.locator(".use-card[open]")).toHaveCount(1);
  await page.goto("/app/#labs");
  await page.locator(".lab-card", { hasText: "Where maths is used" }).click();
  await expect(page.locator("h3", { hasText: "Where maths is used" })).toBeVisible();
});

test("the fallacy field guide: read one, then spot one", async ({ page }) => {
  await page.goto("/app/#uses");
  await page.locator(".chips .chip", { hasText: "Society & reasoning" }).click();
  await page.locator(".uses-callout").getByRole("button", { name: "fallacy field guide" }).click();
  await expect(page.getByRole("heading", { name: "Fallacy field guide" })).toBeVisible();
  await page.getByRole("button", { name: "Cause and chance" }).click();
  await page.locator(".fg-card summary", { hasText: "Ignoring the base rate" }).click();
  await expect(page.locator(".fg-card[open]")).toContainText("Bayes");
  expect(await axeViolations(page, ".fallacy-guide")).toEqual([]);

  await page.getByRole("button", { name: "Spot the fallacy" }).click();
  // try options until the right one: wrong ones are marked, the right one explains itself
  const options = page.locator(".fg-option");
  for (let i = 0; i < 4; i++) {
    const o = options.nth(i);
    if (await o.isDisabled()) continue;
    await o.click();
    if (await page.locator(".fg-feedback.right").isVisible()) break;
  }
  await expect(page.locator(".fg-feedback.right")).toContainText("A fair reply");
  await expect(page.locator(".fg-progress")).toContainText("1 of 30 spotted overall");
  await page.getByRole("button", { name: "Next passage →" }).click();
  await expect(page.locator(".fg-feedback")).toHaveCount(0);
});
