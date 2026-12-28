import { expect, test } from "@playwright/test"
import { randomUUID } from "node:crypto"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const serverRequire = createRequire(resolve("server/package.json"))

test("employer account switch in the same browser clears cached search results and re-scopes query", async ({
  page,
  baseURL,
}) => {
  test.skip(!baseURL || new URL(baseURL).hostname !== "localhost", "Uses local database fixtures")
  serverRequire("dotenv").config({ path: resolve("server/.env") })
  const db = new (serverRequire("@prisma/client").PrismaClient)()

  const id = randomUUID()
  const password = `Sw!${randomUUID().slice(0, 12)}`
  const passwordHash = await serverRequire("bcryptjs").hash(password, 10)
  const query = `SwitchScope${id.slice(0, 8)}`

  const orgAId = `switch-org-a-${id}`
  const orgBId = `switch-org-b-${id}`
  const empAEmail = `emp-a-${id}@example.invalid`
  const empBEmail = `emp-b-${id}@example.invalid`

  let activeEmployer: "A" | "B" = "A"
  let searchRequests = 0

  try {
    await db.organization.createMany({
      data: [
        { id: orgAId, name: `Switch Org A ${id.slice(0, 6)}` },
        { id: orgBId, name: `Switch Org B ${id.slice(0, 6)}` },
      ],
    })
    await db.user.createMany({
      data: [
        {
          email: empAEmail,
          fullName: "Recruiter Alpha",
          passwordHash,
          role: "RECRUITER",
          organizationId: orgAId,
        },
        {
          email: empBEmail,
          fullName: "Recruiter Beta",
          passwordHash,
          role: "RECRUITER",
          organizationId: orgBId,
        },
      ],
    })

    // Intercept search responses so the test asserts both request re-issuance
    // (no stale searchPages cache hit) and per-employer result replacement
    // deterministically inside the same browser page.
    await page.route("**/api/candidates/search?*", async (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get("q") === query) {
        searchRequests += 1
      }
      const label = activeEmployer === "A" ? `Alpha Candidate ${id.slice(0, 6)}` : `Beta Candidate ${id.slice(0, 6)}`
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          total: 1,
          offset: 0,
          limit: 40,
          hasMore: false,
          candidates: [
            {
              id: `cand-${activeEmployer}-${id}`,
              fullName: label,
              email: `cand-${activeEmployer.toLowerCase()}@example.invalid`,
              headline: `${query} Engineer`,
              city: "Bengaluru",
              skills: [query],
              noticePeriod: "Immediate",
              summary: `Scoped strictly to Employer ${activeEmployer}`,
            },
          ],
        }),
      })
    })

    const loginViaUi = async (email: string) => {
      await page.goto("/?login=1")
      await page.locator('input[type="email"]').first().fill(email)
      await page.locator('input[type="password"]').first().fill(password)
      await page.locator('form button[type="submit"]').first().click()
      await page.waitForURL(/\/employer/)
    }

    const searchForQuery = async () => {
      await page.goto("/employer/search")
      const input = page.getByPlaceholder(/Enter keywords like/)
      await expect(input).toBeVisible()
      const responsePromise = page.waitForResponse(
        (r) =>
          r.url().includes("/api/candidates/search?") &&
          new URL(r.url()).searchParams.get("q") === query,
      )
      await input.fill(query)
      await input.press("Enter")
      await responsePromise
    }

    // 1. Sign in as Employer A and run search.
    await loginViaUi(empAEmail)
    await searchForQuery()
    await expect(page.getByText(`Alpha Candidate ${id.slice(0, 6)}`, { exact: false })).toBeVisible()
    expect(searchRequests).toBe(1)

    // 2. Log out and switch to Employer B in the same browser page (same context).
    activeEmployer = "B"
    const logoutRes = await page.request.post("/api/auth/logout")
    expect(logoutRes.ok()).toBeTruthy()
    await loginViaUi(empBEmail)

    // 3. Repeat the exact same query and verify a fresh request returns Employer B's data.
    await searchForQuery()
    expect(searchRequests).toBe(2)
    await expect(page.getByText(`Beta Candidate ${id.slice(0, 6)}`, { exact: false })).toBeVisible()
    await expect(page.getByText(`Alpha Candidate ${id.slice(0, 6)}`, { exact: false })).toHaveCount(0)
  } finally {
    await db.user.deleteMany({ where: { email: { in: [empAEmail, empBEmail] } } })
    await db.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } })
    await db.$disconnect()
  }
})
