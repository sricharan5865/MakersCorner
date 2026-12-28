import { test, expect, type Page } from "@playwright/test"
import { randomUUID } from "node:crypto"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const loadServer = createRequire(resolve("server/package.json"))
const noHorizontalScroll = async (page: Page) => {
  const overflowing = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  )
  if (overflowing)
    console.log(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll("body *"))
          .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
          .slice(0, 8)
          .map((el) => [
            el.tagName,
            el.className,
            el.getBoundingClientRect().right,
          ]),
      ),
    )
  expect(
    overflowing,
    "Mobile content is wider than the viewport at " + page.url(),
  ).toBe(false)
}
test("tracking clears stale responses and distinguishes readiness from metrics", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 810 })
  let health: Record<string, unknown> = {
    ok: true,
    status: "ok",
    db: "connected",
  }
  await page.route("**/api/health/ready", (r) => r.fulfill({ json: health }))
  let proceed: () => void
  const wait = new Promise<void>((r) => {
    proceed = r
  })
  await page.route("**/api/public/status/*", async (r) => {
    if (r.request().url().endsWith("MC-WAIT")) await wait
    await r.fulfill({ status: 404, json: { error: "No matching record" } })
  })
  await page.goto("/status")
  await expect(page.getByText("Basic checks passed")).toBeVisible()
  await expect(page.getByText(/Detailed metrics are unavailable/)).toBeVisible()
  await expect(page.getByText("Operational", { exact: true })).toHaveCount(0)
  const input = page.getByRole("textbox", { name: "Application Tracking ID" })
  await input.fill("mc-first")
  await input.press("Enter")
  const message = page.getByText("No matching record")
  await expect(message).toBeVisible()
  await input.press("Backspace")
  await expect(message).toHaveCount(0)
  await input.fill("mc-wait")
  const requestStarted = page.waitForRequest("**/api/public/status/MC-WAIT")
  await input.press("Enter")
  await requestStarted
  await input.fill("mc-current")
  const response = page.waitForResponse("**/api/public/status/MC-WAIT")
  proceed()
  await response
  health = {
    ...health,
    dbLatencyMs: 0,
    outboxPending: 0,
    outboxFailed: 0,
    emailFailures24h: 0,
  }
  const refresh = page.getByRole("button", { name: "Refresh" })
  await refresh.click()
  await expect(page.getByText("Operational", { exact: true })).toBeVisible()
  await expect(message).toHaveCount(0)
  await expect(input).toHaveValue("mc-current")
  await noHorizontalScroll(page)
  health.outboxFailed = 1
  await refresh.click()
  await expect(page.getByText("Degraded", { exact: true })).toBeVisible()
  health = {}
  await refresh.click()
  await expect(
    page.getByText("Status unavailable", { exact: true }),
  ).toBeVisible()
})

test("public job, keyboard navigation, mobile Quick Apply, validation, receipt and counts", async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(90000)
  const local = process.env.MC_TEST_SCHEMA
  test.skip(
    !baseURL || new URL(baseURL).hostname !== "127.0.0.1" ||
    !local || !/^hiring_test_[a-f0-9]{32}$/.test(local) ||
    !process.env.DATABASE_URL || new URL(process.env.DATABASE_URL).searchParams.get("schema") !== local,
    "Use node scripts/verify-hiring.mjs for isolated application fixtures",
  )
  const db = new (loadServer("@prisma/client").PrismaClient)()
  const org = randomUUID(),
    title = "Java Developer " + org.slice(0, 8),
    email = "test-" + org + "@example.invalid"
  try {
    await db.organization.create({
      data: { id: org, name: "Hiring workshop " + org.slice(0, 6) },
    })
    const job = await db.job.create({
      data: {
        organizationId: org,
        title,
        skills: ["Java"],
        experience: "0–1 years",
        salaryMin: 25000,
        salaryMax: 30000,
        payPeriod: "monthly",
        screeningQuestions: ["Why Java?"],
        customFieldsJson: [
          {
            key: "notice",
            type: "number",
            label: "Notice days",
            required: true,
          },
          {
            key: "confirm",
            label: "Details accurate",
            type: "checkbox",
            required: true,
          },
        ],
      },
    })
    const url = "/api/public/jobs/" + job.id
    const payload = {
      jobId: job.id,
      fullName: "Test Engineer",
      email,
      screeningAnswers: ["Tooling"],
      formAnswersJson: { notice: "0", confirm: true },
    }
    for (const override of [
      { fullName: " " },
      { email: "x@" },
      { screeningAnswers: [" "] },
      { formAnswersJson: { confirm: true, notice: " " } },
      { formAnswersJson: { notice: "0", confirm: "false" } },
    ]) {
      const result = await request.post("/api/public/apply", {
        data: { ...payload, ...override },
      })
      expect(result.status(), await result.text()).toBe(400)
    }
    expect(await db.user.count({ where: { email } })).toBe(0)
    const before = (await (await request.get(url)).json()).job
    expect(before).toMatchObject({
      payPeriod: "monthly",
      _count: { applications: 0 },
    })
    const start = Date.now()
    await page.goto("/")
    const link = page.getByRole("link", { name: title, exact: true })
    await expect(link).toBeVisible()
    const cookieChoice = page.getByRole("button", { name: "Essential only" })
    if (await cookieChoice.isVisible()) await cookieChoice.click()
    const options = page.getByRole("combobox", { name: "Experience Level" })
    expect(await options.locator("option").allTextContents()).toEqual([
      expect.stringMatching(/All/),
      ...["0-1", "1-3", "3-5", "5-8", "8-12", "12+"].map((p) =>
        expect.stringContaining(p),
      ),
    ])
    await options.selectOption({ index: 5 })
    await expect(link).toHaveCount(0)
    await options.selectOption({ index: 1 })
    const card = page
      .locator("#jobs-section div.rounded-2xl")
      .filter({ has: link })
      .last()
    await expect(card.getByText("0 applicants", { exact: true })).toBeVisible()
    await expect(card.getByText(/per month/)).toBeVisible()
    const jobRequests: string[] = []
    page.on("request", req => {
      const path = new URL(req.url()).pathname
      if (path.startsWith("/api/public/jobs")) jobRequests.push(path)
    })
    await link.focus()
    await link.press("Enter")
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible()
    await expect(page.getByText("0 applicants", { exact: true })).toBeVisible()
    expect(jobRequests).toEqual([url])
    await expect(page.getByText(/per month/).first()).toBeVisible()
    console.log("Browse, filter and open role (ms)", Date.now() - start)
    await page.setViewportSize({ width: 375, height: 812 })
    await noHorizontalScroll(page)
    await page.getByRole("button", { name: "Apply", exact: true }).click()
    const submit = page.getByRole("button", {
      name: "Submit Guest Application",
    })
    await expect(submit).toBeDisabled()
    await expect(page.getByText(/Application incomplete/)).toBeVisible()
    await noHorizontalScroll(page)
    const first = page.getByRole("button", { name: "Full Name", exact: true })
    await first.focus()
    await first.press("Enter")
    const name = page.locator("#apply-field-full-name")
    await expect(name).toBeFocused()
    await name.fill("Test Engineer")
    await name.press("Tab")
    const contact = page.locator("#apply-field-email")
    await expect(contact).toBeFocused()
    await contact.fill("invalid@")
    await expect(
      page.getByText("Enter a valid email address", { exact: true }),
    ).toBeVisible()
    await contact.fill(email)
    await page.locator("#apply-screening-0").fill("Tooling")
    await page.locator("#apply-custom-notice").fill("0")
    await expect(submit).toBeDisabled()
    await page.locator("#apply-custom-confirm").press("Space")
    await expect(submit).toBeEnabled()
    const sent = page.waitForResponse("**/api/public/apply")
    await submit.press("Enter")
    const receipt = await sent
    expect(receipt.status(), await receipt.text()).toBe(201)
    const trackingId = (await receipt.json()).trackingId
    await expect(page.getByText(trackingId, { exact: true })).toBeVisible()
    await page.locator('a[href="/status/' + trackingId + '"]').click()
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    await noHorizontalScroll(page)
    const detail = (await (await request.get(url)).json()).job
    const list = await (
      await request.get("/api/public/jobs?organizationId=" + org)
    ).json()
    expect(detail._count.applications).toBe(1)
    expect(
      list.jobs.find((j: { id: string }) => j.id === job.id)._count,
    ).toEqual(detail._count)
    await page.getByRole("link", { name: "Back to MakersCorner" }).click()
    await expect(card.getByText("1 applicant", { exact: true })).toBeVisible()
    const apply = card.getByRole("button", {name:"Quick Apply"})
    await apply.press("Enter")
    await expect(page).toHaveURL(new RegExp("/apply/"+job.id+"$"))
    await expect(page.getByText(/prior submission receipt is saved/i)).toBeVisible()
    await page.goBack()
    await expect(link).toBeVisible()
    await noHorizontalScroll(page)
    await link.click()
    await expect(page).toHaveURL(new RegExp("/jobs/" + job.id + "$"))
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible()
    await expect(page.getByText("1 applicant", { exact: true })).toBeVisible()
    // Opening a direct link must not depend on the optional list service.
    await page.route("**/api/public/jobs?limit=6", route => route.abort())
    await page.reload()
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible()
    await expect(page.getByText("1 applicant", { exact: true })).toBeVisible()
  } finally {
    await db.user.deleteMany({ where: { email } })
    await db.organization.deleteMany({ where: { id: org } })
    await db.$disconnect()
  }
})
