import { test, expect } from "@playwright/test";
import { axeViolations, I1, noPrereqLookup, openRoomProblem, say } from "./helpers";

test("the room lists its problems, postulates first, and is accessible", async ({ page }) => {
  await page.goto("/app/#compass");
  await expect(page.locator(".cr-card")).toHaveCount(45);
  await expect(page.locator(".cr-group h3").first()).toHaveText("The postulates");
  expect(await axeViolations(page)).toEqual([]);
});

test("I.1 built from commands is a construction: it holds when the givens move", async ({ page }) => {
  await openRoomProblem(page, "An equilateral triangle");
  for (const c of I1) await say(page, c);
  // each step is written as its reason, with the postulate it uses
  await expect(page.locator(".cr-log li").first()).toContainText("Postulate 3");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.locator(".cr-verdict.ok")).toContainText("Q.E.F.");
  await expect(page.locator(".cr-verdict")).toContainText("4 moves: par");
  // the solve is on the learner's map on the server, not only in this browser
  await expect.poll(async () => page.evaluate(() => fetch("/api/learning/constructions").then((r) => r.json()))).toHaveProperty("i1", 4);
  expect(await axeViolations(page)).toEqual([]);
});

test("a point placed by eye, or exactly half-way, is caught", async ({ page }) => {
  await openRoomProblem(page, "An equilateral triangle");
  await say(page, "point C at 50 19.019237886");
  await say(page, "segment C A");
  await say(page, "segment C B");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.locator(".cr-verdict.no")).toContainText("when the givens moved");

  await openRoomProblem(page, "Bisect a segment");
  await say(page, "point M on segment A B 0.5");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.locator(".cr-verdict.no")).toContainText("when the givens moved");
});

test("a construction you were shown counts only once rebuilt", async ({ page }) => {
  await openRoomProblem(page, "Postulate 3");
  await page.getByRole("button", { name: "A hint" }).click();
  await page.getByRole("button", { name: "Show me a construction" }).click();
  while (await page.getByRole("button", { name: /Next step/ }).count()) await page.getByRole("button", { name: /Next step/ }).click();
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.locator(".cr-verdict")).toContainText("To count it as yours, press Start over");
  await page.getByRole("button", { name: "Start over" }).click();
  await say(page, "circle A B");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.locator(".cr-verdict.ok")).toContainText("Q.E.F.");
});

test("a solved construction leads to its proof, and the proof back to the construction", async ({ page }) => {
  await noPrereqLookup(page);
  await openRoomProblem(page, "An equilateral triangle");
  for (const c of I1) await say(page, c);
  await page.getByRole("button", { name: "Check" }).click();
  await page.getByRole("button", { name: "Now prove it, step by step →" }).click();
  await expect(page.locator(".pr-problem")).toContainText("Why the construction gives an equilateral triangle");
  await expect(page.locator(".proof-row").first()).toBeVisible();
  await expect(page.locator(".pr-room")).toContainText("I.1 · An equilateral triangle");
});

test("everything works without a pointer: point buttons, crossings and a description", async ({ page }) => {
  await openRoomProblem(page, "An equilateral triangle");
  await page.getByRole("button", { name: "Compass", exact: true }).click();
  await page.getByRole("group", { name: "Choose the centre" }).getByRole("button", { name: "A", exact: true }).click();
  await page.getByRole("group", { name: "Choose a point the circle passes through" }).getByRole("button", { name: "B", exact: true }).click();
  await say(page, "circle B A");
  await expect(page.locator(".cr-pt.cross")).toHaveCount(2);
  await expect(page.locator(".cr-pt.cross").first()).toContainText(/upper|lower/);
  await page.getByRole("button", { name: "Describe the figure" }).click();
  await expect(page.locator(".cr-desc")).toContainText("circle A B: radius");
});
