import { test, expect } from "@playwright/test";
import { axeViolations } from "./helpers";

const t = (cloud: number, local: number, stored: number, cost = 0) => ({
  calls: cloud + local + stored, input_tokens: 1000, output_tokens: 500, cost, unpriced: [],
  cloud_calls: cloud, local_calls: local, stored_calls: stored,
});
// 14 days: the first week mostly paid, the second mostly local
const daily = Array.from({ length: 14 }, (_, i) => ({
  day: `2026-12-${String(i + 1).padStart(2, "0")}`,
  ...(i < 7 ? t(6, 2, 2, 0.6) : t(1, 6, 3, 0.1)),
}));
const REPORT = {
  currency: "USD", today: t(1, 6, 3, 0.1), week: t(7, 42, 21, 0.7),
  period: { ...t(49, 56, 35, 4.9), days: 14 }, previous: { ...t(80, 10, 10, 8), days: 14 },
  month: { ...t(49, 56, 35, 4.9), projected_cost: 10, days_so_far: 14, days_in_month: 31 },
  daily,
  by_feature: [{ id: "ask", label: "Ask the tutor", ...t(10, 40, 35, 1), previous: t(40, 10, 10, 4) }],
  by_model: [
    { model: "claude-opus-5-5", local: false, stored: false, price: { input: 4, output: 20 }, ...t(49, 0, 0, 4.9) },
    { model: "local:qwen3:4b-instruct", local: true, stored: false, price: null, ...t(0, 56, 0) },
    { model: "stored:lesson", local: false, stored: true, price: null, ...t(0, 0, 35) },
  ],
  prices: { "claude-opus-5-5": { input: 4, output: 20, provider: "anthropic" } },
};

test("Usage shows local against paid, its trend, and stored answers", async ({ page }) => {
  await page.route("**/api/usage?*", (r) => r.fulfill({ json: REPORT }));
  await page.goto("/app/#usage");
  const split = page.locator(".usage-split");
  // (56 + 35) / 140 = 65% free, against 20 / 100 = 20% before
  await expect(split.locator(".usage-card", { hasText: "Answered free" })).toContainText("65%");
  await expect(split.locator(".usage-card", { hasText: "Answered free" })).toContainText("▲ 45 points");
  await expect(split.locator(".usage-card", { hasText: "Paid cloud calls" })).toContainText("▼ 39%");
  await expect(split.locator(".usage-stack li")).toHaveCount(14);
  await expect(split.locator(".usage-stack li").last()).toContainText("1 paid, 6 local, 3 stored, 90% free");
  const weeks = split.locator("table tbody tr");
  await expect(weeks).toHaveCount(2);
  await expect(weeks.nth(1)).toContainText("▲ 50 points"); // 40% free -> 90% free
  const ask = page.locator(".usage-table tr", { hasText: "Ask the tutor" });
  await expect(ask).toContainText("88%"); // (40 + 35) / 85
  await expect(page.locator(".usage-table tr", { hasText: "stored lessons (no model)" })).toContainText("free (no model)");
  expect(await axeViolations(page, ".usage-split")).toEqual([]);
});
