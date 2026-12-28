import "dotenv/config"
import test from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import mammoth from "mammoth"
import prisma from "../lib/prisma"
import { collectHiringReminders } from "../services/hiringReminders"
import { generateReviewedDocx } from "../services/atsCvDocxGenerator"
import {
  resumeReviewInput,
  skillEvidence,
  openReviewJob,
} from "../lib/resumeReview"

test("CV review includes role description and actual evidence, masks contact details and separates partial word matches", () => {
  const cv =
    "Sample\nuser@example.org\nJavaScript and C++\nBuilt a queue service"
  const { prompt } = resumeReviewInput(cv, {
    title: "Developer",
    skills: ["C++"],
    experience: "3 years",
    description: "Maintain queues",
  })
  assert.match(prompt, /queue service/)
  assert.match(prompt, /Maintain queues/)
  assert.doesNotMatch(prompt, /user@example.org/)
  assert.deepEqual(
    skillEvidence(cv, ["Java", "C++", "Python", "C++"]).map((x) => x.line),
    [null, 3, null],
  )
})
test("approved edits export as a readable DOCX with escaped punctuation", async () => {
  const buffer = generateReviewedDocx(
    "A & B\nEXPERIENCE\nMigrated <queues> to C++",
  )
  const { value } = await mammoth.extractRawText({ buffer })
  assert.match(value, /A & B/)
  assert.match(value, /Migrated <queues> to C\+\+/)
})
test(
  "scheduled reminders are tenant scoped, repeat-safe and honor rescheduling, feedback, joining and opt-out",
  {
    skip: process.env.RUN_WORKFLOW_DB_TESTS !== "1",
  },
  async () => {
    const rollback = new Error("rollback synthetic reminders")
    const key = randomUUID(),
      now = new Date("2030-03-28T18:31:00Z")
    try {
      await prisma.$transaction(
        async (tx) => {
          const org = await tx.organization.create({
            data: { name: "Scheduling " + key },
          })
          const organizationId = org.id
          const user = await tx.user.create({
            data: {
              email: key + "@example.invalid",
              fullName: "Candidate",
              passwordHash: "fixture",
              role: "CANDIDATE",
              candidateProfile: { create: { skills: [], certifications: [] } },
            },
            include: { candidateProfile: true },
          })
          const candidateId = user.candidateProfile!.id
          const reviewer = await tx.user.create({
            data: {
              email: key + "-review@example.invalid",
              fullName: "First Reviewer",
              passwordHash: "fixture",
              role: "INTERVIEWER",
              organizationId,
            },
          })
          const job = await tx.job.create({
            data: {
              title: "Engineer",
              skills: ["React"],
              organizationId,
              screeningQuestions: [],
              openings: 1,
              status: "ACTIVE",
            },
          })
          assert.ok(
            await tx.job.findFirst({ where: openReviewJob(job.id, now) }),
          )
          const app = await tx.application.create({
            data: { candidateId, jobId: job.id },
          })
          const details = {
            candidateId,
            organizationId,
            applicationId: app.id,
            company: org.name,
            candidateName: user.fullName,
            role: job.title,
            title: "Panel",
            panelMembers: [reviewer.email],
            roundType: "Technical",
          }
          const upcoming = await tx.interview.create({
            data: { ...details, scheduledAt: new Date(now.valueOf() + 600000) },
          })
          const past = await tx.interview.create({
            data: {
              ...details,
              scheduledAt: new Date(now.valueOf() - 3600000),
              status: "COMPLETED",
            },
          })
          await tx.interview.create({
            data: {
              ...details,
              scheduledAt: new Date(now.valueOf() + 600000),
              status: "CANCELLED",
            },
          })
          await tx.offer.create({
            data: {
              organizationId,
              candidateId,
              applicationId: app.id,
              candidateName: user.fullName,
              roleTitle: job.title,
              joiningDate: "2030-03-29",
              compensation: "100",
              status: "Accepted",
            },
          })
          assert.equal(
            (await collectHiringReminders(tx, now, "wrong-scope")).length,
            0,
          )
          const due = await collectHiringReminders(tx, now, org.id)
          assert.equal(due.filter((x) => x.userId === user.id).length, 2)
          assert.equal(due.filter((x) => x.userId === reviewer.id).length, 1)
          assert.equal(
            (await collectHiringReminders(tx, now, org.id)).length,
            0,
          )
          await tx.interview.update({
            where: { id: upcoming.id },
            data: { scheduledAt: new Date(now.valueOf() + 700000) },
          })
          assert.equal(
            (await collectHiringReminders(tx, now, org.id)).length,
            1,
          )
          await tx.notificationPreference.create({
            data: { userId: user.id, inAppEnabled: false },
          })
          await tx.interview.update({
            where: { id: upcoming.id },
            data: { scheduledAt: new Date(now.valueOf() + 900000) },
          })
          assert.equal(
            (await collectHiringReminders(tx, now, org.id)).length,
            0,
          )
          await tx.interview.update({
            where: { id: upcoming.id },
            data: { status: "CANCELLED" },
          })
          await tx.interviewFeedback.create({
            data: {
              interviewId: past.id,
              reviewerId: reviewer.id,
              reviewerName: reviewer.fullName,
              reviewerRole: reviewer.role,
            },
          })
          assert.equal(
            (
              await collectHiringReminders(
                tx,
                new Date(now.valueOf() + 90000000),
                org.id,
              )
            ).length,
            0,
          )
          await tx.job.update({
            where: { id: job.id },
            data: { status: "CLOSED" },
          })
          assert.equal(
            await tx.job.findFirst({ where: openReviewJob(job.id, now) }),
            null,
          )
          throw rollback
        },
        { timeout: 30000 },
      )
    } catch (e) {
      if (e !== rollback) throw e
    } finally {
      await prisma.$disconnect()
    }
  },
)
