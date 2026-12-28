import { test, expect } from "@playwright/test";

// Core smoke test suite (IMP5-421).
test.describe("Core public smoke journey", () => {
  test("home page loads cleanly", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).toBeVisible();
    await expect(page).toHaveTitle(/MakersCorner/i);
  });

  test("public status page renders", async ({ page }) => {
    await page.goto("/status");
    await expect(page.locator("body")).toBeVisible();
  });
});
