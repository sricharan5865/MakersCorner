import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { JobStatus, OrgStatus, Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../lib/prisma";
import { shouldAutoShortlist } from "../lib/matching";
import { handleRouteError } from "../lib/routeHelpers";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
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
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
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

    const where: Prisma.JobWhereInput = {
      status: JobStatus.ACTIVE,
      organization: {
        status: { in: PUBLIC_ORG_STATUSES },
      },
      ...(organizationId ? { organizationId } : {}),
      ...(department
        ? { department: { equals: department, mode: "insensitive" } }
        : {}),
      ...(workMode ? { workMode: { equals: workMode, mode: "insensitive" } } : {}),
      ...(location ? { location: { contains: location, mode: "insensitive" } } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { description: { contains: search, mode: "insensitive" } },
              { department: { contains: search, mode: "insensitive" } },
              { location: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [jobs, total] = await Promise.all([
      prisma.job.findMany({
        where,
        select: publicJobSelect,
        orderBy: { createdAt: "desc" },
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
      },
      select: publicJobSelect,
    });

    if (!job) {
      res.status(404).json({ error: "Job not found or no longer accepting applications" });
      return;
    }

    res.status(200).json({ job });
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
    } else {
      const existingProfile = user.candidateProfile;
      const mergedSkills = normalizeSkills([
        ...existingProfile.skills,
        ...normalizedSkills,
      ]);
      const needsUpdate =
        (phone && !existingProfile.phone) ||
        (city && !existingProfile.city) ||
        mergedSkills.length > existingProfile.skills.length;

      if (needsUpdate) {
        user.candidateProfile = await prisma.candidateProfile.update({
          where: { id: existingProfile.id },
          data: {
            phone: existingProfile.phone || phone || "",
            city: existingProfile.city || city || "",
            skills: mergedSkills,
          },
        });
      }
    }

    const candidateProfile = user.candidateProfile!;

    const existingApplication = await prisma.application.findUnique({
      where: {
        jobId_candidateId: {
          jobId: job.id,
          candidateId: candidateProfile.id,
        },
      },
      select: { id: true, trackingId: true },
    });

    if (existingApplication) {
      res.status(409).json({
        error: "You have already applied to this job",
        trackingId: existingApplication.trackingId,
      });
      return;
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
          formAnswersJson: resolvedFormAnswers as Prisma.InputJsonValue,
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
          data: { status: "APPLIED" },
        });
      }

      return created;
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

export default router;
