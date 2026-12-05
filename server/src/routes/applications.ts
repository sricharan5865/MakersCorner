import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import {
  ensureCandidateProfileId,
  handleRouteError,
  resolveActorId,
} from "../lib/routeHelpers";
import { shouldAutoShortlist } from "../lib/matching";
import { EMPLOYER_ROLES } from "../lib/roles";
import { ALLOWED_STAGES, TERMINAL_STAGES } from "../lib/stages";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  detectFormCvDiscrepancies,
  scoreCandidateForJob,
} from "../services/intelligenceEngine";

const router = Router();

const createApplicationSchema = z.object({
  jobId: z.string().optional(),
  jobTitle: z.string().optional(),
  resumeId: z.string().optional(),
  coverNote: z.string().max(4000).optional(),
  formAnswers: z.record(z.string(), z.unknown()).optional(),
  formAnswersJson: z.record(z.string(), z.unknown()).optional(),
});

const updateStageSchema = z.object({
  stage: z.enum(ALLOWED_STAGES),
});

class NoOpeningsError extends Error {
  constructor() {
    super("This requisition has no remaining openings");
    this.name = "NoOpeningsError";
  }
}

const HIRED_STAGES = new Set(["Hired", "Joined"]);

router.get("/", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50));
    const skip = (page - 1) * limit;
    let whereClause: Record<string, unknown> = {};

    if (user.role === "SUPER_ADMIN") {
      whereClause = {};
    } else if (user.role === "CANDIDATE") {
      whereClause = { candidate: { userId: user.id } };
    } else if (EMPLOYER_ROLES.has(user.role)) {
      if (!user.organizationId || user.organizationId.startsWith("demo-")) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      whereClause = { job: { organizationId: user.organizationId } };
    } else {
      res.status(403).json({ error: "Insufficient permissions for this action" });
      return;
    }

    const [applications, total] = await Promise.all([
      prisma.application.findMany({
        where: whereClause,
        include: {
          job: {
            include: { organization: { select: { id: true, name: true } } },
          },
          resume: { select: { id: true, title: true, fileName: true } },
          candidate: {
            include: {
              user: { select: { id: true, fullName: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.application.count({ where: whereClause }),
    ]);

    res.status(200).json({ applications, page, limit, total });
  } catch (err) {
    handleRouteError(res, err, "applications/list");
  }
});

router.post(
  "/",
  requireAuth,
  requireRole("CANDIDATE", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = createApplicationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid application payload",
      });
      return;
    }

    const { jobId, jobTitle, resumeId, coverNote, formAnswers, formAnswersJson } =
      parsed.data;
    const resolvedFormAnswers = formAnswers ?? formAnswersJson ?? null;
    if (!jobId && !jobTitle) {
      res.status(400).json({ error: "Either jobId or jobTitle is required" });
      return;
    }

    try {
      const candidateId = await ensureCandidateProfileId(req.user!);
      if (!candidateId) {
        res.status(404).json({ error: "Candidate profile not found" });
        return;
      }

      const candidateProfile = await prisma.candidateProfile.findUnique({
        where: { id: candidateId },
        include: {
          user: { select: { fullName: true, email: true } },
          resumeChunks: {
            select: { section: true, text: true, embedding: true },
            take: 20,
          },
        },
      });
      if (!candidateProfile) {
        res.status(404).json({ error: "Candidate profile not found" });
        return;
      }

      let job = null;
      if (jobId) {
        job = await prisma.job.findUnique({
          where: { id: jobId },
          include: { organization: { select: { status: true } } },
        });
      } else if (jobTitle) {
        const matches = await prisma.job.findMany({
          where: {
            title: { equals: jobTitle.trim(), mode: "insensitive" },
            status: "ACTIVE",
            organization: { status: { in: ["ACTIVE", "TRIAL"] } },
          },
          include: { organization: { select: { status: true } } },
          take: 2,
        });
        if (matches.length > 1) {
          res.status(409).json({
            error: "Multiple active jobs share this title; please apply using jobId",
          });
          return;
        }
        job = matches[0] ?? null;
      }

      if (!job) {
        res.status(404).json({ error: "Target job not found" });
        return;
      }

      if (job.status !== "ACTIVE") {
        res.status(400).json({ error: "This job is not accepting applications" });
        return;
      }

      if (job.openings <= 0) {
        res.status(400).json({ error: "This job has no remaining openings" });
        return;
      }

      if (job.applicationDeadline && job.applicationDeadline < new Date()) {
        res.status(400).json({ error: "The application deadline for this job has passed" });
        return;
      }

      if (job.organization.status !== "ACTIVE" && job.organization.status !== "TRIAL") {
        res.status(403).json({ error: "This organization is not currently active" });
        return;
      }

      let validResumeId: string | null = null;
      if (resumeId) {
        const resume = await prisma.resumeVersion.findFirst({
          where: { id: resumeId, candidateId },
          select: { id: true },
        });
        if (!resume) {
          res.status(403).json({
            error: "Resume not found or does not belong to your profile",
          });
          return;
        }
        validResumeId = resume.id;
      }

      const [orgConfig, orgHistoryCount] = await Promise.all([
        prisma.algorithmConfig.findFirst({
          where: { organizationId: job.organizationId },
        }),
        prisma.application.count({
          where: {
            stage: { in: ["Hired", "Joined"] },
            job: { organizationId: job.organizationId },
          },
        }),
      ]);

      const breakdown = scoreCandidateForJob(
        candidateProfile,
        job,
        orgConfig,
        [],
        orgHistoryCount,
      );
      const discrepancies = detectFormCvDiscrepancies(
        resolvedFormAnswers,
        candidateProfile as unknown as Record<string, unknown>,
      );

      const computedMatchScore = breakdown.score;
      const initialStage =
        breakdown.aiDecision === "AUTO_SHORTLIST" ||
        shouldAutoShortlist(computedMatchScore, job.autoShortlistThreshold)
          ? "Shortlisted"
          : "Applied";
      const actorId = await resolveActorId(req.user);

      const application = await prisma.$transaction(async (tx) => {
        const record = await tx.application.create({
          data: {
            jobId: job.id,
            candidateId,
            resumeId: validResumeId,
            stage: initialStage,
            coverNote: coverNote?.trim() || "",
            matchScore: computedMatchScore,
            aiDecision: breakdown.aiDecision,
            scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue,
            formAnswersJson: (resolvedFormAnswers ?? {}) as Prisma.InputJsonValue,
            discrepanciesJson: discrepancies as unknown as Prisma.InputJsonValue,
          },
          include: {
            job: { include: { organization: { select: { name: true } } } },
            resume: { select: { id: true, title: true, fileName: true } },
          },
        });

        await tx.auditLog.create({
          data: {
            actorId,
            action: "APPLICATION_SUBMITTED",
            targetType: "Application",
            targetId: record.id,
            metadata: {
              jobId: job.id,
              jobTitle: job.title,
              candidateId,
              matchScore: computedMatchScore,
              aiDecision: breakdown.aiDecision,
              initialStage,
              actorEmail: req.user?.email ?? null,
            },
          },
        });

        return record;
      });

      res.status(201).json({ application });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        res.status(409).json({ error: "You have already applied to this job" });
        return;
      }
      handleRouteError(res, err, "applications/create");
    }
  },
);

router.patch(
  "/:id/stage",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = updateStageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid stage payload",
      });
      return;
    }

    const applicationId = String(req.params.id);

    try {
      const existing = await prisma.application.findUnique({
        where: { id: applicationId },
        include: { job: { select: { organizationId: true } } },
      });

      if (!existing) {
        res.status(404).json({ error: "Application not found" });
        return;
      }

      if (
        req.user!.role !== "SUPER_ADMIN" &&
        existing.job.organizationId !== req.user!.organizationId
      ) {
        res.status(403).json({
          error: "You do not have permission to update this application",
        });
        return;
      }

      if (
        req.user!.role !== "SUPER_ADMIN" &&
        TERMINAL_STAGES.has(existing.stage) &&
        existing.stage !== parsed.data.stage
      ) {
        res.status(400).json({
          error: `Cannot move application out of terminal stage "${existing.stage}"`,
        });
        return;
      }

      const actorId = await resolveActorId(req.user);
      const application = await prisma.$transaction(async (tx) => {
        const updated = await tx.application.update({
          where: { id: applicationId },
          data: { stage: parsed.data.stage },
        });

        // Filling a role consumes one opening; moving back out of a hired
        // stage gives it back. An already-full requisition cannot be
        // over-hired by flipping another candidate to Hired.
        const wasHired = HIRED_STAGES.has(existing.stage);
        const isHired = HIRED_STAGES.has(parsed.data.stage);
        if (wasHired !== isHired) {
          const job = await tx.job.findUnique({
            where: { id: updated.jobId },
            select: { openings: true, title: true },
          });
          if (job) {
            if (isHired && job.openings <= 0) {
              throw new NoOpeningsError();
            }
            const remaining = isHired
              ? job.openings - 1
              : job.openings + 1;
            await tx.job.update({
              where: { id: updated.jobId },
              data: {
                openings: remaining,
                // Reopen a requisition that was auto-closed when it filled up.
                ...(isHired && remaining === 0
                  ? { status: "CLOSED" }
                  : !isHired && job.openings === 0
                    ? { status: "ACTIVE" }
                    : {}),
              },
            });
            await tx.auditLog.create({
              data: {
                actorId,
                action: "JOB_OPENINGS_UPDATED",
                targetType: "Job",
                targetId: updated.jobId,
                metadata: {
                  title: job.title,
                  openings: remaining,
                  reason: isHired ? "CANDIDATE_HIRED" : "HIRE_REVERTED",
                  applicationId,
                  actorEmail: req.user?.email ?? null,
                },
              },
            });
          }
        }

        await tx.auditLog.create({
          data: {
            actorId,
            action: "APPLICATION_STAGE_UPDATED",
            targetType: "Application",
            targetId: updated.id,
            metadata: {
              stage: updated.stage,
              actorEmail: req.user?.email ?? null,
            },
          },
        });

        return updated;
      });

      res.status(200).json({ application });
    } catch (err) {
      if (err instanceof NoOpeningsError) {
        res.status(400).json({ error: err.message });
        return;
      }
      handleRouteError(res, err, "applications/update-stage");
    }
  },
);

router.delete("/:id", requireAuth, async (req: Request, res: Response) => {
  const applicationId = String(req.params.id);

  try {
    const existing = await prisma.application.findUnique({
      where: { id: applicationId },
      include: {
        candidate: { select: { userId: true } },
        job: { select: { organizationId: true } },
      },
    });

    if (!existing) {
      res.status(404).json({ error: "Application not found" });
      return;
    }

    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const isOwningCandidate =
      req.user!.role === "CANDIDATE" &&
      existing.candidate.userId === req.user!.id;
    const isOwningEmployer =
      EMPLOYER_ROLES.has(req.user!.role) &&
      Boolean(req.user!.organizationId) &&
      existing.job.organizationId === req.user!.organizationId;

    if (!isSuperAdmin && !isOwningCandidate && !isOwningEmployer) {
      res.status(403).json({
        error: "You do not have permission to delete this application",
      });
      return;
    }

    // Hired/Joined applications are the hiring record. Deleting them used to
    // erase history with no way to restore it (#20).
    const TERMINAL_RECORDS = new Set(["Hired", "Joined"]);
    if (TERMINAL_RECORDS.has(existing.stage) && !isSuperAdmin) {
      res.status(400).json({
        error: `Applications in the "${existing.stage}" stage cannot be deleted; the hiring record must be preserved.`,
      });
      return;
    }

    const actorId = await resolveActorId(req.user);
    await prisma.$transaction(async (tx) => {
      await tx.application.delete({
        where: { id: applicationId },
      });

      await tx.auditLog.create({
        data: {
          actorId,
          action: isOwningCandidate ? "APPLICATION_WITHDRAWN" : "APPLICATION_DELETED",
          targetType: "Application",
          targetId: applicationId,
          metadata: { actorEmail: req.user?.email ?? null },
        },
      });
    });

    res.status(200).json({ ok: true, id: applicationId });
  } catch (err) {
    handleRouteError(res, err, "applications/delete");
  }
});

router.post(
  "/:id/rescore",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const applicationId = String(req.params.id);
    try {
      const existing = await prisma.application.findUnique({
        where: { id: applicationId },
        include: {
          job: true,
          candidate: {
            include: {
              user: { select: { fullName: true, email: true } },
              resumeChunks: {
                select: { section: true, text: true, embedding: true },
                take: 20,
              },
            },
          },
          interviews: {
            include: {
              feedbacks: {
                select: {
                  technicalScore: true,
                  problemSolvingScore: true,
                  communicationScore: true,
                  cultureScore: true,
                  recommendation: true,
                },
              },
            },
          },
        },
      });

      if (!existing) {
        res.status(404).json({ error: "Application not found" });
        return;
      }

      if (
        req.user!.role !== "SUPER_ADMIN" &&
        existing.job.organizationId !== req.user!.organizationId
      ) {
        res.status(403).json({
          error: "You do not have permission to rescore this application",
        });
        return;
      }

      const [orgConfig, orgHistoryCount] = await Promise.all([
        prisma.algorithmConfig.findFirst({
          where: { organizationId: existing.job.organizationId },
        }),
        prisma.application.count({
          where: {
            stage: { in: ["Hired", "Joined"] },
            job: { organizationId: existing.job.organizationId },
          },
        }),
      ]);

      const allFeedbacks = existing.interviews.flatMap((iv) => iv.feedbacks);
      const breakdown = scoreCandidateForJob(
        existing.candidate,
        existing.job,
        orgConfig,
        allFeedbacks,
        orgHistoryCount,
      );

      const actorId = await resolveActorId(req.user);
      const updated = await prisma.$transaction(async (tx) => {
        const record = await tx.application.update({
          where: { id: applicationId },
          data: {
            matchScore: breakdown.score,
            aiDecision: breakdown.aiDecision,
            scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId,
            action: "APPLICATION_RESCORED",
            targetType: "Application",
            targetId: applicationId,
            metadata: {
              previousScore: existing.matchScore,
              newScore: breakdown.score,
              previousDecision: existing.aiDecision,
              newDecision: breakdown.aiDecision,
              actorEmail: req.user?.email ?? null,
            },
          },
        });

        return record;
      });

      res.status(200).json({ application: updated, breakdown });
    } catch (err) {
      handleRouteError(res, err, "applications/rescore");
    }
  },
);

export default router;
