import { applicationEmail, applicationFieldError } from "../lib/publicApplication";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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
import { extractRequestToken, isTokenRevoked, verifyAuthToken } from "../middleware/auth";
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
      if (result.length >= 50) break;
    }
  }
  return result;
}

const formAnswerValueSchema = z.union([
  z.string().max(4000),
  z.number().finite(),
  z.boolean(),
  z.null(),
  z.array(z.string().max(500)).max(50),
]);

const formAnswersRecordSchema = z
  .record(z.string().max(100), formAnswerValueSchema)
  .refine((rec) => Object.keys(rec).length <= 50, {
    message: "Too many form answer fields",
  });

const publicApplySchema = z.object({
  jobId: z.string().min(1, "jobId is required").max(200),
  fullName: z.string().trim().min(1, "fullName is required").max(160),
  email: z.string().trim().regex(applicationEmail, "Valid email is required").max(254),
  phone: z.string().trim().max(40).optional(),
  city: z.string().trim().max(120).optional(),
  skills: z
    .union([
      z.array(z.string().trim().max(100)).max(50),
      z.string().max(2000),
    ])
    .optional(),
  coverNote: z.string().max(4000).optional(),
  formAnswersJson: formAnswersRecordSchema.optional(),
  formAnswers: formAnswersRecordSchema.optional(),
  screeningAnswers: z.array(z.string().max(4000)).max(50).optional(),
  referralCode: z.string().trim().max(64).optional(),
});

const publicReferSchema = z.object({
  organizationId: z.string().min(1, "organizationId is required").max(200),
  jobId: z.string().min(1).max(200).optional(),
  referrerName: z.string().trim().min(1, "referrerName is required").max(160),
  referrerEmail: z.string().trim().email("Valid referrerEmail is required").max(254),
  candidateName: z.string().trim().min(1, "candidateName is required").max(160),
  candidateEmail: z.string().trim().email("Valid candidateEmail is required").max(254),
  candidatePhone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(2000).optional(),
});

const companyLogosDir = path.resolve(__dirname, "../../uploads/company-logos");

function readOrgLogoMeta(policyJson: unknown): { fileName: string; mimeType: string; updatedAt: string } | null {
  if (!policyJson || typeof policyJson !== "object" || Array.isArray(policyJson)) return null;
  const raw = (policyJson as Record<string, unknown>).companyLogo;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.fileName !== "string" || !obj.fileName) return null;
  return {
    fileName: path.basename(obj.fileName),
    mimeType: typeof obj.mimeType === "string" ? obj.mimeType : "image/png",
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
  };
}

function getOrgLogoUrl(orgId: string, policyJson: unknown): string | null {
  const meta = readOrgLogoMeta(policyJson);
  if (!meta) return null;
  const version = meta.updatedAt ? `?v=${encodeURIComponent(meta.updatedAt)}` : "";
  return `/api/public/company-logo/${encodeURIComponent(orgId)}${version}`;
}

function serializePublicOrg<T extends { id: string; securityPolicyJson?: unknown }>(org: T) {
  const { securityPolicyJson, ...rest } = org;
  return { ...rest, logoUrl: getOrgLogoUrl(org.id, securityPolicyJson) };
}

const publicJobSelect = {
  id: true,
  organizationId: true,
  title: true,
  department: true,
  location: true,
  workMode: true,
  _count: { select: { applications: true } },
  payPeriod: true,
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
      slug: true,
      industry: true,
      region: true,
      securityPolicyJson: true,
    },
  },
} satisfies Prisma.JobSelect;

// GET /api/public/company-logo/:orgId — Serve uploaded company profile picture/logo safely
router.get("/company-logo/:orgId", async (req: Request, res: Response) => {
  const orgId = String(req.params.orgId || "").trim();
  if (!orgId || orgId.length > 100) {
    res.status(400).json({ error: "Invalid organization ID" });
    return;
  }
  try {
    const org = await prisma.organization.findFirst({
      where: { id: orgId, status: { in: PUBLIC_ORG_STATUSES } },
      select: { id: true, securityPolicyJson: true },
    });
    if (!org) {
      res.status(404).json({ error: "Logo not found" });
      return;
    }
    const meta = readOrgLogoMeta(org.securityPolicyJson);
    if (!meta) {
      res.status(404).json({ error: "Logo not found" });
      return;
    }
    const diskPath = path.resolve(companyLogosDir, path.basename(meta.fileName));
    if (!diskPath.startsWith(companyLogosDir + path.sep)) {
      res.status(400).json({ error: "Invalid logo path" });
      return;
    }
    try {
      await fs.promises.access(diskPath, fs.constants.R_OK);
    } catch {
      res.status(404).json({ error: "Logo file not found" });
      return;
    }
    res.setHeader("Content-Type", meta.mimeType);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile(diskPath);
  } catch (err) {
    handleRouteError(res, err, "publicPortal/company-logo");
  }
});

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
    const page = Math.min(
      10000,
      Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1),
    );
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50),
    );
    const skip = (page - 1) * limit;

    const searchAndConditions = await buildJobSearchAndConditions(searchTerms);
    const where: Prisma.JobWhereInput = {
      status: JobStatus.ACTIVE,
      openings: { gt: 0 },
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

    res.status(200).json({
      jobs: jobs.map((j) => ({ ...j, organization: serializePublicOrg(j.organization) })),
      page,
      limit,
      total,
    });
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
        openings: { gt: 0 },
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

    res.status(200).json({
      job: { ...job, organization: serializePublicOrg(job.organization) },
      responseTimeBadge,
    });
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

    const fieldError = applicationFieldError(job.customFieldsJson, resolvedFormAnswers);
    if (fieldError) {
      res.status(400).json({ error: fieldError });
      return;
    }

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

    // Prevent unauthenticated guest submissions from hijacking or poisoning
    // an existing registered candidate's account.
    if (user) {
      const token = extractRequestToken(req);
      let isSameSignedInUser = false;
      if (token) {
        try {
          const decoded = verifyAuthToken(token);
          isSameSignedInUser =
            Boolean(decoded?.sub) &&
            decoded.sub === user.id &&
            typeof decoded.ver === "number" &&
            decoded.ver === user.tokenVersion &&
            !isTokenRevoked(decoded.jti) &&
            user.isActive;
        } catch {
          isSameSignedInUser = false;
        }
      }
      if (!isSameSignedInUser) {
        res.status(409).json({
          error:
            "An account already exists for this email. Please sign in to apply.",
        });
        return;
      }
    }

    const randomPasswordHash = !user
      ? await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10)
      : null;

    const phoneDigits = typeof phone === "string" ? phone.replace(/\D/g, "") : "";
    const last10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : "";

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

    const candidateForScoring = user?.candidateProfile ?? {
      phone: phone || "",
      city: city || "",
      skills: normalizedSkills,
    };

    const breakdown = scoreCandidateForJob(
      candidateForScoring as Parameters<typeof scoreCandidateForJob>[0],
      job,
      orgConfig,
      [],
      orgHistoryCount,
    );

    const discrepancies = detectFormCvDiscrepancies(
      resolvedFormAnswers,
      candidateForScoring as unknown as Record<string, unknown>,
    );

    const initialStage =
      breakdown.aiDecision === "AUTO_SHORTLIST" ||
      shouldAutoShortlist(breakdown.score, job.autoShortlistThreshold)
        ? "Shortlisted"
        : "Applied";

    const application = await prisma.$transaction(async (tx) => {
      const lockedJobs = await tx.$queryRaw<
        Array<{ id: string; status: string; openings: number; applicationDeadline: Date | null }>
      >`
        SELECT id, status, openings, "applicationDeadline"
        FROM "Job"
        WHERE id = ${job.id}
        FOR UPDATE
      `;
      const lockedJob = lockedJobs[0];
      if (!lockedJob || lockedJob.status !== JobStatus.ACTIVE) {
        throw Object.assign(
          new Error("Job not found or no longer accepting applications"),
          { statusCode: 404 },
        );
      }
      if (lockedJob.openings <= 0) {
        throw Object.assign(
          new Error("This job has no remaining openings"),
          { statusCode: 409 },
        );
      }
      if (
        lockedJob.applicationDeadline &&
        lockedJob.applicationDeadline.getTime() <= Date.now()
      ) {
        throw Object.assign(
          new Error("The application deadline for this job has passed"),
          { statusCode: 409 },
        );
      }

      if (last10) {
        const dupPhoneRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT a.id
          FROM "Application" a
          JOIN "CandidateProfile" cp ON cp.id = a."candidateId"
          WHERE a."jobId" = ${job.id}
            AND right(regexp_replace(COALESCE(cp.phone, ''), '\D', '', 'g'), 10) = ${last10}
          LIMIT 1
        `;
        if (dupPhoneRows.length > 0) {
          throw Object.assign(
            new Error("An application for this job already exists with the provided contact details"),
            { statusCode: 409 },
          );
        }
      }

      let candidateProfile = user?.candidateProfile ?? null;
      if (!user) {
        const createdUser = await tx.user.create({
          data: {
            email: normalizedEmail,
            passwordHash: randomPasswordHash!,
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
        user = createdUser;
        candidateProfile = createdUser.candidateProfile!;
      } else if (!candidateProfile) {
        candidateProfile = await tx.candidateProfile.create({
          data: {
            userId: user.id,
            phone: phone || "",
            city: city || "",
            skills: normalizedSkills,
          },
        });
        user.candidateProfile = candidateProfile;
      }

      const existingApplication = await tx.application.findUnique({
        where: {
          jobId_candidateId: {
            jobId: job.id,
            candidateId: candidateProfile.id,
          },
        },
        select: { id: true },
      });
      if (existingApplication) {
        throw Object.assign(
          new Error("An application for this job already exists with the provided contact details"),
          { statusCode: 409 },
        );
      }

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

      await tx.applicationStatusHistory.create({
        data: {
          applicationId: created.id,
          fromStage: null,
          toStage: initialStage,
          actorId: null,
          note: "Public portal application submitted",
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
        await tx.referral.updateMany({
          where: {
            id: matchedReferral.id,
            status: "SUBMITTED",
            applicationId: null,
          },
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
          openings: { gt: 0 },
          OR: [
            { applicationDeadline: null },
            { applicationDeadline: { gt: new Date() } },
          ],
        },
        select: { id: true },
      });
      if (!job) {
        res.status(404).json({ error: "Job not found or no longer accepting referrals" });
        return;
      }
    }

    const normalizedReferrerEmail = referrerEmail.toLowerCase();
    const normalizedCandidateEmail = candidateEmail.toLowerCase();
    if (normalizedReferrerEmail === normalizedCandidateEmail) {
      res.status(400).json({ error: "Self-referrals are not permitted" });
      return;
    }

    const referral = await prisma.$transaction(async (tx) => {
      const lockKey = `refer:${org.id}:${jobId ?? "general"}:${normalizedCandidateEmail}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const duplicateReferral = await tx.referral.findFirst({
        where: {
          organizationId: org.id,
          candidateEmail: { equals: normalizedCandidateEmail, mode: "insensitive" },
          ...(jobId ? { jobId } : { jobId: null }),
        },
        select: { id: true },
      });
      if (duplicateReferral) {
        throw Object.assign(
          new Error("This candidate has already been referred for this role"),
          { statusCode: 409 },
        );
      }

      const referralCode = await generateUniqueReferralCode();

      return tx.referral.create({
        data: {
          organizationId: org.id,
          jobId: jobId ?? null,
          referrerName,
          referrerEmail: normalizedReferrerEmail,
          candidateName,
          candidateEmail: normalizedCandidateEmail,
          candidatePhone: candidatePhone || null,
          referralCode,
          status: "SUBMITTED",
          notes: notes || null,
        },
      });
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
      securityPolicyJson: true,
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
      // Keyset-paginated fallback for orgs that have no explicit slug stored yet
      const slugify = (s: string) =>
        s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const PAGE_SIZE = 100;
      let cursorId: string | undefined;
      for (;;) {
        const candidates = await prisma.organization.findMany({
          where: { status: { in: PUBLIC_ORG_STATUSES }, slug: null },
          select: selectFields,
          orderBy: { id: "asc" },
          take: PAGE_SIZE,
          ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        });
        const match = candidates.find((o) => slugify(o.name) === rawSlug) ?? null;
        if (match) {
          org = match;
          break;
        }
        if (candidates.length < PAGE_SIZE) break;
        cursorId = candidates[candidates.length - 1].id;
      }
    }
    if (!org) {
      res.status(404).json({ error: "Career page not found" });
      return;
    }
    const jobs = await prisma.job.findMany({
      where: {
        organizationId: org.id,
        status: "ACTIVE",
        openings: { gt: 0 },
        OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: new Date() } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 200,
      select: {
        id: true,
        title: true,
        department: true,
        location: true,
        workMode: true,
        salaryDisplay: true,
        payPeriod: true,
        experience: true,
        skills: true,
        createdAt: true,
        openings: true,
      },
    });
    res.status(200).json({ organization: serializePublicOrg(org), jobs });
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
    const job = await prisma.job.findFirst({
      where: {
        id: jobId,
        status: JobStatus.ACTIVE,
        openings: { gt: 0 },
        organization: {
          status: { in: PUBLIC_ORG_STATUSES },
        },
        OR: [
          { applicationDeadline: null },
          { applicationDeadline: { gt: new Date() } },
        ],
      },
      select: { id: true, title: true, organizationId: true, organization: { select: { name: true } } },
    });
    if (!job) {
      res.status(404).json({ error: "Job not found or no longer public" });
      return;
    }
    let reporterId: string | null = null;
    const token = extractRequestToken(req);
    if (token) {
      try {
        const decoded = verifyAuthToken(token);
        if (decoded?.sub && !decoded.sub.startsWith("demo-") && !isTokenRevoked(decoded.jti)) {
          reporterId = decoded.sub;
        }
      } catch {
        reporterId = null;
      }
    }
    const createdReport = await prisma.$transaction(async (tx) => {
      const report = await tx.jobReport.create({
        data: {
          jobId: job.id,
          reporterId,
          reason: parsed.data.reason,
          details: parsed.data.details || "",
          status: "OPEN",
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: reporterId,
          organizationId: job.organizationId,
          action: "JOB_REPORTED",
          targetType: "Job",
          targetId: job.id,
          metadata: {
            reportId: report.id,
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
      return report;
    });
    void notifySuperAdmins({
      category: "TRUST_SAFETY",
      title: `Job reported: ${job.title}`,
      detail: `${job.organization.name} · Reason: ${parsed.data.reason.replace(/_/g, " ")}`,
      to: "/admin/audit",
    });
    res.status(201).json({
      ok: true,
      reportId: createdReport.id,
      message: "Thank you. Our trust & safety team has been notified.",
    });
  } catch (err) {
    handleRouteError(res, err, "publicPortal/report-job");
  }
});

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// GET /api/public/sitemap.xml — Dynamic XML sitemap for active public jobs
router.get("/sitemap.xml", async (_req: Request, res: Response) => {
  try {
    const rawOrigin = process.env.CLIENT_ORIGIN?.split(",")[0]?.trim() || "http://localhost:8443";
    const baseUrl = rawOrigin.replace(/\/+$/, "");

    const jobs = await prisma.job.findMany({
      where: {
        status: JobStatus.ACTIVE,
        openings: { gt: 0 },
        organization: {
          status: { in: PUBLIC_ORG_STATUSES },
        },
        OR: [
          { applicationDeadline: null },
          { applicationDeadline: { gt: new Date() } },
        ],
      },
      select: {
        id: true,
        updatedAt: true,
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 1000,
    });

    const staticPaths = ["/", "/jobs", "/status", "/refer"];
    const urls: string[] = staticPaths.map(
      (routePath) =>
        `  <url>\n    <loc>${escapeXml(`${baseUrl}${routePath}`)}</loc>\n  </url>`,
    );

    for (const job of jobs) {
      const loc = escapeXml(`${baseUrl}/jobs/${encodeURIComponent(job.id)}`);
      const lastmod = escapeXml(job.updatedAt.toISOString());
      urls.push(
        `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>`,
      );
    }

    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `${urls.join("\n")}\n` +
      `</urlset>`;

    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.status(200).send(xml);
  } catch (err) {
    handleRouteError(res, err, "publicPortal/sitemap");
  }
});

export default router;
