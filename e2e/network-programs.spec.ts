import {
  test,
  expect,
  type APIRequestContext,
  type BrowserContext,
} from "@playwright/test"
import { randomUUID } from "node:crypto"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { unlink } from "node:fs/promises"

const loadServer = createRequire(resolve("server/package.json"))
test("consented placement, partner attribution, managed reviews and candidate jobs", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(110000)
  const local = process.env.MC_TEST_SCHEMA
  test.skip(
    !baseURL || new URL(baseURL).hostname !== "127.0.0.1" ||
    !local || !/^hiring_test_[a-f0-9]{32}$/.test(local) ||
    !process.env.DATABASE_URL || new URL(process.env.DATABASE_URL).searchParams.get("schema") !== local,
    "Use node scripts/verify-hiring.mjs for isolated application fixtures",
  )
  const db = new (loadServer("@prisma/client").PrismaClient)()
  const key = randomUUID(),
    other = randomUUID(),
    password = randomUUID() + "aA9!"
  const passwordHash = await loadServer("bcryptjs").hash(password, 10)
  const names = ["coordinator", "other", "candidate", "admin", "lead"]
  const emails = names.map((n) => n + "-" + key + "@example.invalid")
  const contexts: BrowserContext[] = []
  let profileId = ""
  const login = async (
    index: number,
    role: string,
    organizationId?: string,
  ) => {
    const user = await db.user.create({
      data: {
        role,
        organizationId,
        email: emails[index],
        passwordHash,
        fullName: "Test " + names[index],
        ...(role === "CANDIDATE"
          ? {
              candidateProfile: {
                create: {
                  skills: ["React"],
                  certifications: [],
                  city: "Hyderabad",
                },
              },
            }
          : {}),
      },
      include: { candidateProfile: true },
    })
    if (user.candidateProfile) profileId = user.candidateProfile.id
    const ctx = await browser.newContext({ baseURL })
    contexts.push(ctx)
    const response = await ctx.request.post("/api/auth/login", {
      data: { email: emails[index], password },
    })
    expect(response.status()).toBe(200)
    return ctx
  }
  async function call(
    req: APIRequestContext,
    path: string,
    body?: object,
    method = body ? "POST" : "GET",
  ) {
    const resp = await req.fetch("/api/network" + path, { method, data: body })
    expect(
      resp.ok(),
      path + " " + resp.status() + " " + (!resp.ok() ? await resp.text() : ""),
    ).toBeTruthy()
    return resp.json()
  }
  try {
    await db.organization.createMany({
      data: [
        { id: key, name: "Test institution " + key },
        { id: other, name: "Other institution " + other },
      ],
    })
    const owner = await login(0, "COMPANY_ADMIN", key),
      foreign = await login(1, "COMPANY_ADMIN", other)
    const student = await login(2, "CANDIDATE"),
      admin = await login(3, "SUPER_ADMIN")
    const job = await db.job.create({
      data: {
        organizationId: key,
        title: "Role " + key,
        skills: ["React", "C++"],
        screeningQuestions: [],
        description: "Build React components",
        status: "ACTIVE",
      },
    })
    const noPeriod = await owner.request.patch("/api/jobs/" + job.id, {
      data: { salaryMin: 25000, salaryMax: 30000 },
    })
    expect(noPeriod.status()).toBe(400)
    const conflict = await owner.request.patch("/api/jobs/" + job.id, {
      data: { salaryDisplay: "25k/month", payPeriod: "annual" },
    })
    expect(conflict.status()).toBe(400)
    const quoted = await owner.request.patch("/api/jobs/" + job.id, {
      data: { salaryDisplay: "25k–30k", payPeriod: "monthly" },
    })
    expect(quoted.status(), await quoted.text()).toBe(200)
    expect(
      (await (await owner.request.get("/api/public/jobs/" + job.id)).json())
        .job,
    ).toMatchObject({
      salaryMin: 25000,
      salaryMax: 30000,
      payPeriod: "monthly",
    })
    const resume = await db.resumeVersion.create({
      data: {
        candidateId: profileId,
        title: "Sample CV",
        fileName: "Sample.docx",
        isDefault: true,
        primarySkills: ["React"],
        extractedText:
          "Test Candidate\nEXPERIENCE\nDeveloped accessible React components for a small team.",
      },
    })
    const check = await student.request.post("/api/ai/resume-review", {
      data: { jobId: job.id, resumeId: resume.id },
    })
    expect(check.ok()).toBeTruthy()
    expect(
      (await check.json()).skills.map((x: { line: number | null }) => x.line),
    ).toEqual([3, null])
    const bad = await foreign.request.post("/api/ai/resume-review", {
      data: { jobId: job.id, resumeId: resume.id },
    })
    expect(bad.status()).toBe(403)
    const copy = await student.request.post("/api/resumes/reviewed", {
      data: {
        jobId: job.id,
        resumeId: resume.id,
        text: resume.extractedText + "\nSKILLS\nReact",
        reviewed: true,
      },
    })
    expect(copy.status()).toBe(201)
    const result = (await copy.json()).resume
    expect(result.isDefault).toBe(false)
    const doc = await student.request.get(
      "/api/resumes/" + result.id + "/download",
    )
    expect(doc.ok()).toBeTruthy()
    expect((await doc.body()).slice(0, 2).toString()).toBe("PK")
    const group = async (kind: string, name: string) => {
      const p = await call(owner.request, "/programs", {
        kind,
        description: "Sample application for " + name,
        accepted: true,
      })
      const groups = "/programs/" + p.id + "/groups"
      const denied = await owner.request.post("/api/network" + groups, {
        data: { name, segment: "2027" },
      })
      expect(denied.status()).toBe(403)
      await call(admin.request, "/programs/" + p.id + "/review", {
        decision: "Active",
        note: "Synthetic approval",
        candidateReward: 1000,
        employerReward: 3000,
      })
      const g = await call(owner.request, groups, { name, segment: "2027" })
      return await db.networkGroup.findUniqueOrThrow({ where: { id: g.id } })
    }
    const campus = await group("Campus", "Engineering")
    const agency = await group("Agency", "Client A")
    await call(owner.request, "/programs/" + agency.programId + "/groups", {
      name: "Client B",
      segment: "IT",
    })
    const board = "/groups/" + campus.id
    expect((await foreign.request.get("/api/network" + board)).status()).toBe(
      404,
    )
    await call(owner.request, board + "/jobs", {
      jobIds: [job.id],
      minimumMatch: 50,
    })
    const forbidden = await student.request.post("/api/network/join", {
      data: { code: campus.code, availability: "Now", consent: false },
    })
    expect(forbidden.status()).toBe(400)
    const m = await call(student.request, "/join", {
      code: campus.code,
      availability: "Now",
      consent: true,
    })
    expect((await student.request.get("/api/network" + board)).status()).toBe(
      404,
    )
    expect((await call(owner.request, board)).people[0].skills).toEqual([])
    await call(owner.request, board + "/members", {
      members: [m.id],
      decision: "Approve",
    })
    const eligible = await call(student.request, board)
    expect(eligible.people[0].matches[0]).toMatchObject({
      eligible: true,
      match: 50,
      gaps: ["c++"],
    })
    const page = await student.newPage()
    await page.goto("/candidate/network")
    await expect(
      page.getByText("Review and apply", { exact: true }),
    ).toBeVisible()
    await page.goto("/candidate/jobs?q=" + encodeURIComponent(key))
    const submit = page
      .getByRole("button", { name: new RegExp("1-Click Apply to Role " + key) })
      .first()
    await expect(submit).toBeVisible({ timeout: 18000 })
    await submit.click()
    await expect
      .poll(async () =>
        db.application.count({
          where: { jobId: job.id, candidateId: profileId, resumeId: resume.id },
        }),
      )
      .toBe(1)
    expect((await call(owner.request, board)).people[0].matches[0].stage).toBe(
      "Applied",
    )
    await call(student.request, "/mine/" + m.id, undefined, "DELETE")
    expect((await call(owner.request, board)).people.length).toBe(0)
    expect((await student.request.get("/api/network" + board)).status()).toBe(
      404,
    )
    const editor = await owner.newPage()
    await editor.goto("/employer/jobs/new?edit=" + job.id)
    const period = editor.getByRole("combobox", {name:"Pay period"})
    await expect(period).toHaveValue("monthly")
    await expect(editor.getByLabel("Minimum salary", {exact:true})).toHaveValue("25000")
    await period.selectOption("annual")
    await editor.getByLabel("Minimum salary", {exact:true}).fill("3L")
    await editor.getByLabel("Maximum salary", {exact:true}).fill("3.6L")
    const saved = editor.waitForResponse(response => response.request().method()==="PATCH" && response.url().endsWith("/api/jobs/"+job.id), {timeout:15000})
    await editor.getByRole("button", {name:"Save changes"}).first().click()
    const updated = await saved
    expect(updated.status(), await updated.text()).toBe(200)
    expect((await updated.json()).job).toMatchObject({id:job.id,payPeriod:"annual",salaryMin:300000,salaryMax:360000,_count:{applications:1}})
    expect(await db.job.count({where:{organizationId:key,title:job.title}})).toBe(1)
    await editor.close()
    const partner = await group("Partner", "Referrals")
    const lead = await browser.newContext({ baseURL })
    contexts.push(lead)
    const signup = await lead.request.post("/api/auth/register", {
      data: {
        email: emails[4],
        password,
        fullName: "Example lead",
        portal: "candidate",
        phone: "9000000000",
        city: "Pune",
        skills: ["React"],
        partnerCode: partner.code,
      },
    })
    expect(signup.ok()).toBeTruthy()
    const resultList = await call(owner.request, "/conversions")
    expect(resultList).toHaveLength(1)
    expect(resultList[0]).toMatchObject({
      status: "Submitted",
      rewardPaise: 1000,
    })
    expect(resultList[0]).not.toHaveProperty("user")
    expect(await call(foreign.request, "/conversions")).toHaveLength(0)
    const path = "/conversions/" + resultList[0].id
    expect(
      (
        await owner.request.post("/api/network" + path, {
          data: { action: "Approve", reason: "no self approval" },
        })
      ).status(),
    ).toBe(403)
    await call(admin.request, path, {
      action: "Approve",
      reason: "Signup verified",
    })
    await call(
      owner.request,
      "/programs/" + partner.programId + "/payout",
      { reference: "test-provider-" + key },
      "PUT",
    )
    await call(admin.request, path, {
      action: "Paid",
      reason: "Synthetic receipt",
      reference: "fixture-" + key,
    })
    expect((await call(owner.request, "/conversions"))[0].status).toBe("Paid")
    expect(
      (
        await admin.request.post("/api/network" + path, {
          data: { action: "Paid", reference: key, reason: "Duplicate receipt" },
        })
      ).status(),
    ).toBe(409)
    const ticket = await call(owner.request, "/cases", {
      category: "Dispute",
      conversionId: resultList[0].id,
      subject: "Referral test",
      body: "Check attribution",
    })
    expect(await call(foreign.request, "/cases")).toHaveLength(0)
    await call(admin.request, "/cases/" + ticket.id, {
      body: "Checked reference",
      status: "Resolved",
    })
    expect((await call(owner.request, "/cases"))[0]).toMatchObject({
      status: "Resolved",
    })
    const companyPage = await owner.newPage()
    await companyPage.goto("/employer/network")
    await expect(
      companyPage.getByRole("button", {
        name: "Referral partner",
        exact: true,
      }),
    ).toBeVisible()
    await companyPage
      .getByRole("button", { name: "Referral partner", exact: true })
      .click()
    await expect(
      companyPage.getByText("Campaign statement", { exact: true }),
    ).toBeVisible()
  } finally {
    await Promise.all(contexts.map((c) => c.close()))
    const files = profileId
      ? await db.resumeVersion.findMany({
          where: { candidateId: profileId },
          select: { fileUrl: true },
        })
      : []
    for (const { fileUrl } of files)
      if (/^\/uploads\/[0-9a-f-]{36}\.docx$/.test(fileUrl))
        await unlink(resolve("server", fileUrl.slice(1))).catch(() => {})
    await db.user.deleteMany({ where: { email: { in: emails } } })
    await db.organization.deleteMany({ where: { id: { in: [key, other] } } })
    await db.$disconnect()
  }
})
