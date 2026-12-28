import { test, expect } from "@playwright/test";

// Automated baseline accessibility smoke checks (IMP3-002).
test.describe("Baseline accessibility smoke checks", () => {
  for (const path of ["/", "/status"]) {
    test(`page ${path} has valid lang, title, and accessible buttons`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("lang", /.+/);
      const title = await page.title();
      expect(title.trim().length).toBeGreaterThan(0);

      const unlabeledButtons = await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll("button"));
        return btns
          .filter((b) => b.offsetParent !== null)
          .filter((b) => {
            const text = (b.textContent || "").trim();
            const aria = (b.getAttribute("aria-label") || "").trim();
            const titleAttr = (b.getAttribute("title") || "").trim();
            return !text && !aria && !titleAttr;
          }).length;
      });
      expect(unlabeledButtons).toBe(0);
    });
  }
});
