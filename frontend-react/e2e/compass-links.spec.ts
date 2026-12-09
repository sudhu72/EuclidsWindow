import { test, expect } from "@playwright/test";

const openedOn = async (page: import("@playwright/test").Page, title: string) =>
  expect(page.locator(".cr .lesson-bar strong")).toContainText(title);

test("Euclid's Elements opens a proposition's construction", async ({ page }) => {
  await page.goto("/app/#euclid");
  await page.locator(".lesson-body select").first().selectOption("I.1");
  await expect(page.locator(".euc-node h4")).toContainText("I.1");
  await page.getByRole("button", { name: "Construct it in the Compass Room →" }).click();
  await openedOn(page, "An equilateral triangle");
});

test("the geometry learning path opens each stop's construction", async ({ page }) => {
  await page.goto("/app/#paths");
  await page.getByRole("tab", { name: "Geometry, from the postulates" }).click();
  await page.getByRole("button", { name: "Construct: Postulate 5: the parallel postulate, in the Compass Room" }).click();
  await openedOn(page, "Postulate 5");
});

test("Today offers the next construction to build", async ({ page }) => {
  await page.goto("/app/#today");
  await expect(page.locator(".daily-room h4")).toContainText("Today's construction");
  await page.locator(".daily-room").getByRole("button", { name: "Construct it →" }).click();
  await expect(page.locator(".cr-canvas")).toBeVisible();
});

test("Labs has a card for the room", async ({ page }) => {
  await page.goto("/app/#labs");
  await page.locator(".lab-card", { hasText: "The Compass Room" }).click();
  await expect(page.locator(".cr-card").first()).toBeVisible();
});

test("a Write figure can be carried into the room's free drawing", async ({ page }) => {
  await page.goto("/app/#write");
  await page.getByRole("tab", { name: "Geometry" }).click();
  for (const c of ["point A at 0 0", "point B at 4 0", "point C at 1 3", "triangle A B C", "circle C 2"]) {
    await page.getByLabel("Geometry command").fill(c);
    await page.getByLabel("Geometry command").press("Enter");
  }
  await expect(page.locator(".geo-room .set-hint")).toContainText("One step has no straightedge-and-compass equivalent");
  await page.getByRole("button", { name: "Take this figure to the Compass Room →" }).click();
  await openedOn(page, "Draw freely");
  await expect(page.locator(".cr-pt")).toHaveCount(3);
  // used once: free drawing afterwards starts blank
  await page.getByRole("button", { name: "← All constructions" }).click();
  await page.getByRole("button", { name: "Draw freely, with every tool →" }).click();
  await expect(page.locator(".cr-canvas")).toBeVisible();
  await expect(page.locator(".cr-pt")).toHaveCount(0);
});
