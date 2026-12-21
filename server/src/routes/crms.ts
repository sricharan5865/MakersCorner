import { Router, type Request, type Response } from "express";
import type { UserRole } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { ensureCandidateProfileId, handleRouteError, resolveCandidateProfileId, resolveOrganizationId } from "../lib/routeHelpers";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();
const EMPLOYER_OR_ADMIN = [...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[];

// Job Alerts
router.get("/job-alerts", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ alerts: [] });
      return;
    }
    const alerts = await prisma.jobAlert.findMany({ where: { candidateId }, orderBy: { createdAt: "desc" } });
    res.status(200).json({ alerts });
  } catch (err) {
    handleRouteError(res, err, "crms/job-alerts:get");
  }
});

router.post("/job-alerts", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const parsed = z.object({
    keywords: z.string().trim().min(2).max(150),
    location: z.string().trim().max(100).default(""),
    workMode: z.string().trim().max(40).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid job alert" });
    return;
  }
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const alert = await prisma.jobAlert.create({
      data: {
        candidateId,
        keywords: parsed.data.keywords,
        location: parsed.data.location,
        workMode: parsed.data.workMode || null,
      },
    });
    res.status(201).json({ alert });
  } catch (err) {
    handleRouteError(res, err, "crms/job-alerts:post");
  }
});

router.delete("/job-alerts/:id", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    await prisma.jobAlert.deleteMany({ where: { id: String(req.params.id), candidateId } });
    res.status(200).json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, "crms/job-alerts:delete");
  }
});

// Profile Views
router.post("/profile-views", requireAuth, requireRole(...EMPLOYER_OR_ADMIN), async (req: Request, res: Response) => {
  const candidateId = typeof req.body?.candidateId === "string" ? req.body.candidateId.trim() : "";
  if (!candidateId) {
    res.status(400).json({ error: "candidateId is required" });
    return;
  }
  try {
    const orgId = await resolveOrganizationId(req.user!.organizationId);
    if (!orgId) {
      res.status(200).json({ ok: true });
      return;
    }
    const [org, candidate] = await Promise.all([
      prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } }),
      prisma.candidateProfile.findUnique({
        where: { id: candidateId },
        select: { id: true, privacyJson: true },
      }),
    ]);
    if (!candidate) {
      res.status(404).json({ error: "Candidate not found" });
      return;
    }
    if (
      req.user!.role !== "SUPER_ADMIN" &&
      !isCandidateDiscoverableToOrg(candidate.privacyJson, org?.name, { requireDirectView: true })
    ) {
      res.status(200).json({ ok: true, skipped: true });
      return;
    }
    // Deduplicate rapid reloads from the same org/viewer within 1 hour.
    const oneHourAgo = new Date(Date.now() - 3_600_000);
    const recent = await prisma.profileView.findFirst({
      where: { candidateId, organizationId: orgId, viewerId: req.user!.id, viewedAt: { gte: oneHourAgo } },
      select: { id: true },
    });
    if (recent) {
      res.status(200).json({ ok: true, deduplicated: true });
      return;
    }
    await prisma.profileView.create({
      data: { candidateId, organizationId: orgId, viewerId: req.user!.id },
    });
    res.status(201).json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, "crms/profile-views:post");
  }
});

router.get("/profile-views/me", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ views: [], total: 0 });
      return;
    }
    const [views, total] = await Promise.all([
      prisma.profileView.findMany({
        where: { candidateId },
        include: { organization: { select: { name: true, industry: true } } },
        orderBy: { viewedAt: "desc" },
        take: 25,
      }),
      prisma.profileView.count({ where: { candidateId } }),
    ]);
    res.status(200).json({ views, total });
  } catch (err) {
    handleRouteError(res, err, "crms/profile-views:me");
  }
});

// Candidate Experience Feedback
router.post("/experience-feedback", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const parsed = z.object({
    organizationId: z.string().min(1),
    applicationId: z.string().optional(),
    interviewId: z.string().optional(),
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(1500).default(""),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid feedback payload" });
    return;
  }
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    // Verify the candidate actually applied or interviewed with this organization before accepting feedback.
    const [hasApp, hasInterview] = await Promise.all([
      prisma.application.findFirst({
        where: {
          candidateId,
          job: { organizationId: parsed.data.organizationId },
          ...(parsed.data.applicationId ? { id: parsed.data.applicationId } : {}),
        },
        select: { id: true },
      }),
      prisma.interview.findFirst({
        where: {
          candidateId,
          organizationId: parsed.data.organizationId,
          ...(parsed.data.interviewId ? { id: parsed.data.interviewId } : {}),
        },
        select: { id: true },
      }),
    ]);
    if (!hasApp && !hasInterview) {
      res.status(403).json({
        error: "You can only submit experience feedback for organizations you have applied to or interviewed with",
      });
      return;
    }
    const feedback = await prisma.candidateExperienceFeedback.create({
      data: {
        candidateId,
        organizationId: parsed.data.organizationId,
        applicationId: parsed.data.applicationId || null,
        interviewId: parsed.data.interviewId || null,
        rating: parsed.data.rating,
        comment: parsed.data.comment,
      },
    });
    res.status(201).json({ feedback });
  } catch (err) {
    handleRouteError(res, err, "crms/experience-feedback:post");
  }
});

router.get("/experience-feedback/org", requireAuth, requireRole(...EMPLOYER_OR_ADMIN), async (req: Request, res: Response) => {
  try {
    const orgId = await resolveOrganizationId(req.user!.organizationId);
    if (!orgId && req.user!.role !== "SUPER_ADMIN") {
      res.status(403).json({ error: "Organization membership required" });
      return;
    }
    const feedbacks = await prisma.candidateExperienceFeedback.findMany({
      where: orgId ? { organizationId: orgId } : undefined,
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const avg = feedbacks.length > 0 ? Number((feedbacks.reduce((s, f) => s + f.rating, 0) / feedbacks.length).toFixed(2)) : null;
    res.status(200).json({ feedbacks, averageRating: avg });
  } catch (err) {
    handleRouteError(res, err, "crms/experience-feedback:org");
  }
});

// Notification Preferences (Phase D)
router.get("/notification-preferences", requireAuth, async (req: Request, res: Response) => {
  try {
    const pref = await prisma.notificationPreference.findUnique({ where: { userId: req.user!.id } });
    res.status(200).json({
      preferences: pref ?? { inAppEnabled: true, emailEnabled: true, whatsappEnabled: false },
    });
  } catch (err) {
    handleRouteError(res, err, "crms/notif-pref:get");
  }
});

router.put("/notification-preferences", requireAuth, async (req: Request, res: Response) => {
  const parsed = z.object({
    inAppEnabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    whatsappEnabled: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid notification preferences" });
    return;
  }
  try {
    const pref = await prisma.notificationPreference.upsert({
      where: { userId: req.user!.id },
      update: parsed.data,
      create: {
        userId: req.user!.id,
        inAppEnabled: parsed.data.inAppEnabled ?? true,
        emailEnabled: parsed.data.emailEnabled ?? true,
        whatsappEnabled: parsed.data.whatsappEnabled ?? false,
      },
    });
    res.status(200).json({ preferences: pref });
  } catch (err) {
    handleRouteError(res, err, "crms/notif-pref:put");
  }
});

// Public Professional Profile URL & Portable Career Profile API (#32, #58)
router.get("/public-profile/:candidateId", async (req: Request, res: Response) => {
  try {
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: String(req.params.candidateId) },
      select: {
        id: true,
        headline: true,
        city: true,
        noticePeriod: true,
        summary: true,
        skills: true,
        certifications: true,
        experienceJson: true,
        privacyJson: true,
        updatedAt: true,
        user: { select: { fullName: true } },
        assessments: {
          where: { status: "GRADED", sharedResult: true },
          select: { score: true, assessment: { select: { title: true, type: true } } },
        },
      },
    });
    if (!profile) {
      res.status(404).json({ error: "Profile not found" });
      return;
    }
    const privacy = (profile.privacyJson && typeof profile.privacyJson === "object"
      ? profile.privacyJson
      : {}) as { visibilityMode?: string; dpdpConsents?: { allowRecruiterDirectView?: boolean } };
    const mode = String(privacy.visibilityMode || "stealth").trim().toLowerCase();
    if (
      mode !== "public" &&
      mode !== "active"
    ) {
      res.status(403).json({ error: "This candidate profile is private" });
      return;
    }
    if (privacy.dpdpConsents?.allowRecruiterDirectView === false) {
      res.status(403).json({ error: "This candidate profile is private" });
      return;
    }
    res.status(200).json({
      profile: {
        id: profile.id,
        fullName: profile.user.fullName,
        headline: profile.headline,
        city: profile.city,
        noticePeriod: profile.noticePeriod,
        summary: profile.summary,
        skills: profile.skills,
        certifications: profile.certifications,
        experience: profile.experienceJson,
        verifiedAssessments: profile.assessments.map((a) => ({
          title: a.assessment.title,
          type: a.assessment.type,
          score: a.score,
        })),
        updatedAt: profile.updatedAt,
      },
    });
  } catch (err) {
    handleRouteError(res, err, "crms/public-profile");
  }
});

// Candidate Availability Refresh (#36)
router.post("/refresh-availability", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const updated = await prisma.candidateProfile.update({
      where: { id: candidateId },
      data: { updatedAt: new Date() },
      select: { updatedAt: true },
    });
    res.status(200).json({ ok: true, refreshedAt: updated.updatedAt });
  } catch (err) {
    handleRouteError(res, err, "crms/refresh-availability");
  }
});

// Personalized Job Digest (#11, #37)
router.get("/job-digest", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ jobs: [], matchedOn: [] });
      return;
    }
    const [profile, alerts] = await Promise.all([
      prisma.candidateProfile.findUnique({ where: { id: candidateId }, select: { skills: true, city: true } }),
      prisma.jobAlert.findMany({ where: { candidateId, isActive: true }, select: { keywords: true, location: true } }),
    ]);
    const termSet = new Set<string>();
    for (const s of profile?.skills ?? []) if (s.trim()) termSet.add(s.trim().toLowerCase());
    for (const a of alerts) {
      for (const part of a.keywords.split(/[,\s]+/)) if (part.trim().length >= 2) termSet.add(part.trim().toLowerCase());
    }
    const terms = Array.from(termSet).slice(0, 12);
    const activeJobs = await prisma.job.findMany({
      where: {
        status: "ACTIVE",
        organization: { status: { in: ["ACTIVE", "TRIAL"] } },
        OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: new Date() } }],
      },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: {
        id: true,
        title: true,
        location: true,
        workMode: true,
        salaryDisplay: true,
        skills: true,
        createdAt: true,
        organization: { select: { name: true } },
      },
    });
    const scored = activeJobs
      .map((job) => {
        const hay = `${job.title} ${job.location} ${job.skills.join(" ")}`.toLowerCase();
        const matches = terms.filter((t) => hay.includes(t));
        return { ...job, matchCount: matches.length, matchedTerms: matches };
      })
      .sort((a, b) => b.matchCount - a.matchCount || b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 12);
    res.status(200).json({ jobs: scored, matchedOn: terms });
  } catch (err) {
    handleRouteError(res, err, "crms/job-digest");
  }
});

// Salary Insights computed strictly from real active Job rows (#39, #57)
router.get("/salary-insights", requireAuth, async (req: Request, res: Response) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const jobs = await prisma.job.findMany({
      where: {
        status: "ACTIVE",
        organization: { status: { in: ["ACTIVE", "TRIAL"] } },
        OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: new Date() } }],
        ...(q ? { title: { contains: q, mode: "insensitive" } } : {}),
      },
      select: { title: true, location: true, salaryMin: true, salaryMax: true, salaryDisplay: true },
      take: 100,
    });
    const numeric = jobs
      .map((j) => {
        const min = Number(j.salaryMin || 0);
        const max = Number(j.salaryMax || 0);
        if (min <= 0 && max <= 0) return null;
        return max > 0 && min > 0 ? (min + max) / 2 : Math.max(min, max);
      })
      .filter((n): n is number => n !== null && Number.isFinite(n))
      .sort((a, b) => a - b);
    const mid = Math.floor(numeric.length / 2);
    const median =
      numeric.length === 0
        ? null
        : numeric.length % 2 === 1
          ? Math.round(numeric[mid])
          : Math.round((numeric[mid - 1] + numeric[mid]) / 2);
    const minVal = numeric.length > 0 ? Math.round(numeric[0]) : null;
    const maxVal = numeric.length > 0 ? Math.round(numeric[numeric.length - 1]) : null;
    res.status(200).json({ sampleSize: numeric.length, min: minVal, median, max: maxVal, currency: "INR" });
  } catch (err) {
    handleRouteError(res, err, "crms/salary-insights");
  }
});

export default router;
