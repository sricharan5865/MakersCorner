import { Router, type Request, type Response } from "express";
import type { UserRole } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { handleRouteError, resolveCandidateProfileId, resolveOrganizationId } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import { domainEvents } from "../lib/events";

const router = Router();
const EMPLOYER_OR_ADMIN = [...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[];
const EMPLOYER_OPS = ["RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"] as UserRole[];

const mcqQuestionSchema = z
  .object({
    prompt: z.string().trim().min(1).max(500),
    options: z.array(z.string().trim().min(1).max(200)).min(2).max(6).optional(),
    correctIndex: z.number().int().min(0).max(5).optional(),
  })
  .superRefine((q, ctx) => {
    if (q.correctIndex !== undefined) {
      if (!q.options || q.correctIndex >= q.options.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "correctIndex must be within the question's options range",
        });
      }
    }
  });

const createAssessmentSchema = z.object({
  title: z.string().trim().min(2).max(160),
  type: z.enum(["MCQ", "CODING", "CASE_STUDY", "ASSIGNMENT", "COMMUNICATION"]).default("MCQ"),
  jobId: z.string().optional(),
  durationMins: z.number().int().min(5).max(480).default(30),
  passingScore: z.number().int().min(0).max(100).default(60),
  instructions: z.string().max(4000).default(""),
  questions: z.array(mcqQuestionSchema).max(50).default([]),
});

router.get("/", requireAuth, requireRole(...EMPLOYER_OR_ADMIN), async (req: Request, res: Response) => {
  try {
    const orgId = await resolveOrganizationId(req.user!.organizationId);
    if (!orgId && req.user!.role !== "SUPER_ADMIN") {
      res.status(403).json({ error: "Organization membership required" });
      return;
    }
    const assessments = await prisma.assessment.findMany({
      where: orgId ? { organizationId: orgId } : undefined,
      include: {
        submissions: {
          orderBy: { createdAt: "desc" },
          include: {
            candidate: { include: { user: { select: { fullName: true, email: true } } } },
            application: { select: { id: true, stage: true, job: { select: { title: true } } } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    res.status(200).json({ assessments });
  } catch (err) {
    handleRouteError(res, err, "assessments/list");
  }
});

router.post("/", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = createAssessmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid assessment payload" });
    return;
  }
  try {
    const orgId = await resolveOrganizationId(req.user!.organizationId);
    if (!orgId) {
      res.status(403).json({ error: "Organization membership required" });
      return;
    }
    if (parsed.data.jobId) {
      const job = await prisma.job.findUnique({
        where: { id: parsed.data.jobId },
        select: { id: true, organizationId: true },
      });
      if (!job || (req.user!.role !== "SUPER_ADMIN" && job.organizationId !== orgId)) {
        res.status(404).json({ error: "Job not found in this organization" });
        return;
      }
    }
    const assessment = await prisma.assessment.create({
      data: {
        organizationId: orgId,
        jobId: parsed.data.jobId || null,
        title: parsed.data.title,
        type: parsed.data.type,
        durationMins: parsed.data.durationMins,
        passingScore: parsed.data.passingScore,
        instructions: parsed.data.instructions,
        questionsJson: JSON.parse(JSON.stringify(parsed.data.questions)),
        createdById: req.user!.id,
      },
    });
    res.status(201).json({ assessment });
  } catch (err) {
    handleRouteError(res, err, "assessments/create");
  }
});

router.post("/:id/assign", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = z.object({
    applicationId: z.string().min(1),
    dueAt: z.string().datetime().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "applicationId is required" });
    return;
  }
  try {
    const assessment = await prisma.assessment.findUnique({ where: { id: String(req.params.id) } });
    if (!assessment) {
      res.status(404).json({ error: "Assessment not found" });
      return;
    }
    if (req.user!.role !== "SUPER_ADMIN" && assessment.organizationId !== req.user!.organizationId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const app = await prisma.application.findUnique({
      where: { id: parsed.data.applicationId },
      include: {
        job: { select: { organizationId: true } },
        candidate: { select: { id: true, userId: true } },
      },
    });
    if (!app || app.job.organizationId !== assessment.organizationId) {
      res.status(404).json({ error: "Application not found in this organization" });
      return;
    }
    // Validate dueAt is in the future when explicitly set
    if (parsed.data.dueAt && new Date(parsed.data.dueAt).getTime() <= Date.now()) {
      res.status(400).json({ error: "Assessment due date must be in the future" });
      return;
    }
    const existingSubmission = await prisma.assessmentSubmission.findUnique({
      where: { assessmentId_applicationId: { assessmentId: assessment.id, applicationId: app.id } },
      select: { id: true, dueAt: true },
    });
    const nextDueAt =
      parsed.data.dueAt !== undefined
        ? parsed.data.dueAt
          ? new Date(parsed.data.dueAt)
          : null
        : existingSubmission?.dueAt ?? null;
    const submission = existingSubmission
      ? await prisma.assessmentSubmission.update({
          where: { id: existingSubmission.id },
          data: { dueAt: nextDueAt },
        })
      : await prisma.assessmentSubmission.create({
          data: {
            assessmentId: assessment.id,
            applicationId: app.id,
            candidateId: app.candidateId,
            dueAt: nextDueAt,
          },
        });
    // Notify candidate only on initial assignment or when due date actually changes (F12).
    const dueChanged =
      existingSubmission &&
      (existingSubmission.dueAt?.getTime() ?? null) !== (nextDueAt?.getTime() ?? null);
    if (!existingSubmission || dueChanged) {
      domainEvents.emitEvent("assessment.assigned", {
        submissionId: submission.id,
        candidateUserId: app.candidate.userId,
        organizationId: assessment.organizationId,
        title: assessment.title,
      });
    }
    res.status(201).json({ submission });
  } catch (err) {
    handleRouteError(res, err, "assessments/assign");
  }
});

router.get("/me", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ submissions: [] });
      return;
    }
    const submissions = await prisma.assessmentSubmission.findMany({
      where: { candidateId },
      include: {
        assessment: {
          select: {
            id: true,
            title: true,
            type: true,
            durationMins: true,
            passingScore: true,
            instructions: true,
            questionsJson: true,
            organization: { select: { name: true } },
          },
        },
        application: { select: { id: true, job: { select: { title: true } } } },
      },
      orderBy: { createdAt: "desc" },
    });
    // Never leak MCQ correctIndex answers or private reviewerNote to candidates
    const sanitized = submissions.map((s) => ({
      ...s,
      score: s.sharedResult ? s.score : null,
      reviewerNote: s.sharedResult ? s.reviewerNote : "",
      assessment: {
        ...s.assessment,
        questionsJson: Array.isArray(s.assessment.questionsJson)
          ? (s.assessment.questionsJson as Array<Record<string, unknown>>).map(({ correctIndex: _c, ...rest }) => rest)
          : [],
      },
    }));
    res.status(200).json({ submissions: sanitized });
  } catch (err) {
    handleRouteError(res, err, "assessments/me");
  }
});

router.post("/submissions/:id/submit", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const parsed = z.object({
    answers: z.array(z.union([z.number(), z.string().max(4000)])).max(50).default([]),
    submissionUrl: z.string().trim().max(500).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid submission payload" });
    return;
  }
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    const submission = await prisma.assessmentSubmission.findUnique({
      where: { id: String(req.params.id) },
      include: {
        assessment: true,
        candidate: { include: { user: { select: { fullName: true } } } },
      },
    });
    if (!submission || !candidateId || submission.candidateId !== candidateId) {
      res.status(404).json({ error: "Assessment submission not found" });
      return;
    }
    if (submission.status === "SUBMITTED" || submission.status === "GRADED") {
      res.status(400).json({ error: "Assessment has already been submitted" });
      return;
    }
    if (submission.dueAt && submission.dueAt.getTime() < Date.now()) {
      res.status(400).json({ error: "This assessment deadline has passed" });
      return;
    }
    if (parsed.data.submissionUrl && !/^https?:\/\//i.test(parsed.data.submissionUrl)) {
      res.status(400).json({ error: "Submission URL must start with http:// or https://" });
      return;
    }

    // Auto-grade MCQ questions when correctIndex is defined
    let autoScore: number | null = null;
    const questions = Array.isArray(submission.assessment.questionsJson)
      ? (submission.assessment.questionsJson as Array<{ correctIndex?: number }>)
      : [];
    const gradable = questions.filter((q) => typeof q.correctIndex === "number");
    if (gradable.length > 0) {
      let correct = 0;
      questions.forEach((q, idx) => {
        if (typeof q.correctIndex === "number" && parsed.data.answers[idx] === q.correctIndex) {
          correct += 1;
        }
      });
      autoScore = Math.round((correct / gradable.length) * 100);
    }

    const allQuestionsGradable = questions.length > 0 && gradable.length === questions.length;
    const nextStatus = autoScore !== null && allQuestionsGradable ? "GRADED" : "SUBMITTED";
    const now = new Date();
    const guard = await prisma.assessmentSubmission.updateMany({
      where: {
        id: submission.id,
        status: { notIn: ["SUBMITTED", "GRADED"] },
      },
      data: {
        status: nextStatus,
        answersJson: JSON.parse(JSON.stringify(parsed.data.answers)),
        submissionUrl: parsed.data.submissionUrl || "",
        score: autoScore,
        submittedAt: now,
      },
    });
    if (guard.count === 0) {
      res.status(409).json({ error: "Assessment has already been submitted" });
      return;
    }

    domainEvents.emitEvent("assessment.submitted", {
      submissionId: submission.id,
      organizationId: submission.assessment.organizationId,
      candidateName: submission.candidate.user.fullName,
      title: submission.assessment.title,
    });

    res.status(200).json({ ok: true, status: nextStatus, submittedAt: now });
  } catch (err) {
    handleRouteError(res, err, "assessments/submit");
  }
});

router.patch("/submissions/:id/review", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = z.object({
    score: z.number().int().min(0).max(100),
    sharedResult: z.boolean().default(false),
    reviewerNote: z.string().max(2000).default(""),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid review payload" });
    return;
  }
  try {
    const submission = await prisma.assessmentSubmission.findUnique({
      where: { id: String(req.params.id) },
      include: { assessment: { select: { organizationId: true } } },
    });
    if (!submission) {
      res.status(404).json({ error: "Submission not found" });
      return;
    }
    if (req.user!.role !== "SUPER_ADMIN" && submission.assessment.organizationId !== req.user!.organizationId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    if (submission.status !== "SUBMITTED" && submission.status !== "GRADED") {
      res.status(400).json({ error: "Cannot grade an assessment before the candidate submits it" });
      return;
    }
    const updated = await prisma.assessmentSubmission.update({
      where: { id: submission.id },
      data: {
        score: parsed.data.score,
        sharedResult: parsed.data.sharedResult,
        reviewerNote: parsed.data.reviewerNote,
        status: "GRADED",
      },
    });
    res.status(200).json({ submission: updated });
  } catch (err) {
    handleRouteError(res, err, "assessments/review");
  }
});

export default router;
