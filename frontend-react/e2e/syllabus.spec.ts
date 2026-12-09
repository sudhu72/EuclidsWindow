import { test, expect, type Page } from "@playwright/test";
import { axeViolations, noPrereqLookup } from "./helpers";

// A small published syllabus, served by mocks so the test doesn't depend on
// what the local library holds. Both topics share the concept "limit".
const SYL = {
  id: "s1", title: "Test Calculus", source: "course.pdf", published: true, tags: ["bc only"], exclude_tags: ["bc only"],
  units: [{ id: "u1", number: "1", title: "Limits", topics: [
    { id: "u1t1", number: "1.1", title: "Defining limits", objectives: ["Represent limits analytically."], tags: [], concept: "limit", include: true },
    { id: "u1t2", number: "1.2", title: "Limit laws", objectives: ["Determine limits using algebraic properties."], tags: [], concept: "limit", include: true },
    { id: "u1t3", number: "1.3", title: "Improper limits", objectives: [], tags: ["bc only"], concept: "limit", include: true },
  ] }],
};
const TRACK = {
  id: "syllabus:s1", title: "Test Calculus", level: "teen", blurb: "Follows Test Calculus unit by unit.",
  stages: [{ title: "Unit 1: Limits", items: SYL.units[0].topics.slice(0, 2).map((t) => ({
    title: `${t.number} ${t.title}`, concept: "limit", concept_name: "Limit", topic: t.id,
    ask: `Teach me ${t.title} as in Test Calculus (Limits).`, practice: "syllabus", pick: `syllabus-topic:s1/${t.id}` })) }],
};

async function mock(page: Page) {
  await noPrereqLookup(page);
  await page.route("**/api/syllabi", (r) => r.fulfill({ json: [{ id: "s1", title: SYL.title, source: SYL.source, published: true, units: 1, topics: 2 }] }));
  await page.route("**/api/syllabi/s1", (r) => r.fulfill({ json: SYL }));
  await page.route("**/api/syllabi/s1/practice", (r) => r.fulfill({ json: { u1t1: 3, u1t2: 0 } }));
  await page.route("**/api/syllabi/s1/status", (r) => r.fulfill({ json: { u1t1: "solid", u1t2: "none" } }));
  // the shared concept is solid: a concept-based mark would tick both topics
  await page.route("**/api/learning/mastery", (r) => r.fulfill({ json: [
    { key: "limit", concept_id: "limit", name: "Limit", mastery: 1, status: "solid", checks: 3, studied: 0, last_seen: "2026-12-09T10:00:00", days_since: 0, subject: "calculus" }] }));
  await page.route("**/api/paths", async (r) => {
    const real = await (await r.fetch()).json();
    await r.fulfill({ json: { tracks: [...real.tracks.filter((t: { id: string }) => !t.id.startsWith("syllabus:")), TRACK] } });
  });
  await page.route("**/api/practice/next?*", async (r) => {
    const url = new URL(r.request().url());
    if (url.searchParams.get("source") !== "syllabus") return r.fallback();
    await r.fulfill({ json: {
      id: "syl/s1/u1t2/abc", source: "syllabus", source_label: "Written for Test Calculus, topic 1.2 Limit laws", source_url: "",
      subject: "Test Calculus · 1.2 Limit laws", difficulty: "", text: "Find $\\lim_{x \\to 2} (3x + 1)$.",
      note: "This assesses: Determine limits using algebraic properties." } });
  });
}

test("a syllabus path marks each topic on its own evidence, not the shared concept", async ({ page }) => {
  await mock(page);
  await page.goto("/app/#paths");
  await page.getByRole("tab", { name: "Test Calculus" }).click();
  await expect(page.locator(".path-stage h4").first()).toContainText("1/2 solid");
  await expect(page.locator(".path-item", { hasText: "1.1 Defining limits" }).locator(".path-mark")).toHaveClass(/solid/);
  await expect(page.locator(".path-item", { hasText: "1.2 Limit laws" }).locator(".path-mark")).not.toHaveClass(/solid/);
});

test("a topic's Practise opens practice written for its objectives", async ({ page }) => {
  await mock(page);
  await page.goto("/app/#paths");
  await page.getByRole("tab", { name: "Test Calculus" }).click();
  await page.locator(".path-item", { hasText: "1.2 Limit laws" }).getByRole("button", { name: "Practise" }).click();
  await expect(page.locator(".pr-problem")).toContainText("Written for Test Calculus, topic 1.2 Limit laws");
  await expect(page.locator(".pr-problem")).toContainText("This assesses: Determine limits using algebraic properties.");
});

test("the syllabus page shows units, scope and practice ready per topic", async ({ page }) => {
  await mock(page);
  await page.goto("/app/#syllabi");
  await page.locator(".syl-list button", { hasText: "Test Calculus" }).click();
  await expect(page.locator(".syl-unit")).toHaveCount(1);
  // the "bc only" topic is out of scope, said in words (not only by styling)
  await expect(page.locator(".syl-topics li.out")).toHaveCount(1);
  await expect(page.locator(".syl-topics li.out .syl-out")).toHaveText("out of scope");
  await expect(page.locator(".syl-topics li", { hasText: "Defining limits" }).locator(".syl-ready")).toHaveText("3 ready");
  expect(await axeViolations(page)).toEqual([]);
});
