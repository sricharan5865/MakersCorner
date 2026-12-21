import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { JobStatus, OrgStatus, Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../lib/prisma";
import { shouldAutoShortlist } from "../lib/matching";
import { handleRouteError } from "../lib/routeHelpers";
import {
  buildJobSearchAndConditions,
  buildWorkModeWhere,
  parseJobSearchTerms,
} from "../lib/jobSearch";
import { prepareScreeningAnswers } from "../lib/screeningAnswers";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { notifyOrgRoles, notifySuperAdmins } from "../services/notificationService";
import {
  detectFormCvDiscrepancies,
  scoreCandidateForJob,
} from "../services/intelligenceEngine";

const router = Router();

const publicWriteLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: "Too many submissions from this IP. Please try again later.",
  keyGenerator: (req) => `public:write:${getClientIp(req)}`,
});

const statusLookupLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 30,
  message: "Too many tracking lookups. Please try again later.",
  keyGenerator: (req) => `public:status:${getClientIp(req)}`,
});

const PUBLIC_ORG_STATUSES: OrgStatus[] = [OrgStatus.ACTIVE, OrgStatus.TRIAL];
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateCode(prefix: string, length = 6): string {
  const bytes = crypto.randomBytes(length);
  let suffix = "";
  for (let i = 0; i < length; i += 1) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

async function generateUniqueTrackingId(): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateCode("MC", 6);
    const existing = await prisma.application.findUnique({
      where: { trackingId: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  return generateCode("MC", 8);
}

async function generateUniqueReferralCode(): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateCode("REF", 6);
    const existing = await prisma.referral.findUnique({
      where: { referralCode: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  return generateCode("REF", 8);
}

function normalizeSkills(raw?: string[] | string): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : raw.split(",");
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

const publicApplySchema = z.object({
  jobId: z.string().min(1, "jobId is required"),
  fullName: z.string().trim().min(1, "fullName is required").max(160),
  email: z.string().trim().email("Valid email is required").max(254),
  phone: z.string().trim().max(40).optional(),
  city: z.string().trim().max(120).optional(),
  skills: z.union([z.array(z.string()), z.string()]).optional(),
  coverNote: z.string().max(4000).optional(),
  formAnswersJson: z.record(z.string(), z.unknown()).optional(),
  formAnswers: z.record(z.string(), z.unknown()).optional(),
  screeningAnswers: z.array(z.string().max(4000)).max(50).optional(),
  referralCode: z.string().trim().max(64).optional(),
});

const publicReferSchema = z.object({
  organizationId: z.string().min(1, "organizationId is required"),
  jobId: z.string().min(1).optional(),
  referrerName: z.string().trim().min(1, "referrerName is required").max(160),
  referrerEmail: z.string().trim().email("Valid referrerEmail is required").max(254),
  candidateName: z.string().trim().min(1, "candidateName is required").max(160),
  candidateEmail: z.string().trim().email("Valid candidateEmail is required").max(254),
  candidatePhone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(2000).optional(),
});

const publicJobSelect = {
  id: true,
  organizationId: true,
  title: true,
  department: true,
  location: true,
  workMode: true,
  salaryMin: true,
  salaryMax: true,
  salaryDisplay: true,
  experience: true,
  openings: true,
  applicationDeadline: true,
  type: true,
  status: true,
  description: true,
  skills: true,
  screeningQuestions: true,
  customFieldsJson: true,
  createdAt: true,
  updatedAt: true,
  organization: {
    select: {
      id: true,
      name: true,
      industry: true,
      region: true,
    },
  },
} satisfies Prisma.JobSelect;

router.get("/jobs", async (req: Request, res: Response) => {
  try {
    const rawSearch =
      typeof req.query.search === "string" && req.query.search.trim()
        ? req.query.search.trim()
        : typeof req.query.q === "string"
          ? req.query.q.trim()
          : "";
    const searchTerms = parseJobSearchTerms(rawSearch);
    const department =
      typeof req.query.department === "string" ? req.query.department.trim() : "";
    const workMode =
      typeof req.query.workMode === "string" ? req.query.workMode.trim() : "";
    const location =
      typeof req.query.location === "string" ? req.query.location.trim() : "";
    const organizationId =
      typeof req.query.organizationId === "string"
        ? req.query.organizationId.trim()
        : "";
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50),
    );
    const skip = (page - 1) * limit;

    const searchAndConditions = await buildJobSearchAndConditions(searchTerms);
    const where: Prisma.JobWhereInput = {
      status: JobStatus.ACTIVE,
      organization: {
        status: { in: PUBLIC_ORG_STATUSES },
      },
      AND: [
        {
          OR: [
            { applicationDeadline: null },
            { applicationDeadline: { gt: new Date() } },
          ],
        },
        ...searchAndConditions,
        ...(workMode ? [buildWorkModeWhere(workMode)] : []),
      ],
      ...(organizationId ? { organizationId } : {}),
      ...(department
        ? { department: { equals: department, mode: "insensitive" } }
        : {}),
      ...(location ? { location: { contains: location, mode: "insensitive" } } : {}),
    };

    const [jobs, total] = await Promise.all([
      prisma.job.findMany({
        where,
        select: publicJobSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip,
        take: limit,
      }),
      prisma.job.count({ where }),
    ]);

    res.status(200).json({ jobs, page, limit, total });
  } catch (err) {
    handleRouteError(res, err, "publicPortal/listJobs");
  }
});

router.get("/jobs/:id", async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.id);
    const job = await prisma.job.findFirst({
      where: {
        id: jobId,
        status: JobStatus.ACTIVE,
        organization: {
          status: { in: PUBLIC_ORG_STATUSES },
        },
        OR: [
          { applicationDeadline: null },
          { applicationDeadline: { gt: new Date() } },
        ],
      },
      select: publicJobSelect,
    });

    if (!job) {
      res.status(404).json({ error: "Job not found or no longer accepting applications" });
      return;
    }

    // Live employer response-time badge computed strictly from first real status transition (#279)
    const firstTransitions = await prisma.application.findMany({
      where: {
        job: { organizationId: job.organization.id },
        statusHistory: {
          some: { toStage: { not: "Applied" } },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: {
        createdAt: true,
        statusHistory: {
          where: { toStage: { not: "Applied" } },
          orderBy: { createdAt: "asc" },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
    let responseTimeBadge: string | null = null;
    const responseHours = firstTransitions
      .map((a) => {
        const firstResponse = a.statusHistory[0]?.createdAt;
        if (!firstResponse) return null;
        return Math.max(0, (firstResponse.getTime() - a.createdAt.getTime()) / 3_600_000);
      })
      .filter((h): h is number => h !== null)
      .sort((a, b) => a - b);
    if (responseHours.length >= 2) {
      const medianHours = responseHours[Math.floor(responseHours.length / 2)];
      if (medianHours <= 24) responseTimeBadge = "Replies in < 24h";
      else if (medianHours <= 72) responseTimeBadge = `Replies in ~${Math.max(1, Math.round(medianHours / 24))} days`;
      else responseTimeBadge = "Active reviewer";
    }

    res.status(200).json({ job, responseTimeBadge });
  } catch (err) {
    handleRouteError(res, err, "publicPortal/getJob");
  }
});

router.post("/apply", publicWriteLimiter, async (req: Request, res: Response) => {
  const parsed = publicApplySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid application payload",
    });
    return;
  }

  const {
    jobId,
    fullName,
    email,
    phone,
    city,
    skills,
    coverNote,
    formAnswersJson,
    formAnswers,
    referralCode,
  } = parsed.data;

  const normalizedEmail = email.toLowerCase().trim();
  const normalizedSkills = normalizeSkills(skills);
  const resolvedFormAnswers = formAnswersJson ?? formAnswers ?? {};

  try {
    const job = await prisma.job.findFirst({
      where: {
        id: jobId,
        status: JobStatus.ACTIVE,
        organization: {
          status: { in: PUBLIC_ORG_STATUSES },
        },
        OR: [
          { applicationDeadline: null },
          { applicationDeadline: { gt: new Date() } },
        ],
      },
      include: {
        organization: {
          select: { id: true, name: true, status: true },
        },
      },
    });

    if (!job) {
      res.status(404).json({ error: "Job not found or no longer accepting applications" });
      return;
    }

    // The authenticated apply route enforces these; the public one did not, so
    // a guest could apply to a closed or filled requisition.
    if (job.openings <= 0) {
      res.status(400).json({ error: "This job has no remaining openings" });
      return;
    }
    if (job.applicationDeadline && job.applicationDeadline.getTime() < Date.now()) {
      res.status(400).json({ error: "The application deadline for this job has passed" });
      return;
    }

    const screening = prepareScreeningAnswers(job.screeningQuestions, parsed.data.screeningAnswers);
    if (!screening.ok) { res.status(400).json({ error: screening.error }); return; }

    // Upsert User + CandidateProfile for guest applicant
    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { candidateProfile: true },
    });

    // A recruiter or admin must not be silently turned into a candidate by
    // applying to a public job.
    if (user && user.role !== "CANDIDATE") {
      res.status(409).json({
        error:
          "This email belongs to a staff account. Please apply with a personal email address.",
      });
      return;
    }

    if (!user) {
      const randomPasswordHash = await bcrypt.hash(
        crypto.randomBytes(24).toString("hex"),
        10,
      );
      user = await prisma.user.create({
        data: {
          email: normalizedEmail,
          passwordHash: randomPasswordHash,
          fullName,
          role: "CANDIDATE",
          candidateProfile: {
            create: {
              phone: phone || "",
              // Never invent a city for a guest applicant.
              city: city || "",
              skills: normalizedSkills,
            },
          },
        },
        include: { candidateProfile: true },
      });
    } else if (!user.candidateProfile) {
      const createdProfile = await prisma.candidateProfile.create({
        data: {
          userId: user.id,
          phone: phone || "",
          city: city || "",
          skills: normalizedSkills,
        },
      });
      user.candidateProfile = createdProfile;
    }

    const candidateProfile = user.candidateProfile!;

    const existingApplication = await prisma.application.findUnique({
      where: {
        jobId_candidateId: {
          jobId: job.id,
          candidateId: candidateProfile.id,
        },
      },
      select: { id: true },
    });

    if (existingApplication) {
      res.status(409).json({
        error: "You have already applied to this job",
      });
      return;
    }

    // Real-time duplicate phone check on public apply (#278)
    const phoneDigits = typeof phone === "string" ? phone.replace(/\D/g, "") : "";
    if (phoneDigits.length >= 10) {
      const last10 = phoneDigits.slice(-10);
      const dupPhoneApp = await prisma.application.findFirst({
        where: {
          jobId: job.id,
          candidate: { phone: { endsWith: last10 } },
        },
        select: { id: true },
      });
      if (dupPhoneApp) {
        res.status(409).json({
          error: "An application with this phone number already exists for this job",
        });
        return;
      }
    }

    const [orgConfig, orgHistoryCount, trackingId, matchedReferral] = await Promise.all([
      prisma.algorithmConfig.findFirst({
        where: { organizationId: job.organizationId },
      }),
      prisma.application.count({
        where: {
          stage: { in: ["Hired", "Joined"] },
          job: { organizationId: job.organizationId },
        },
      }),
      generateUniqueTrackingId(),
      referralCode
        ? prisma.referral.findFirst({
            where: {
              referralCode: referralCode.toUpperCase(),
              organizationId: job.organizationId,
              candidateEmail: { equals: normalizedEmail, mode: "insensitive" },
              OR: [{ jobId: job.id }, { jobId: null }],
            },
            select: { id: true, status: true },
          })
        : Promise.resolve(null),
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

    const initialStage =
      breakdown.aiDecision === "AUTO_SHORTLIST" ||
      shouldAutoShortlist(breakdown.score, job.autoShortlistThreshold)
        ? "Shortlisted"
        : "Applied";

    const application = await prisma.$transaction(async (tx) => {
      const created = await tx.application.create({
        data: {
          jobId: job.id,
          candidateId: candidateProfile.id,
          stage: initialStage,
          coverNote: coverNote?.trim() || "",
          matchScore: breakdown.score,
          aiDecision: breakdown.aiDecision,
          scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue,
          formAnswersJson: { ...resolvedFormAnswers, screeningAnswers: screening.answers } as Prisma.InputJsonValue,
          discrepanciesJson: discrepancies as unknown as Prisma.InputJsonValue,
          trackingId,
        },
        select: {
          id: true,
          jobId: true,
          stage: true,
          matchScore: true,
          aiDecision: true,
          trackingId: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await tx.ingestionLog.create({
        data: {
          organizationId: job.organizationId,
          source: "PUBLIC_PORTAL",
          candidateId: candidateProfile.id,
          status: "PROCESSED",
          message: `Public application submitted for "${job.title}" (${trackingId})`,
        },
      });

      if (matchedReferral && matchedReferral.status === "SUBMITTED") {
        await tx.referral.update({
          where: { id: matchedReferral.id },
          data: {
            status: "APPLIED",
            candidateId: candidateProfile.id,
            applicationId: created.id,
          },
        });
      }

      return created;
    });

    void notifyOrgRoles(job.organizationId, ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"], {
      category: "APPLICATION",
      title: `New application: ${job.title}`,
      detail: `${fullName} applied via public portal (${application.trackingId}).`,
      to: "/employer/pipeline",
    });

    res.status(201).json({
      trackingId: application.trackingId,
      application: {
        ...application,
        jobTitle: job.title,
        companyName: job.organization.name,
      },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      res.status(409).json({ error: "You have already applied to this job" });
      return;
    }
    handleRouteError(res, err, "publicPortal/apply");
  }
});

router.get("/status/:trackingId", statusLookupLimiter, async (req: Request, res: Response) => {
  try {
    const trackingId = String(req.params.trackingId).trim().toUpperCase();
    if (!trackingId) {
      res.status(400).json({ error: "trackingId is required" });
      return;
    }

    const application = await prisma.application.findUnique({
      where: { trackingId },
      select: {
        trackingId: true,
        stage: true,
        createdAt: true,
        updatedAt: true,
        job: {
          select: {
            title: true,
            department: true,
            location: true,
            workMode: true,
            organization: {
              select: { name: true },
            },
          },
        },
      },
    });

    if (!application) {
      res.status(404).json({ error: "Application not found for this tracking ID" });
      return;
    }

    res.status(200).json({
      status: {
        trackingId: application.trackingId,
        stage: application.stage,
        jobTitle: application.job.title,
        department: application.job.department,
        location: application.job.location,
        workMode: application.job.workMode,
        companyName: application.job.organization.name,
        appliedAt: application.createdAt,
        updatedAt: application.updatedAt,
      },
    });
  } catch (err) {
    handleRouteError(res, err, "publicPortal/status");
  }
});

router.post("/refer", publicWriteLimiter, async (req: Request, res: Response) => {
  const parsed = publicReferSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid referral payload",
    });
    return;
  }

  const {
    organizationId,
    jobId,
    referrerName,
    referrerEmail,
    candidateName,
    candidateEmail,
    candidatePhone,
    notes,
  } = parsed.data;

  try {
    const org = await prisma.organization.findFirst({
      where: {
        id: organizationId,
        status: { in: PUBLIC_ORG_STATUSES },
      },
      select: { id: true, name: true },
    });

    if (!org) {
      res.status(404).json({ error: "Organization not found or inactive" });
      return;
    }

    if (jobId) {
      const job = await prisma.job.findFirst({
        where: {
          id: jobId,
          organizationId: org.id,
          status: JobStatus.ACTIVE,
        },
        select: { id: true },
      });
      if (!job) {
        res.status(404).json({ error: "Job not found for this organization" });
        return;
      }
    }

    const referralCode = await generateUniqueReferralCode();

    const referral = await prisma.referral.create({
      data: {
        organizationId: org.id,
        jobId: jobId ?? null,
        referrerName,
        referrerEmail: referrerEmail.toLowerCase(),
        candidateName,
        candidateEmail: candidateEmail.toLowerCase(),
        candidatePhone: candidatePhone || null,
        referralCode,
        status: "SUBMITTED",
        notes: notes || null,
      },
    });

    res.status(201).json({
      referral,
      referralCode: referral.referralCode,
    });
  } catch (err) {
    handleRouteError(res, err, "publicPortal/refer");
  }
});

// GET /api/public/careers/:slug — Per-tenant branded career page
router.get("/careers/:slug", async (req: Request, res: Response) => {
  const rawSlug = String(req.params.slug || "").trim().toLowerCase();
  if (!rawSlug || rawSlug.length > 120) {
    res.status(400).json({ error: "Career page slug is required" });
    return;
  }
  try {
    const selectFields = {
      id: true,
      name: true,
      slug: true,
      industry: true,
      region: true,
      careerTagline: true,
    } as const;
    let org = await prisma.organization.findFirst({
      where: {
        status: { in: PUBLIC_ORG_STATUSES },
        OR: [
          { slug: { equals: rawSlug, mode: "insensitive" } },
          { id: rawSlug },
        ],
      },
      select: selectFields,
    });
    if (!org) {
      // Bounded fallback for orgs that have no explicit slug stored yet
      const slugify = (s: string) =>
        s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const candidates = await prisma.organization.findMany({
        where: { status: { in: PUBLIC_ORG_STATUSES }, slug: null },
        select: selectFields,
        take: 100,
      });
      org = candidates.find((o) => slugify(o.name) === rawSlug) ?? null;
    }
    if (!org) {
      res.status(404).json({ error: "Career page not found" });
      return;
    }
    const jobs = await prisma.job.findMany({
      where: {
        organizationId: org.id,
        status: "ACTIVE",
        OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: new Date() } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        title: true,
        department: true,
        location: true,
        workMode: true,
        salaryDisplay: true,
        experience: true,
        skills: true,
        createdAt: true,
        openings: true,
      },
    });
    res.status(200).json({ organization: org, jobs });
  } catch (err) {
    handleRouteError(res, err, "publicPortal/careers");
  }
});

const jobReportLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: "Too many reports submitted. Please try again later.",
  keyGenerator: (req) => `public:report:${getClientIp(req)}`,
});

const jobReportSchema = z.object({
  reason: z.enum(["SCAM_OR_FRAUD", "MISLEADING_PAY", "EXPIRED_OR_FAKE", "DISCRIMINATION", "SPAM", "OTHER"]),
  details: z.string().trim().max(1000).optional(),
  reporterEmail: z.string().trim().email().max(254).optional().or(z.literal("")),
});

// POST /api/public/jobs/:id/report — Candidate / visitor fake-job or abuse report
router.post("/jobs/:id/report", jobReportLimiter, async (req: Request, res: Response) => {
  const parsed = jobReportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid report payload" });
    return;
  }
  const jobId = String(req.params.id);
  try {
    const job = await prisma.job.findUnique({
      where: { id: jobId },
      select: { id: true, title: true, organizationId: true, organization: { select: { name: true } } },
    });
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    await prisma.auditLog.create({
      data: {
        actorId: null,
        action: "JOB_REPORTED",
        targetType: "Job",
        targetId: job.id,
        metadata: {
          jobTitle: job.title,
          organizationId: job.organizationId,
          orgName: job.organization.name,
          reason: parsed.data.reason,
          details: parsed.data.details || "",
          reporterEmail: parsed.data.reporterEmail || null,
          ip: getClientIp(req),
        },
      },
    });
    void notifySuperAdmins({
      category: "TRUST_SAFETY",
      title: `Job reported: ${job.title}`,
      detail: `${job.organization.name} · Reason: ${parsed.data.reason.replace(/_/g, " ")}`,
      to: "/admin/audit",
    });
    res.status(201).json({ ok: true, message: "Thank you. Our trust & safety team has been notified." });
  } catch (err) {
    handleRouteError(res, err, "publicPortal/report-job");
  }
});

export default router;
