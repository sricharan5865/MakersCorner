import { expect, test } from "@playwright/test"

test("public job search offers a keyboard-accessible spelling correction", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/?q=Figam")
  const correction = page.getByRole("button", { name: "Search for Figma", exact: true })
  await correction.focus()
  await page.keyboard.press("Enter")
  await expect(page.locator("#jobs-section")).toContainText("Senior Product Designer")
  await expect(page).toHaveURL(/q=Figma/)
})

test("candidate search retains location and skills on reload", async ({ page }) => {
  await page.goto("/?login=1")
  await page.getByRole("button", { name: /sri charan/i }).first().click()
  await page.waitForURL(/\/candidate/)
  await page.goto("/candidate/jobs")
  const keyword = page.getByPlaceholder("Job title, skill, or company")
  await keyword.fill("Java, Spring Boot")
  await page.getByPlaceholder("Bengaluru, Mumbai, Remote").fill("Bangalore")
  await expect(page).toHaveURL(/location=Bangalore/)
  await page.reload()
  await expect(keyword).toHaveValue("Java, Spring Boot")
  await expect(page.getByText("Java Developer", { exact: true }).first()).toBeVisible()
})

test("employer keyword search reports counts and elapsed time", async ({ page }) => {
  await page.goto("/?login=1")
  await page.getByRole("button", { name: "iSpatial (Employer)", exact: true }).click()
  await page.waitForURL(/\/employer/)
  await page.goto("/employer/search")
  const input = page.getByPlaceholder(/Enter keywords like/)
  await input.fill("Java")
  const response = page.waitForResponse(r => r.url().includes("/api/candidates/search?") && new URL(r.url()).searchParams.get("q") === "Java")
  await input.press("Enter")
  const {total} = await (await response).json()
  expect(total).toBeGreaterThan(0)
  await expect(page.getByRole("heading", {name: `Matching Candidates (${total})`, exact:true})).toBeVisible()
  await expect(page.getByText(/shown in \d+ ms/)).toBeVisible()
})

test("admin user lookup tolerates pasted whitespace", async ({ page }) => {
  await page.goto("/?login=1")
  await page.getByRole("button", { name: /IST \(Admin\)/ }).first().click()
  await page.waitForURL(/\/admin/)
  await page.goto("/admin/users")
  await page.getByRole("button", { name: "Candidates", exact: true }).click()
  await page.getByPlaceholder(/Search by name or email/).fill(" Sri Charan ")
  await expect(page.getByText("Sri Charan", {exact:true}).first()).toBeVisible()
})

test("employer search handles overlapping queries, retry and multiple result pages", async ({ page }) => {
  await page.goto("/?login=1")
  await page.getByRole("button", { name: "iSpatial (Employer)", exact: true }).click()
  await page.waitForURL(/\/employer/)
  await page.goto("/employer/search")
  const field = page.getByPlaceholder(/Enter keywords like/)
  const original = await page.request.get("/api/candidates/search?q=Java")
  const candidate = (await original.json()).candidates[0]
  expect(candidate).toBeTruthy()
  let failOnce = true
  await page.route("**/api/candidates/search?*", async route => {
    const params = new URL(route.request().url()).searchParams
    const query = params.get("q")
    if (query === "slow") await new Promise(resolve => setTimeout(resolve, 600))
    if (query === "failure" && failOnce) {
      failOnce = false
      await route.fulfill({status:503,json:{error:"Temporarily unavailable"}})
      return
    }
    const offset = Number(params.get("offset") || 0)
    const total = query === "many" ? 57 : 1
    const candidates = Array.from({length:Math.min(40,total-offset)}, (_,i) => ({
      ...candidate, id:`fixture-${offset+i}`, fullName:`${query} person ${offset+i}`
    }))
    await route.fulfill({json:{total, offset, limit:40, hasMore:offset+candidates.length<total,candidates}})
  })
  await field.fill("slow")
  await field.press("Enter")
  await field.fill("many")
  await field.press("Enter")
  await expect(page.getByText("Matching Candidates (57)",{exact:true})).toBeVisible()
  await page.getByRole("button",{name:"Load more candidates"}).click()
  await expect(page.getByText(/57 shown in/)).toBeVisible()
  await field.fill("failure")
  await field.press("Enter")
  await expect(page.getByText("Temporarily unavailable",{exact:true})).toBeVisible()
  await page.getByRole("button",{name:"Retry",exact:true}).click()
  await expect(page.getByText("Matching Candidates (1)",{exact:true})).toBeVisible()
})

test("employer search loads on demand and reuses a fresh result page", async ({ page }) => {
  await page.goto("/?login=1")
  await page.getByRole("button", { name: "iSpatial (Employer)", exact: true }).click()
  await page.waitForURL(/\/employer/)
  const lists: string[] = []
  let searches = 0
  page.on("request", request => {
    if (request.frame() !== page.mainFrame()) return
    const path = new URL(request.url()).pathname
    if (/^\/api\/(jobs|applications|candidates|resumes|interviews)$/.test(path)) lists.push(path)
    if (path === "/api/candidates/search") searches++
  })
  await page.goto("/employer/search")
  const field = page.getByPlaceholder(/Enter keywords like/)
  await expect(field).toBeVisible()
  expect(searches).toBe(0)
  async function searchOnce(term: string) {
    const response = page.waitForResponse(r => r.url().includes("/api/candidates/search?") &&
      new URL(r.url()).searchParams.get("q") === term)
    await field.fill(term)
    await field.press("Enter")
    const { total } = await (await response).json()
    await expect(page.getByRole("heading", { name: `Matching Candidates (${total})`, exact: true })).toBeVisible()
    return total
  }
  const firstTotal = await searchOnce("Java")
  await searchOnce("GIS")
  await field.fill("Java")
  await field.press("Enter")
  await expect(page.getByRole("heading", { name: `Matching Candidates (${firstTotal})`, exact: true })).toBeVisible()
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  expect(searches).toBe(2)
  expect(lists).toEqual([])
})
