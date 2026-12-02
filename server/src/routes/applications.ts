import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import {
  handleRouteError,
  resolveActorId,
  resolveCandidateProfileId,
} from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();

const EMPLOYER_ROLES = new Set([
  "RECRUITER",
  "HIRING_MANAGER",
  "INTERVIEWER",
  "COMPANY_ADMIN",
]);

const ALLOWED_STAGES = [
  "Applied",
  "Under review",
  "Shortlisted",
  "Assessment",
  "Interview",
  "Interview Round 1",
  "Interview Round 2",
  "Final Round",
  "Offer Extended",
  "Offer Released",
  "Hired",
  "Joined",
  "Rejected",
  "Withdrawn",
] as const;

const TERMINAL_STAGES = new Set(["Hired", "Joined", "Withdrawn"]);

function computeMatchScore(candidateSkills: string[], jobSkills: string[]): number {
  const normalizedJobSkills = jobSkills
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (normalizedJobSkills.length === 0) {
    return 0;
  }

  const candidateSkillSet = new Set(
    candidateSkills.map((s) => s.trim().toLowerCase()).filter(Boolean),
  );
  let matched = 0;
  for (const skill of normalizedJobSkills) {
    if (candidateSkillSet.has(skill)) {
      matched += 1;
    }
  }

  return Math.max(0, Math.min(100, Math.round((matched / normalizedJobSkills.length) * 100)));
}

const createApplicationSchema = z.object({
  jobId: z.string().optional(),
  jobTitle: z.string().optional(),
  resumeId: z.string().optional(),
  coverNote: z.string().max(4000).optional(),
});

const updateStageSchema = z.object({
  stage: z.enum(ALLOWED_STAGES),
});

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

    const { jobId, jobTitle, resumeId, coverNote } = parsed.data;
    if (!jobId && !jobTitle) {
      res.status(400).json({ error: "Either jobId or jobTitle is required" });
      return;
    }

    try {
      const candidateId = await resolveCandidateProfileId(req.user!);
      if (!candidateId) {
        res.status(404).json({ error: "Candidate profile not found" });
        return;
      }

      const candidateProfile = await prisma.candidateProfile.findUnique({
        where: { id: candidateId },
        select: { id: true, skills: true },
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

      const computedMatchScore = computeMatchScore(
        candidateProfile.skills,
        job.skills,
      );
      const initialStage =
        computedMatchScore >= job.autoShortlistThreshold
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

export default router;
