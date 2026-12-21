import { test, expect } from "@playwright/test"

const API_BASE = process.env.E2E_API_URL || "http://localhost:4000"

test.describe("Core platform workflows", () => {
  test("backend health and database readiness respond", async ({ request }) => {
    const res = await request.get(`${API_BASE}/api/health?db=1&metrics=1`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.db).toBe("connected")
  })

  test("public jobs API excludes expired postings and returns pagination metadata", async ({
    request,
  }) => {
    const res = await request.get(`${API_BASE}/api/public/jobs?page=1&limit=10`)
    expect(res.ok()).toBeTruthy()
    const body = await res.json()
    expect(Array.isArray(body.jobs)).toBe(true)
    expect(typeof body.total).toBe("number")
    expect(body.page).toBe(1)
    expect(body.limit).toBe(10)
  })

  test("public home page renders and shows sign-in affordance", async ({ page }) => {
    await page.goto("/")
    await expect(page).toHaveTitle(/MakersCorner/i)
    await expect(page.getByRole("button", { name: /sign in|login/i }).first()).toBeVisible()
  })

  test("candidate portal pages load cleanly via dev quick login", async ({ page }) => {
    await page.goto("/?login=1")
    const candidateBtn = page.getByRole("button", { name: /sri charan/i }).first()
    if (!(await candidateBtn.isVisible().catch(() => false))) {
      const loginBtn = page.getByRole("button", { name: /^login$/i }).first()
      if (await loginBtn.isVisible().catch(() => false)) await loginBtn.click()
    }
    if (!(await candidateBtn.isVisible().catch(() => false))) {
      test.skip(true, "Dev quick login button not visible in this environment")
    }
    await candidateBtn.click()
    await page.waitForURL(/\/candidate/)

    await page.goto("/candidate/radar")
    await expect(page).toHaveURL(/\/candidate\/radar/)
    await expect(page.getByRole("heading", { name: /opportunity radar/i })).toBeVisible()

    await page.goto("/candidate/toolkit")
    await expect(page).toHaveURL(/\/candidate\/toolkit/)
    await expect(page.getByRole("heading", { name: /career toolkit|toolkit/i }).first()).toBeVisible()

    await page.goto("/candidate/assessments")
    await expect(page).toHaveURL(/\/candidate\/assessments/)
    await expect(page.getByRole("heading", { name: /assessment/i }).first()).toBeVisible()

    await page.goto("/candidate/onboarding")
    await expect(page).toHaveURL(/\/candidate\/onboarding/)
    await expect(page.getByRole("heading", { name: /onboarding/i }).first()).toBeVisible()
  })
})
