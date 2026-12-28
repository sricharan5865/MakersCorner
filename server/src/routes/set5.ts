import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { handleRouteError } from "../lib/routeHelpers";
import { buildApplicationTimeline } from "../lib/applicationTimeline";

const router = Router();

function getScopedOrgId(req: Express.Request): string | null {
  if (req.user?.role === "SUPER_ADMIN") {
    return null;
  }
  return req.user?.organizationId ?? null;
}

/**
 * GET /api/set5/today — Recruiter Today View & Needs Decision Inbox (IMP5-081, IMP5-099).
 */
router.get(
  "/today",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req, res) => {
    try {
      const orgId = getScopedOrgId(req);
      const orgFilter = orgId ? { organizationId: orgId } : {};

      const [pendingOffers, pendingApprovals, completedInterviews, newApplications] = await Promise.all([
        prisma.offer.findMany({
          where: { ...orgFilter, status: "Pending Approval" },
          select: { id: true, candidateName: true, roleTitle: true, createdAt: true },
          orderBy: { createdAt: "asc" },
          take: 25,
        }),
        prisma.agentApproval.findMany({
          where: { ...orgFilter, status: "PENDING" },
          select: { id: true, agentName: true, actionType: true, summary: true, createdAt: true },
          orderBy: { createdAt: "asc" },
          take: 25,
        }),
        prisma.interview.findMany({
          where: {
            ...orgFilter,
            status: "COMPLETED",
            feedbacks: { none: {} },
          },
          select: { id: true, candidateName: true, role: true, roundType: true, scheduledAt: true },
          orderBy: { scheduledAt: "asc" },
          take: 25,
        }),
        prisma.application.findMany({
          where: {
            stage: "Applied",
            ...(orgId ? { job: { organizationId: orgId } } : {}),
          },
          select: {
            id: true,
            createdAt: true,
            job: { select: { id: true, title: true } },
            candidate: { select: { id: true, user: { select: { fullName: true } } } },
          },
          orderBy: { createdAt: "asc" },
          take: 25,
        }),
      ]);

      res.json({
        generatedAt: new Date().toISOString(),
        counts: {
          pendingOffers: pendingOffers.length,
          pendingApprovals: pendingApprovals.length,
          overdueFeedback: completedInterviews.length,
          unreviewedApplications: newApplications.length,
        },
        needsDecision: {
          pendingOffers,
          pendingApprovals,
          overdueFeedback: completedInterviews,
          unreviewedApplications: newApplications,
        },
      });
    } catch (err) {
      handleRouteError(res, err, "GET /api/set5/today");
    }
  }
);

/**
 * GET /api/set5/overdue-feedback — Completed interviews missing scorecards (IMP5-089).
 */
router.get(
  "/overdue-feedback",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req, res) => {
    try {
      const orgId = getScopedOrgId(req);
      const rows = await prisma.interview.findMany({
        where: {
          ...(orgId ? { organizationId: orgId } : {}),
          status: "COMPLETED",
          feedbacks: { none: {} },
        },
        select: {
          id: true,
          candidateName: true,
          role: true,
          roundType: true,
          scheduledAt: true,
          panelMembers: true,
        },
        orderBy: { scheduledAt: "asc" },
        take: 50,
      });

      const nowMs = Date.now();
      const items = rows.map((row) => ({
        ...row,
        hoursSinceInterview: Math.max(0, Math.round((nowMs - row.scheduledAt.getTime()) / 3_600_000)),
      }));

      res.json({ count: items.length, items });
    } catch (err) {
      handleRouteError(res, err, "GET /api/set5/overdue-feedback");
    }
  }
);

/**
 * GET /api/set5/applications/:id/timeline — Application stage timeline & update hint (IMP5-061).
 */
router.get("/applications/:id/timeline", requireAuth, async (req, res) => {
  try {
    const id = z.string().min(1).max(120).parse(req.params.id);
    const app = await prisma.application.findUnique({
      where: { id },
      select: {
        id: true,
        stage: true,
        createdAt: true,
        candidate: { select: { userId: true } },
        job: { select: { organizationId: true, title: true } },
        statusHistory: {
          select: { fromStage: true, toStage: true, note: true, createdAt: true },
          orderBy: { createdAt: "asc" },
          take: 100,
        },
      },
    });
    if (!app) {
      res.status(404).json({ error: "Application not found." });
      return;
    }

    const user = req.user!;
    const isOwner = app.candidate.userId === user.id;
    const isOrgMember =
      user.role !== "CANDIDATE" &&
      Boolean(user.organizationId && user.organizationId === app.job.organizationId);
    if (!isOwner && !isOrgMember && user.role !== "SUPER_ADMIN") {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    res.json({
      applicationId: app.id,
      jobTitle: app.job.title,
      ...buildApplicationTimeline(app.stage, app.statusHistory, app.createdAt),
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/set5/applications/:id/timeline");
  }
});

/**
 * GET /api/set5/admin/exceptions — Control-room exceptions home (IMP5-441).
 */
router.get("/admin/exceptions", requireAuth, requireRole("SUPER_ADMIN"), async (_req, res) => {
  try {
    const since24h = new Date(Date.now() - 86_400_000);
    const [failedOutbox, pendingApprovals, emailFailures24h, dueDeletions] = await Promise.all([
      prisma.domainEventOutbox.count({ where: { status: { in: ["FAILED", "DEAD"] } } }),
      prisma.agentApproval.count({ where: { status: "PENDING" } }),
      prisma.emailLog.count({ where: { status: "FAILED", createdAt: { gte: since24h } } }),
      prisma.deletionRequest.count({ where: { status: "SCHEDULED", scheduledFor: { lte: new Date() } } }),
    ]);

    res.json({
      checkedAt: new Date().toISOString(),
      exceptions: {
        failedOutbox,
        pendingApprovals,
        emailFailures24h,
        dueDeletions,
      },
      totalExceptions: failedOutbox + pendingApprovals + emailFailures24h + dueDeletions,
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/set5/admin/exceptions");
  }
});

/**
 * POST /api/set5/reauth-check — Password re-verification for high-risk actions (IMP5-363).
 */
const reauthSchema = z.object({
  currentPassword: z.string().min(1).max(256),
});

router.post("/reauth-check", requireAuth, async (req, res) => {
  try {
    const { currentPassword } = reauthSchema.parse(req.body);
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { passwordHash: true, isActive: true },
    });
    if (!user || !user.isActive) {
      res.status(401).json({ error: "Account not active." });
      return;
    }
    const ok = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!ok) {
      res.status(401).json({ error: "Incorrect password." });
      return;
    }
    res.json({ verified: true, verifiedAt: new Date().toISOString() });
  } catch (err) {
    handleRouteError(res, err, "POST /api/set5/reauth-check");
  }
});

export default router;
