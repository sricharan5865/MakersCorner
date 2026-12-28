import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { Prisma, type UserRole } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError, resolveActorId } from "../lib/routeHelpers";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import { EMPLOYER_ROLES } from "../lib/roles";
import { requireAuth, requireRole } from "../middleware/auth";
import { scoreCandidateForJob } from "../services/intelligenceEngine";

const router = Router();

const ALLOWED_ROLES: UserRole[] = [
  ...(Array.from(EMPLOYER_ROLES) as UserRole[]),
  "SUPER_ADMIN",
];

router.use(requireAuth, requireRole(...ALLOWED_ROLES));

function resolveOrgScope(
  req: Request,
  res: Response,
): { isSuperAdmin: boolean; organizationId: string | null } | null {
  const user = req.user!;
  if (user.role === "SUPER_ADMIN") {
    const queryOrgId =
      typeof req.query.organizationId === "string" && req.query.organizationId.trim()
        ? req.query.organizationId.trim()
        : null;
    return { isSuperAdmin: true, organizationId: queryOrgId };
  }
  if (!user.organizationId || user.organizationId.startsWith("demo-")) {
    res.status(403).json({ error: "Organization membership is required" });
    return null;
  }
  return { isSuperAdmin: false, organizationId: user.organizationId };
}

function canAccessOrgRecord(
  scope: { isSuperAdmin: boolean; organizationId: string | null },
  recordOrgId: string | null,
): boolean {
  if (scope.isSuperAdmin) return true;
  return recordOrgId === scope.organizationId;
}

// GET /api/ingestion/logs
router.get("/logs", async (req: Request, res: Response) => {
  try {
    const scope = resolveOrgScope(req, res);
    if (!scope) return;

    const status =
      typeof req.query.status === "string" && req.query.status.trim()
        ? req.query.status.trim()
        : undefined;
    const source =
      typeof req.query.source === "string" && req.query.source.trim()
        ? req.query.source.trim()
        : undefined;
    const page = Math.min(10000, Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1));
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50),
    );
    const skip = (page - 1) * limit;

    const where: Prisma.IngestionLogWhereInput = {
      ...(scope.organizationId ? { organizationId: scope.organizationId } : {}),
      ...(status ? { status } : {}),
      ...(source ? { source } : {}),
    };

    const [logs, total] = await Promise.all([
      prisma.ingestionLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.ingestionLog.count({ where }),
    ]);

    res.status(200).json({ logs, total, page, limit });
  } catch (err) {
    handleRouteError(res, err, "ingestion/logs");
  }
});

// POST /api/ingestion/logs/:id/re-evaluate
router.post("/logs/:id/re-evaluate", async (req: Request, res: Response) => {
  try {
    const scope = resolveOrgScope(req, res);
    if (!scope) return;

    const logId = req.params.id;
    const log = await prisma.ingestionLog.findUnique({ where: { id: logId } });
    if (!log) {
      res.status(404).json({ error: "Ingestion log not found" });
      return;
    }
    if (!canAccessOrgRecord(scope, log.organizationId)) {
      res.status(403).json({ error: "You do not have access to this ingestion log" });
      return;
    }

    if (!log.candidateId) {
      const updatedLog = await prisma.ingestionLog.update({
        where: { id: log.id },
        data: {
          status: log.status === "FAILED" ? "PENDING" : log.status,
          message: log.message || "No candidate linked to re-evaluate",
        },
      });
      res.status(200).json({
        log: updatedLog,
        rescoredApplications: 0,
        bestMatch: null,
      });
      return;
    }

    const targetOrgId = log.organizationId ?? scope.organizationId;

    const candidate = await prisma.candidateProfile.findUnique({
      where: { id: log.candidateId },
      include: {
        user: { select: { fullName: true, email: true } },
        resumeChunks: {
          select: { section: true, text: true, embedding: true },
          take: 20,
        },
        applications: {
          where: targetOrgId
            ? { job: { organizationId: targetOrgId } }
            : undefined,
          include: {
            job: true,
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
        },
      },
    });

    if (!candidate) {
      const updatedLog = await prisma.ingestionLog.update({
        where: { id: log.id },
        data: {
          status: "FAILED",
          message: `Linked candidate ${log.candidateId} no longer exists`,
        },
      });
      res.status(200).json({
        log: updatedLog,
        rescoredApplications: 0,
        bestMatch: null,
      });
      return;
    }

    const [orgConfig, orgHistoryCount] = await Promise.all([
      prisma.algorithmConfig.findFirst({
        where: targetOrgId ? { organizationId: targetOrgId } : { organizationId: null },
      }),
      prisma.application.count({
        where: {
          stage: { in: ["Hired", "Joined"] },
          ...(targetOrgId ? { job: { organizationId: targetOrgId } } : {}),
        },
      }),
    ]);

    const appUpdates: Array<{
      id: string;
      matchScore: number;
      aiDecision: string;
      scoreBreakdown: Prisma.InputJsonValue;
    }> = [];
    for (const app of candidate.applications) {
      const allFeedbacks = app.interviews.flatMap((iv) => iv.feedbacks);
      const breakdown = scoreCandidateForJob(
        candidate,
        app.job,
        orgConfig,
        allFeedbacks,
        orgHistoryCount,
      );
      appUpdates.push({
        id: app.id,
        matchScore: breakdown.score,
        aiDecision: breakdown.aiDecision,
        scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue,
      });
    }
    const rescoredApplications = appUpdates.length;

    let bestMatch: {
      jobId: string;
      jobTitle: string;
      matchScore: number;
      aiDecision: string;
    } | null = null;

    if (targetOrgId) {
      const activeJobs = await prisma.job.findMany({
        where: { organizationId: targetOrgId, status: "ACTIVE" },
        take: 25,
      });
      for (const job of activeJobs) {
        const breakdown = scoreCandidateForJob(
          candidate,
          job,
          orgConfig,
          [],
          orgHistoryCount,
        );
        if (!bestMatch || breakdown.score > bestMatch.matchScore) {
          bestMatch = {
            jobId: job.id,
            jobTitle: job.title,
            matchScore: breakdown.score,
            aiDecision: breakdown.aiDecision,
          };
        }
      }
    }

    const summaryMsg = bestMatch
      ? `Re-evaluated ${candidate.user.fullName}: best match ${bestMatch.jobTitle} (${bestMatch.matchScore}% - ${bestMatch.aiDecision})`
      : `Re-evaluated ${candidate.user.fullName}: ${rescoredApplications} application(s) rescored`;

    const updatedLog = await prisma.$transaction(async (tx) => {
      for (const update of appUpdates) {
        await tx.application.update({
          where: { id: update.id },
          data: {
            matchScore: update.matchScore,
            aiDecision: update.aiDecision,
            scoreBreakdown: update.scoreBreakdown,
          },
        });
      }
      return tx.ingestionLog.update({
        where: { id: log.id },
        data: {
          status: "PROCESSED",
          message: summaryMsg.slice(0, 500),
        },
      });
    });

    res.status(200).json({
      log: updatedLog,
      rescoredApplications,
      bestMatch,
    });
  } catch (err) {
    handleRouteError(res, err, "ingestion/re-evaluate");
  }
});

// GET /api/ingestion/pending-cvs
router.get("/pending-cvs", async (req: Request, res: Response) => {
  try {
    const scope = resolveOrgScope(req, res);
    if (!scope) return;

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [pendingLogs, pendingApplications] = await Promise.all([
      prisma.ingestionLog.findMany({
        where: {
          ...(scope.organizationId ? { organizationId: scope.organizationId } : {}),
          status: { in: ["PENDING", "DUPLICATE", "FAILED"] },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.application.findMany({
        where: {
          ...(scope.organizationId
            ? { job: { organizationId: scope.organizationId } }
            : {}),
          OR: [
            { stage: "Applied", createdAt: { lt: sevenDaysAgo } },
            { aiDecision: { in: ["PENDING", "HOLD_REVIEW"] } },
          ],
        },
        include: {
          job: { select: { id: true, title: true, department: true } },
          resume: { select: { id: true, title: true, fileName: true } },
          candidate: {
            include: {
              user: { select: { id: true, fullName: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
        take: 100,
      }),
    ]);

    res.status(200).json({
      pendingLogs,
      pendingApplications,
      totalPending: pendingLogs.length + pendingApplications.length,
      cutoffDate: sevenDaysAgo.toISOString(),
    });
  } catch (err) {
    handleRouteError(res, err, "ingestion/pending-cvs");
  }
});

const resolveDuplicateSchema = z.object({
  logId: z.string().min(1, "logId is required").max(120),
  action: z.enum(["update", "skip", "create-new"]),
});

// POST /api/ingestion/resolve-duplicate
router.post("/resolve-duplicate", async (req: Request, res: Response) => {
  const parsed = resolveDuplicateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid resolve-duplicate payload",
    });
    return;
  }

  try {
    const scope = resolveOrgScope(req, res);
    if (!scope) return;

    const { logId, action } = parsed.data;
    const log = await prisma.ingestionLog.findUnique({ where: { id: logId } });
    if (!log) {
      res.status(404).json({ error: "Ingestion log not found" });
      return;
    }
    if (!canAccessOrgRecord(scope, log.organizationId)) {
      res.status(403).json({ error: "You do not have access to this ingestion log" });
      return;
    }

    const actorId = await resolveActorId(req.user);

    if (action === "skip") {
      const updatedLog = await prisma.$transaction(async (tx) => {
        const record = await tx.ingestionLog.update({
          where: { id: log.id },
          data: {
            status: "SKIPPED",
            message: "Duplicate skipped by recruiter",
          },
        });
        await tx.auditLog.create({
          data: {
            actorId,
            action: "INGESTION_DUPLICATE_SKIPPED",
            targetType: "IngestionLog",
            targetId: log.id,
          },
        });
        return record;
      });
      res.status(200).json({ log: updatedLog, action, candidateId: log.candidateId });
      return;
    }

    if (action === "update") {
      if (log.candidateId && !scope.isSuperAdmin && scope.organizationId) {
        const [cand, org] = await Promise.all([
          prisma.candidateProfile.findUnique({
            where: { id: log.candidateId },
            select: {
              id: true,
              privacyJson: true,
              applications: {
                where: { job: { organizationId: scope.organizationId } },
                select: { id: true },
                take: 1,
              },
            },
          }),
          prisma.organization.findUnique({
            where: { id: scope.organizationId },
            select: { name: true },
          }),
        ]);
        if (!cand) {
          res.status(404).json({ error: "Linked candidate not found" });
          return;
        }
        const hasOrgLink = cand.applications.length > 0;
        const discoverable = isCandidateDiscoverableToOrg(cand.privacyJson, org?.name, {
          requireDirectView: true,
        });
        if (!hasOrgLink && !discoverable) {
          res.status(403).json({
            error: "You do not have permission to update this candidate profile",
          });
          return;
        }
      }
      const updatedLog = await prisma.$transaction(async (tx) => {
        if (log.candidateId) {
          await tx.candidateProfile.update({
            where: { id: log.candidateId },
            data: { updatedAt: new Date() },
          });
        }
        const record = await tx.ingestionLog.update({
          where: { id: log.id },
          data: {
            status: "PROCESSED",
            message: log.candidateId
              ? "Duplicate resolved: existing candidate profile updated"
              : "Duplicate resolved: marked as updated",
          },
        });
        await tx.auditLog.create({
          data: {
            actorId,
            action: "INGESTION_DUPLICATE_UPDATED",
            targetType: "IngestionLog",
            targetId: log.id,
          },
        });
        return record;
      });
      res.status(200).json({ log: updatedLog, action, candidateId: log.candidateId });
      return;
    }

    // action === "create-new"
    let sourceProfile: {
      id: string;
      headline: string;
      summary: string;
      skills: string[];
      resumeText: string;
      experienceJson: Prisma.JsonValue;
      privacyJson: Prisma.JsonValue;
      user: { fullName: string };
      applications?: Array<{ id: string }>;
    } | null = null;

    if (log.candidateId) {
      sourceProfile = await prisma.candidateProfile.findUnique({
        where: { id: log.candidateId },
        include: {
          user: { select: { fullName: true } },
          ...(scope.organizationId
            ? {
                applications: {
                  where: { job: { organizationId: scope.organizationId } },
                  select: { id: true },
                  take: 1,
                },
              }
            : {}),
        },
      });
      if (sourceProfile && !scope.isSuperAdmin && scope.organizationId) {
        const org = await prisma.organization.findUnique({
          where: { id: scope.organizationId },
          select: { name: true },
        });
        const hasOrgLink = (sourceProfile.applications?.length ?? 0) > 0;
        const discoverable = isCandidateDiscoverableToOrg(
          sourceProfile.privacyJson,
          org?.name,
          { requireDirectView: true },
        );
        if (!hasOrgLink && !discoverable) {
          res.status(403).json({
            error: "You do not have permission to clone this candidate profile",
          });
          return;
        }
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const aliasEmail = `sourced+${crypto.randomUUID().slice(0, 8)}@candidate.local`;
      const newUser = await tx.user.create({
        data: {
          email: aliasEmail,
          // A valid bcrypt hash, and no organization: candidates are platform
          // users, not tenant staff.
          passwordHash: await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10),
          fullName:
            sourceProfile?.user?.fullName ||
            log.fileName?.slice(0, 80) ||
            "Sourced Candidate",
          role: "CANDIDATE",
        },
      });

      const newProfile = await tx.candidateProfile.create({
        data: {
          userId: newUser.id,
          headline: sourceProfile?.headline || log.fileName || "Sourced Candidate",
          summary: sourceProfile?.summary || "",
          skills: sourceProfile?.skills || [],
          resumeText: sourceProfile?.resumeText || "",
          experienceJson: (sourceProfile?.experienceJson ?? []) as Prisma.InputJsonValue,
        },
      });

      const updatedLog = await tx.ingestionLog.update({
        where: { id: log.id },
        data: {
          candidateId: newProfile.id,
          status: "PROCESSED",
          message: `Duplicate resolved: created new candidate profile (${newProfile.id})`,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId,
          action: "INGESTION_DUPLICATE_CREATED_NEW",
          targetType: "IngestionLog",
          targetId: log.id,
          metadata: { newCandidateId: newProfile.id },
        },
      });

      return { updatedLog, candidateId: newProfile.id };
    });

    res.status(200).json({
      log: result.updatedLog,
      action,
      candidateId: result.candidateId,
    });
  } catch (err) {
    handleRouteError(res, err, "ingestion/resolve-duplicate");
  }
});

export default router;
