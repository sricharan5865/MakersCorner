import { test, expect } from "@playwright/test"
import { randomUUID } from "node:crypto"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const serverRequire = createRequire(resolve("server/package.json"))
test("application, duplicate, withdrawal and history agree across two browser sessions", async ({ browser, baseURL }) => {
  test.skip(!baseURL || new URL(baseURL).hostname !== "localhost", "Uses local database fixtures")
  serverRequire("dotenv").config({ path: resolve("server/.env") })
  const db = new (serverRequire("@prisma/client").PrismaClient)()
  const id = randomUUID()
  const password = randomUUID()
  const passwordHash = await serverRequire("bcryptjs").hash(password, 10)
  const candidate = await browser.newContext({ baseURL })
  const employer = await browser.newContext({ baseURL })
  const candidateEmail = `candidate-${id}@example.invalid`
  const employerEmail = `employer-${id}@example.invalid`
  try {
    await db.organization.create({data:{ id, name: `Workflow ${id}`, jobs:{create:{id, title:`Workflow ${id}`, skills:[], screeningQuestions:[]}} }})
    await db.user.create({data:{email:candidateEmail, fullName:"Workflow Candidate", passwordHash, candidateProfile:{create:{skills:[], certifications:[],resumeText:"QA fixture"}}}})
    await db.user.create({data:{email:employerEmail, fullName:"Workflow Recruiter", passwordHash, role:"RECRUITER", organizationId:id}})
    for (const [context, email] of [[candidate,candidateEmail],[employer,employerEmail]] as const) {
      const login = await context.request.post("/api/auth/login", {data:{email,password}})
      expect(login.status()).toBe(200)
    }
    const profile = await db.candidateProfile.findFirstOrThrow({where:{user:{email:candidateEmail}}})
    const updatedProfile = await candidate.request.patch("/api/candidates/me", {data:{headline:id, city:"Bengaluru"}})
    expect(updatedProfile.ok()).toBeTruthy()
    for (const mode of ["active", "private", "active"]) {
      expect((await candidate.request.put("/api/candidates/me/privacy",{data:{visibilityMode:mode}})).ok()).toBeTruthy()
      const result = await employer.request.get(`/api/candidates/search?q=${id}&location=Bangalore`)
      const matches = (await result.json()).candidates
      expect(matches.some((row:{id:string}) => row.id === profile.id)).toBe(mode === "active")
    }
    const portal = await employer.newPage()
    await portal.goto("/employer/pipeline")
    const submitted = await candidate.request.post("/api/applications", {data:{jobId:id}})
    expect(submitted.status()).toBe(201)
    const applicationId = (await submitted.json()).application.id
    const duplicate = await candidate.request.post("/api/applications", {data:{jobId:id}})
    expect(duplicate.status()).toBe(409)
    await expect(portal.getByText("Workflow Candidate", {exact:true}).first()).toBeVisible()
    const scheduled = await employer.request.post("/api/interviews", {data:{
      title:"Fixture interview", role:"Engineer", candidateName:"Workflow Candidate", applicationId,
      scheduledAt:new Date(Date.now() + 86400000).toISOString(),
    }})
    expect(scheduled.status()).toBe(201)
    const interviewId = (await scheduled.json()).interview.id
    for (const context of [candidate, employer]) {
      const calendar = await context.request.get("/api/interviews")
      expect((await calendar.json()).interviews.some((event:{id:string}) => event.id === interviewId)).toBeTruthy()
    }
    const notifications = await candidate.request.get("/api/notifications")
    expect((await notifications.json()).notifications.some((item:{title:string}) => item.title === "Interview scheduled")).toBeTruthy()
    expect((await candidate.request.delete(`/api/applications/${applicationId}`)).ok()).toBeTruthy()
    for (const context of [candidate, employer]) {
      const response = await context.request.get(`/api/applications/${applicationId}/history`)
      expect(response.status()).toBe(200)
      expect((await response.json()).history.map((entry:{toStage:string}) => entry.toStage)).toContain("Withdrawn")
    }
    const offerJob = await db.job.create({data:{organizationId:id,title:"Offer fixture",skills:[],screeningQuestions:[]}})
    const hiredApp = await db.application.create({data:{jobId:offerJob.id,candidateId:profile.id,stage:"Offer Released"}})
    const offer = await db.offer.create({data:{organizationId:id,applicationId:hiredApp.id,jobId:offerJob.id,candidateId:profile.id,
      candidateName:"Workflow Candidate",roleTitle:"Engineer",compensation:"12 LPA",joiningDate:"2027-01-15",status:"Offer Released"}})
    const accepted = await candidate.request.patch(`/api/offers/${offer.id}/status`,{data:{status:"Accepted"}})
    expect(accepted.status()).toBe(200)
    await expect.poll(async () => {
      const response = await candidate.request.get("/api/onboarding/me")
      return (await response.json()).tasks.length
    }).toBeGreaterThan(0)
    expect((await db.job.findUniqueOrThrow({where:{id:offerJob.id}})).openings).toBe(0)
  } finally {
    await candidate.close()
    await employer.close()
    await db.user.deleteMany({where:{email:{in:[candidateEmail,employerEmail]}}})
    await db.organization.deleteMany({where:{id}})
    await db.$disconnect()
  }
})
