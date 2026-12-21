import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../lib/prisma";
import { applyApplicationStageTransition } from "../lib/stageTransitions";
import { calculateHiringPlan } from "../lib/hiringPlan";

test("candidate and employer workflow records persist together", {
  skip: process.env.RUN_WORKFLOW_DB_TESTS !== "1",
}, async () => {
  const rollback = new Error("Rollback synthetic workflow fixtures");
  const suffix = randomUUID();
  try {
    await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: `Workflow test ${suffix}` } });
      const user = await tx.user.create({ data: {
        email: `${suffix}@example.invalid`, fullName: "Workflow Test", passwordHash: "fixture",
        role: "CANDIDATE", candidateProfile: { create: { skills: ["React"], certifications: [] } },
      }, include: { candidateProfile: true } });
      const candidateId = user.candidateProfile!.id;
      const job = await tx.job.create({ data: {
        organizationId: org.id, title: "Test Engineer", skills: ["React"],
        screeningQuestions: ["Why this role?"], openings: 1,
      } });
      const app = await tx.application.create({ data: {
        candidateId, jobId: job.id, formAnswersJson: { screeningAnswers: [{ question: "Why this role?", answer: "Relevant experience" }] },
      } });
      await tx.candidateSavedSearch.create({ data: { candidateId, name: "Remote", filters: ["Remote"], sort: "salary" } });
      const external = await tx.externalApplication.create({ data: {
        candidateId, company: "Example", role: "Engineer", appliedAt: "2026-12-20",
      } });
      await tx.externalApplication.update({ where: { id: external.id }, data: { stage: "Interview" } });
      await tx.applicationCheckIn.create({ data: { applicationId: app.id, requestedFields: ["interest", "noticePeriodDays"] } });
      await tx.applicationCheckIn.update({
        where: { applicationId: app.id }, data: { responseJson: { interest: "Interested", noticePeriodDays: 30 }, respondedAt: new Date() },
      });
      await tx.applicationCheckIn.update({ where: { applicationId: app.id }, data: { reviewedAt: new Date(), reviewNote: "Reviewed" } });
      const plan = await tx.hiringPlan.create({ data: {
        jobId: job.id, targetHires: 1, targetDate: "2027-01-20", weeklyCapacity: 5, interviewToHire: 25, sourcingCost: 1000,
      } });
      const post = await tx.communityPost.create({ data: {
        authorId: user.id, audience: "CANDIDATE", title: "Practice", body: "Discussion",
        replies: { create: { authorId: user.id, body: "Reply" } },
      }, include: { replies: true } });
      const careerPlan = await tx.careerPlan.create({ data: {
        candidateId, targetRole: "Engineer",
        milestones: [{ id: "one", title: "Practice", done: true, dueDate: "" }],
        updates: { create: { completed: 1, total: 1, skills: ["React"] } },
      }, include: { updates: true } });
      const referral = await tx.referral.create({ data: {
        organizationId: org.id, jobId: job.id, candidateId, applicationId: app.id,
        referrerName: "Referrer", referrerEmail: "referrer@example.invalid",
        candidateName: "Workflow Test", candidateEmail: user.email, referralCode: `TEST-${suffix}`, status: "APPLIED",
      } });
      await applyApplicationStageTransition(tx, { applicationId: app.id, toStage: "Hired", actorId: null });
      const stored = await tx.application.findUniqueOrThrow({ where: { id: app.id }, include: { checkIn: true } });
      assert.equal(stored.checkIn?.reviewNote, "Reviewed");
      assert.deepEqual(stored.checkIn?.responseJson, { interest: "Interested", noticePeriodDays: 30 });
      assert.equal((await tx.candidateSavedSearch.count({ where: { candidateId } })), 1);
      assert.equal((await tx.externalApplication.findUniqueOrThrow({ where: { id: external.id } })).stage, "Interview");
      assert.equal((await tx.referral.findUniqueOrThrow({ where: { id: referral.id } })).status, "HIRED");
      assert.equal(post.replies.length, 1);
      assert.equal(careerPlan.updates[0].completed, 1);
      assert.deepEqual(careerPlan.updates[0].skills, ["React"]);
      assert.equal(calculateHiringPlan(plan, 1).costPerHire, 1000);
      throw rollback;
    }, { timeout: 30000 });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    await prisma.$disconnect();
  }
});
