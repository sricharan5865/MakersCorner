import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { handleRouteError } from "../lib/routeHelpers";
import { createSignedDownloadToken, verifySignedDownloadToken } from "../lib/signedLinks";
import { checkOfferConsistency } from "../lib/offerConsistency";
import { inspectEnvSecrets } from "../lib/secretRotation";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";

const router = Router();

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * GET /api/set3/jobs/feed.xml — Public RSS 2.0 feed for active jobs (IMP3-081).
 */
router.get("/jobs/feed.xml", async (req, res) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const location = typeof req.query.location === "string" ? req.query.location.trim().slice(0, 120) : "";
    const configuredOrigin = process.env.CLIENT_ORIGIN?.split(",")[0]?.trim();
    if (!configuredOrigin && process.env.NODE_ENV === "production") {
      res.status(503).json({ error: "Feed base URL (CLIENT_ORIGIN) is not configured" });
      return;
    }
    const baseUrl = (configuredOrigin || "http://localhost:8443").replace(/\/+$/, "");

    const jobs = await prisma.job.findMany({
      where: {
        status: "ACTIVE",
        organization: { status: { in: ["ACTIVE", "TRIAL"] } },
        ...(q
          ? {
              OR: [
                { title: { contains: q, mode: "insensitive" } },
                { department: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
        ...(location ? { location: { contains: location, mode: "insensitive" } } : {}),
      },
      select: {
        id: true,
        title: true,
        location: true,
        workMode: true,
        salaryDisplay: true,
        updatedAt: true,
        organization: { select: { name: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
    });

    const items = jobs
      .map((job) => {
        const link = `${baseUrl}/jobs/${encodeURIComponent(job.id)}`;
        const title = `${job.title} — ${job.organization.name}`;
        const desc = [job.location, job.workMode, job.salaryDisplay].filter(Boolean).join(" · ");
        return [
          "    <item>",
          `      <title>${escapeXml(title)}</title>`,
          `      <link>${escapeXml(link)}</link>`,
          `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
          `      <description>${escapeXml(desc)}</description>`,
          `      <pubDate>${job.updatedAt.toUTCString()}</pubDate>`,
          "    </item>",
        ].join("\n");
      })
      .join("\n");

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0">',
      "  <channel>",
      "    <title>MakersCorner Active Jobs</title>",
      `    <link>${escapeXml(baseUrl)}</link>`,
      "    <description>Latest open roles published on MakersCorner</description>",
      items,
      "  </channel>",
      "</rss>",
    ].join("\n");

    res.setHeader("Content-Type", "application/rss+xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300");
    res.send(xml);
  } catch (err) {
    handleRouteError(res, err, "GET /api/set3/jobs/feed.xml");
  }
});

/**
 * GET /api/set3/duplicate-check — Detect active applications to same job/org before submit (IMP3-015).
 */
router.get("/duplicate-check", requireAuth, async (req, res) => {
  try {
    const jobId = typeof req.query.jobId === "string" ? req.query.jobId.trim() : "";
    const orgId = typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : "";
    if (!jobId && !orgId) {
      res.json({ hasDuplicate: false, existing: [] });
      return;
    }

    const profile = await prisma.candidateProfile.findUnique({
      where: { userId: req.user!.id },
      select: { id: true },
    });
    if (!profile) {
      res.json({ hasDuplicate: false, existing: [] });
      return;
    }

    const terminalStages = ["Rejected", "Withdrawn", "Hired", "Joined"];
    const matches = await prisma.application.findMany({
      where: {
        candidateId: profile.id,
        stage: { notIn: terminalStages },
        ...(jobId ? { jobId } : orgId ? { job: { organizationId: orgId } } : {}),
      },
      select: {
        id: true,
        jobId: true,
        stage: true,
        createdAt: true,
        job: { select: { title: true, organization: { select: { name: true } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    });

    res.json({ hasDuplicate: matches.length > 0, existing: matches });
  } catch (err) {
    handleRouteError(res, err, "GET /api/set3/duplicate-check");
  }
});

/**
 * GET /api/set3/new-device-check — Check whether current userAgent is new for caller (IMP3-043).
 */
router.get("/new-device-check", requireAuth, async (req, res) => {
  try {
    const currentUa = (req.get("user-agent") ?? "").slice(0, 300);
    const sessions = await prisma.userSession.findMany({
      where: { userId: req.user!.id },
      select: { id: true, userAgent: true, ipAddress: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    const priorSessions = sessions.slice(1);
    const priorMatches = priorSessions.filter((s) => s.userAgent === currentUa);
    res.json({
      isFirstLogin: sessions.length <= 1,
      isNewDevice: sessions.length > 1 && priorMatches.length === 0,
      knownDeviceCount: new Set(sessions.map((s) => s.userAgent)).size,
      totalSessionsChecked: sessions.length,
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/set3/new-device-check");
  }
});

/**
 * POST /api/set3/signed-link — Mint short-lived HMAC-signed download token (IMP3-044).
 */
const signedLinkSchema = z.object({
  resourceType: z.enum(["resume", "document", "offer"]),
  resourceId: z.string().min(1).max(120),
  ttlSeconds: z.number().int().min(30).max(3600).optional(),
});

router.post("/signed-link", requireAuth, async (req, res) => {
  try {
    const data = signedLinkSchema.parse(req.body);
    const user = req.user!;
    const isSuperAdmin = user.role === "SUPER_ADMIN";
    const isOrgMember = user.role !== "CANDIDATE" && Boolean(user.organizationId);

    if (data.resourceType === "resume") {
      const resume = await prisma.resumeVersion.findUnique({
        where: { id: data.resourceId },
        select: {
          id: true,
          candidateId: true,
          candidate: { select: { userId: true, privacyJson: true } },
        },
      });
      if (!resume) {
        res.status(404).json({ error: "Resume not found" });
        return;
      }
      let authorized = isSuperAdmin || resume.candidate.userId === user.id;
      if (!authorized && isOrgMember && user.organizationId) {
        const [app, org] = await Promise.all([
          prisma.application.findFirst({
            where: { candidateId: resume.candidateId, job: { organizationId: user.organizationId } },
            select: { id: true },
          }),
          prisma.organization.findUnique({
            where: { id: user.organizationId },
            select: { name: true },
          }),
        ]);
        authorized =
          Boolean(app) ||
          isCandidateDiscoverableToOrg(resume.candidate.privacyJson, org?.name, {
            requireDirectView: true,
          });
      }
      if (!authorized) {
        res.status(403).json({ error: "Not authorized to access this resume" });
        return;
      }
    } else if (data.resourceType === "document") {
      const doc = await prisma.documentRequest.findUnique({
        where: { id: data.resourceId },
        select: {
          id: true,
          organizationId: true,
          candidate: { select: { userId: true } },
        },
      });
      if (!doc) {
        res.status(404).json({ error: "Document not found" });
        return;
      }
      const authorized =
        isSuperAdmin ||
        doc.candidate.userId === user.id ||
        (isOrgMember && user.organizationId === doc.organizationId);
      if (!authorized) {
        res.status(403).json({ error: "Not authorized to access this document" });
        return;
      }
    } else if (data.resourceType === "offer") {
      const offer = await prisma.offer.findUnique({
        where: { id: data.resourceId },
        select: {
          id: true,
          organizationId: true,
          candidate: { select: { userId: true } },
        },
      });
      if (!offer) {
        res.status(404).json({ error: "Offer not found" });
        return;
      }
      const authorized =
        isSuperAdmin ||
        offer.candidate?.userId === user.id ||
        (isOrgMember && user.organizationId === offer.organizationId);
      if (!authorized) {
        res.status(403).json({ error: "Not authorized to access this offer" });
        return;
      }
    }

    const { token, expiresAt } = createSignedDownloadToken({
      resourceType: data.resourceType,
      resourceId: data.resourceId,
      userId: user.id,
      ttlSeconds: data.ttlSeconds,
    });
    res.json({ token, expiresAt });
  } catch (err) {
    handleRouteError(res, err, "POST /api/set3/signed-link");
  }
});

/**
 * GET /api/set3/signed-link/verify — Verify a signed download token (IMP3-044).
 */
router.get("/signed-link/verify", requireAuth, (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  const result = verifySignedDownloadToken(token);
  if (!result.valid || !result.payload) {
    res.status(401).json({ valid: false, reason: result.reason });
    return;
  }
  if (result.payload.uid !== req.user!.id && req.user!.role !== "SUPER_ADMIN") {
    res.status(403).json({ valid: false, reason: "Token does not belong to caller" });
    return;
  }
  res.json({ valid: true, payload: result.payload });
});

/**
 * POST /api/set3/offer-check — Verify offer letter text against canonical offer terms (IMP3-054).
 */
const offerCheckSchema = z.object({
  roleTitle: z.string().min(1).max(200),
  compensation: z.string().min(1).max(200),
  joiningDate: z.string().max(120).optional(),
  location: z.string().max(200).optional(),
  letterText: z.string().min(1).max(40000),
});

router.post(
  "/offer-check",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  (req, res) => {
    try {
      const data = offerCheckSchema.parse(req.body);
      const report = checkOfferConsistency(
        {
          roleTitle: data.roleTitle,
          compensation: data.compensation,
          joiningDate: data.joiningDate,
          location: data.location,
        },
        data.letterText
      );
      res.json(report);
    } catch (err) {
      handleRouteError(res, err, "POST /api/set3/offer-check");
    }
  }
);

/**
 * GET /api/set3/source-of-hire — Source breakdown for org applications & hires (IMP3-061).
 */
router.get(
  "/source-of-hire",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req, res) => {
    try {
      const orgId =
        req.user!.role === "SUPER_ADMIN"
          ? typeof req.query.organizationId === "string" && req.query.organizationId.trim()
            ? req.query.organizationId.trim()
            : null
          : req.user!.organizationId ?? null;
      const jobWhere = orgId ? { organizationId: orgId } : {};

      const [totalApps, hiredApps, referralsCount, outreachCount] = await Promise.all([
        prisma.application.count({ where: { job: jobWhere } }),
        prisma.application.count({ where: { job: jobWhere, stage: { in: ["Hired", "Joined"] } } }),
        prisma.referral.count({ where: orgId ? { organizationId: orgId } : {} }),
        prisma.outreachRecipient.count({
          where: orgId ? { campaign: { organizationId: orgId } } : {},
        }),
      ]);

      res.json({
        organizationId: orgId ?? "GLOBAL",
        applicationsTotal: totalApps,
        hiresTotal: hiredApps,
        referralsLogged: referralsCount,
        outreachRecipientsReached: outreachCount,
        note: "Referrals are tracked in a separate table and may overlap with applications until a per-application source column is backfilled.",
      });
    } catch (err) {
      handleRouteError(res, err, "GET /api/set3/source-of-hire");
    }
  }
);

/**
 * GET /api/set3/secret-rotation — Metadata-only secret strength & rotation dashboard (IMP3-103).
 */
router.get("/secret-rotation", requireAuth, requireRole("SUPER_ADMIN"), async (_req, res) => {
  try {
    const envSecrets = inspectEnvSecrets();
    const [activeApiKeys, activeWebhooks] = await Promise.all([
      prisma.apiKey.count({ where: { revokedAt: null } }),
      prisma.webhookSubscription.count({ where: { isActive: true } }),
    ]);

    res.json({
      checkedAt: new Date().toISOString(),
      secrets: envSecrets,
      databaseCredentialCounts: {
        activeApiKeys,
        activeWebhookSubscriptions: activeWebhooks,
      },
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/set3/secret-rotation");
  }
});

export default router;
