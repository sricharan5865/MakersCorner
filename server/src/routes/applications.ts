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
import { ALLOWED_STAGES, isPermittedTerminalTransition } from "../lib/stages";
import { prepareScreeningAnswers } from "../lib/screeningAnswers";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  detectFormCvDiscrepancies,
  scoreCandidateForJob,
} from "../services/intelligenceEngine";
import { notifyOrgRoles, notifyUser } from "../services/notificationService";
import { sendDirectEmail } from "../services/emailAutomation";
import { domainEvents } from "../lib/events";
import {
  applyApplicationStageTransition,
  NoOpeningsError as SharedNoOpeningsError,
} from "../lib/stageTransitions";

const router = Router();

const createApplicationSchema = z.object({
  jobId: z.string().optional(),
  jobTitle: z.string().optional(),
  resumeId: z.string().optional(),
  coverNote: z.string().max(4000).optional(),
  formAnswers: z.record(z.string(), z.unknown()).optional(),
  formAnswersJson: z.record(z.string(), z.unknown()).optional(),
  screeningAnswers: z.array(z.string()).optional(),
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
    if (typeof req.query.candidateId === "string" && req.query.candidateId) {
      whereClause = { ...whereClause, candidateId: req.query.candidateId };
    }
    if (typeof req.query.applicationId === "string" && req.query.applicationId) {
      whereClause = { ...whereClause, id: req.query.applicationId };
    }

    const [applications, total] = await Promise.all([
      prisma.application.findMany({
        where: whereClause,
        include: {
          job: {
            include: { organization: { select: { id: true, name: true } } },
          },
          resume: { select: { id: true, title: true, fileName: true } },
          statusHistory: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 1,
            select: { toStage: true, createdAt: true },
          },
          candidate: {
            include: {
              user: { select: { id: true, fullName: true, email: true } },
            },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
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

      const screening = prepareScreeningAnswers(job.screeningQuestions, parsed.data.screeningAnswers);
      if (!screening.ok) { res.status(400).json({ error: screening.error }); return; }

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
            formAnswersJson: {
              ...(resolvedFormAnswers ?? {}), screeningAnswers: screening.answers,
            } as Prisma.InputJsonValue,
            discrepanciesJson: discrepancies as unknown as Prisma.InputJsonValue,
          },
          include: {
            job: { include: { organization: { select: { name: true } } } },
            resume: { select: { id: true, title: true, fileName: true } },
          },
        });

        // Auto-attribute matching Referral record using new optional FKs (#210)
        if (req.user?.email) {
          await tx.referral.updateMany({
            where: {
              organizationId: job.organizationId,
              candidateEmail: { equals: req.user.email, mode: "insensitive" },
              OR: [{ jobId: job.id }, { jobId: null }],
              applicationId: null,
            },
            data: {
              candidateId,
              applicationId: record.id,
              status: "APPLIED",
            },
          });
        }

        await tx.applicationStatusHistory.create({
          data: {
            applicationId: record.id,
            fromStage: null,
            toStage: initialStage,
            actorId,
            note:
              initialStage === "Shortlisted"
                ? "Auto-shortlisted on submission by matching engine"
                : "Application submitted",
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

      // Match public apply notification behavior so signed-in applications notify HR too (F30).
      void notifyOrgRoles(job.organizationId, ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"], {
        category: "APPLICATION",
        title: `New application: ${job.title}`,
        detail: `${req.user?.fullName || req.user?.email || "Candidate"} applied (${initialStage}).`,
        to: "/employer/pipeline",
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
        !isPermittedTerminalTransition(existing.stage, parsed.data.stage)
      ) {
        res.status(400).json({
          error: `Cannot move application out of terminal stage "${existing.stage}"`,
        });
        return;
      }

      const actorId = await resolveActorId(req.user);
      const { application, fromStage, changed } = await prisma.$transaction(async (tx) => {
        const result = await applyApplicationStageTransition(tx, {
          applicationId,
          toStage: parsed.data.stage,
          actorId,
          actorEmail: req.user?.email ?? null,
          allowTerminalExit: req.user!.role === "SUPER_ADMIN",
          reason:
            parsed.data.stage === "Hired" || parsed.data.stage === "Joined"
              ? "CANDIDATE_HIRED"
              : existing.stage === "Hired" || existing.stage === "Joined"
                ? "HIRE_REVERTED"
                : "STAGE_UPDATED",
        });

        if (result.changed) {
          await tx.auditLog.create({
            data: {
              actorId,
              action: "APPLICATION_STAGE_UPDATED",
              targetType: "Application",
              targetId: result.application.id,
              metadata: {
                fromStage: result.fromStage,
                stage: result.application.stage,
                actorEmail: req.user?.email ?? null,
              },
            },
          });
        }

        return result;
      });

      // Notify candidate in-app + best-effort email on actual stage transitions (#123)
      if (changed && fromStage !== application.stage) {
        const candUser = await prisma.candidateProfile.findUnique({
          where: { id: application.candidateId },
          select: { userId: true, user: { select: { email: true, fullName: true } } },
        });
        if (candUser?.userId) {
          void notifyUser(candUser.userId, {
            organizationId: existing.job.organizationId,
            category: "APPLICATION",
            title: `Application status updated: ${application.stage}`,
            detail: `Your application status moved to "${application.stage}".`,
            to: "/candidate/applications",
          });
        }
        if (
          candUser?.user?.email &&
          ["Shortlisted", "Interview", "Offer Released", "Hired", "Rejected"].includes(application.stage)
        ) {
          void sendDirectEmail({
            organizationId: existing.job.organizationId,
            toEmail: candUser.user.email,
            subject: `Application update: ${application.stage}`,
            body: `Hi ${candUser.user.fullName || "Candidate"},\n\nYour application status has been updated to: ${application.stage}.\n\nLog in to MakersCorner to view details and next steps.`,
            templateKey: `stage_${application.stage.toLowerCase().replace(/\s+/g, "_")}`,
          }).catch(() => undefined);
        }
      }

      res.status(200).json({ application });
    } catch (err) {
      if (err instanceof NoOpeningsError || err instanceof SharedNoOpeningsError) {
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
      req.user!.role !== "INTERVIEWER" &&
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
    if (isOwningCandidate && existing.stage === "Withdrawn") {
      res.status(200).json({ ok: true, id: applicationId });
      return;
    }

    const actorId = await resolveActorId(req.user);
    await prisma.$transaction(async (tx) => {
      if (isOwningCandidate) {
        await applyApplicationStageTransition(tx, {
          applicationId, toStage: "Withdrawn", actorId, actorEmail: req.user?.email ?? null,
          note: "Withdrawn by candidate",
        });
      } else {
        await tx.application.delete({ where: { id: applicationId } });
      }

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

    if (isOwningCandidate) {
      void notifyOrgRoles(existing.job.organizationId, ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"], {
        category: "APPLICATION",
        title: "Candidate withdrew application",
        detail: `${req.user?.email || "A candidate"} withdrew their application.`,
        to: "/employer/candidates",
      });
    }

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

// GET /api/applications/:id/history — Immutable application status history
router.get("/:id/history", requireAuth, async (req: Request, res: Response) => {
  try {
    const app = await prisma.application.findUnique({
      where: { id: String(req.params.id) },
      include: {
        job: { select: { organizationId: true } },
        candidate: { select: { userId: true } },
      },
    });
    if (!app) {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    const isOwner = req.user!.role === "CANDIDATE" && app.candidate.userId === req.user!.id;
    const isOrg = EMPLOYER_ROLES.has(req.user!.role) && app.job.organizationId === req.user!.organizationId;
    if (req.user!.role !== "SUPER_ADMIN" && !isOwner && !isOrg) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const history = await prisma.applicationStatusHistory.findMany({
      where: { applicationId: app.id },
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({ history });
  } catch (err) {
    handleRouteError(res, err, "applications/history");
  }
});

// PATCH /api/applications/:id/assign — Assign recruiter & optional rejection reason
router.patch(
  "/:id/assign",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = z.object({
      assignedRecruiterId: z.string().nullable().optional(),
      rejectionReason: z.string().max(500).nullable().optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid assignment payload" });
      return;
    }
    try {
      const app = await prisma.application.findUnique({
        where: { id: String(req.params.id) },
        include: { job: { select: { organizationId: true } } },
      });
      if (!app) {
        res.status(404).json({ error: "Application not found" });
        return;
      }
      if (req.user!.role !== "SUPER_ADMIN" && app.job.organizationId !== req.user!.organizationId) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }
      if (parsed.data.assignedRecruiterId) {
        const assignee = await prisma.user.findUnique({
          where: { id: parsed.data.assignedRecruiterId },
          select: { id: true, isActive: true, organizationId: true, role: true },
        });
        if (
          !assignee ||
          !assignee.isActive ||
          assignee.role === "CANDIDATE" ||
          assignee.organizationId !== app.job.organizationId
        ) {
          res.status(400).json({ error: "Assigned recruiter must be an active member of this organization" });
          return;
        }
      }
      const updated = await prisma.application.update({
        where: { id: app.id },
        data: {
          ...(parsed.data.assignedRecruiterId !== undefined ? { assignedRecruiterId: parsed.data.assignedRecruiterId } : {}),
          ...(parsed.data.rejectionReason !== undefined ? { rejectionReason: parsed.data.rejectionReason } : {}),
        },
        select: { id: true, assignedRecruiterId: true, rejectionReason: true },
      });
      await prisma.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "APPLICATION_ASSIGNED",
          targetType: "Application",
          targetId: app.id,
          metadata: {
            assignedRecruiterId: updated.assignedRecruiterId,
            rejectionReason: updated.rejectionReason,
          },
        },
      }).catch(() => undefined);
      res.status(200).json({ application: updated });
    } catch (err) {
      handleRouteError(res, err, "applications/assign");
    }
  },
);

export default router;
