import { test, expect } from "@playwright/test";

// The library is shared by the whole server: learners search and browse it;
// adding and removing is the administrator's (not exercised here, since
// registering on a fresh server would make the test account the admin).
test("learners see a searchable reference library, without upload or remove", async ({ page }) => {
  await page.goto("/app/#library");
  await expect(page.locator(".lesson-bar strong", { hasText: "Reference library" })).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.locator(".lib-web")).toHaveCount(0);
  await expect(page.locator(".lib-list button", { hasText: "remove" })).toHaveCount(0);
  await expect(page.locator('input[aria-label="Search inside the library\'s documents"]')).toBeVisible();
});
