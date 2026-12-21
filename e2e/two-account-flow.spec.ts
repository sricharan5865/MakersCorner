import { test, expect } from "@playwright/test"

test.describe("Two-account Employer ↔ Candidate acceptance flow", () => {
  test("isolated employer and candidate sessions load core cross-portal pages without errors", async ({
    browser,
  }) => {
    const employerCtx = await browser.newContext()
    const candidateCtx = await browser.newContext()
    const employerPage = await employerCtx.newPage()
    const candidatePage = await candidateCtx.newPage()

    const errors: string[] = []
    employerPage.on("pageerror", (err) => errors.push(`[employer] ${err.message}`))
    candidatePage.on("pageerror", (err) => errors.push(`[candidate] ${err.message}`))

    try {
      // 1. Employer portal login via seeded dev quick login
      await employerPage.goto("/?login=1")
      const employerBtn = employerPage.getByRole("button", { name: /ispatial/i }).first()
      if (!(await employerBtn.isVisible().catch(() => false))) {
        const loginBtn = employerPage.getByRole("button", { name: /^login$/i }).first()
        if (await loginBtn.isVisible().catch(() => false)) await loginBtn.click()
      }
      if (!(await employerBtn.isVisible().catch(() => false))) {
        test.skip(true, "Dev quick login buttons not visible in this environment")
      }
      await employerBtn.click()
      await employerPage.waitForURL(/\/employer/)

      for (const route of [
        "/employer/jobs",
        "/employer/pipeline",
        "/employer/assessments",
        "/employer/offers",
        "/employer/onboarding",
      ]) {
        await employerPage.goto(route)
        await expect(employerPage.locator("body")).not.toContainText(/404 · Page Not Found/i)
      }

      // 2. Candidate portal login in a separate isolated browser context
      await candidatePage.goto("/?login=1")
      const candidateBtn = candidatePage.getByRole("button", { name: /sri charan/i }).first()
      if (!(await candidateBtn.isVisible().catch(() => false))) {
        const loginBtn = candidatePage.getByRole("button", { name: /^login$/i }).first()
        if (await loginBtn.isVisible().catch(() => false)) await loginBtn.click()
      }
      await candidateBtn.click()
      await candidatePage.waitForURL(/\/candidate/)

      for (const route of [
        "/candidate/jobs",
        "/candidate/applications",
        "/candidate/interviews",
        "/candidate/assessments",
        "/candidate/offers",
        "/candidate/onboarding",
      ]) {
        await candidatePage.goto(route)
        await expect(candidatePage.locator("body")).not.toContainText(/404 · Page Not Found/i)
      }

      expect(errors).toEqual([])
    } finally {
      await employerCtx.close()
      await candidateCtx.close()
    }
  })
})
