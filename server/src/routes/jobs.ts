import { statedPeriods, type PayPeriod } from "../lib/jobCompensation";
import { Router, type Request, type Response } from "express";
import { JobStatus, JobType, Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import {
  handleRouteError,
  resolveActorId,
  resolveOrganizationId,
} from "../lib/routeHelpers";
import {
  extractRequestToken,
  requireAuth,
  requireRole,
  verifyAuthToken,
  type AuthUserPayload,
} from "../middleware/auth";
import { callAIProvider, getEffectiveAISettings } from "../services/aiProvider";
import { embedText } from "../services/embeddingService";
import { extractChecklistFromJob } from "../services/intelligenceEngine";
import { analyzeJobDescription } from "../services/jdBiasCheck";
import { notifyMatchingJobAlerts } from "../services/jobAlerts";
import { buildJobSearchAndConditions, parseJobSearchTerms } from "../lib/jobSearch";
import { buildCsv } from "../lib/csv";

const router = Router();

const JOB_STATUS_MAP: Record<string, JobStatus> = {
  ACTIVE: JobStatus.ACTIVE,
  DRAFT: JobStatus.DRAFT,
  PAUSED: JobStatus.PAUSED,
  CLOSED: JobStatus.CLOSED,
};

const JOB_TYPE_MAP: Record<string, JobType> = {
  STANDARD: JobType.STANDARD,
  HOT: JobType.HOT,
  SMB: JobType.SMB,
  INTERNSHIP: JobType.INTERNSHIP,
};

const createJobSchema = z.object({
  // Trim before the length check: `"   "` used to satisfy min(1) and store a
  // blank title.
  title: z.string().trim().min(1, "Job title is required").max(200),
  department: z.string().max(120).optional(),
  location: z.string().max(160).optional(),
  workMode: z.string().max(80).optional(),
  salaryMin: z.number().int().nonnegative().optional(),
  salaryMax: z.number().int().nonnegative().optional(),
  salaryDisplay: z.string().max(120).optional(),
  payPeriod: z.enum(["annual", "monthly", "daily", "hourly"]).optional(),
  salary: z.string().max(120).optional(),
  experience: z.string().max(120).optional(),
  hiringManager: z.string().max(120).optional(),
  openings: z.number().int().positive().optional(),
  applicationDeadline: z.string().max(100).optional(),
  type: z.string().max(40).optional(),
  status: z.string().max(40).optional(),
  description: z.string().max(10000).optional(),
  skills: z.array(z.string().trim().max(200)).max(50).optional(),
  screeningQuestions: z.array(z.string().trim().max(200)).max(50).optional(),
  autoShortlistThreshold: z.number().int().min(0).max(100).optional(),
  organizationId: z.string().max(100).optional(),
  businessUnitId: z.string().max(120).nullable().optional(),
  qualityOverrideReason: z.string().trim().max(500).optional(),
});

function normalizeJobKeyPart(value?: string | null): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

async function findDuplicateOpenJobs(params: {
  organizationId: string;
  title: string;
  location?: string | null;
  department?: string | null;
  excludeJobId?: string;
}) {
  const normTitle = normalizeJobKeyPart(params.title);
  const normLocation = normalizeJobKeyPart(params.location);
  const normDepartment = normalizeJobKeyPart(params.department);
  if (!normTitle) return [];

  const candidates = await prisma.job.findMany({
    where: {
      organizationId: params.organizationId,
      status: { in: [JobStatus.ACTIVE, JobStatus.DRAFT, JobStatus.PAUSED] },
      ...(params.excludeJobId ? { id: { not: params.excludeJobId } } : {}),
    },
    select: {
      id: true,
      title: true,
      department: true,
      location: true,
      status: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 250,
  });

  return candidates.filter((job) => {
    return (
      normalizeJobKeyPart(job.title) === normTitle &&
      normalizeJobKeyPart(job.location) === normLocation &&
      normalizeJobKeyPart(job.department) === normDepartment
    );
  });
}

function validatePeriod(text: string, period: PayPeriod | null, min: number, max: number) {
  if (min > 2147483647 || max > 2147483647) return "Salary exceeds the supported range";
  if (statedPeriods(text).some((p) => p !== period)) return "Salary text and pay period must agree";
  if ((min || max || /\d/.test(text)) && !period) return "Choose a pay period for this salary";
  return null;
}

function parseSalaryRange(display?: string, period?: PayPeriod | null): { min: number; max: number } {
  if (!display) return { min: 0, max: 0 };

  const normalized = display
    .replace(/,/g, "")
    // Strip non-salary duration clauses like "3 yrs:", "2-5 years", "6 months"
    .replace(/\b\d+(?:\.\d+)?\s*(?:(?:-|–|to)\s*\d+(?:\.\d+)?)?\s*(?:yrs?|years?|months?|mo|days?|exp(?:erience)?)\b/gi, " ");
  // Do not interpret non-INR currencies (USD/EUR/GBP) as Indian Rupees / Lakhs.
  if (/[$€£]|\b(?:usd|eur|gbp)\b/i.test(normalized)) return { min: 0, max: 0 };
  const matches = Array.from(
    normalized.matchAll(/(\d+(?:\.\d+)?)\s*(Cr|crore|LPA|L|lac|lakh|k|K)?/gi),
  ).filter((m) => Number.isFinite(Number.parseFloat(m[1])));
  if (matches.length === 0) return { min: 0, max: 0 };

  // A suffix anywhere in the string applies to the whole range, so "15-20k"
  // is ₹15,000–₹20,000 and "1.2-1.8 Cr" is ₹1.2Cr–₹1.8Cr (#30).
  const hasCrore = matches.some((m) => /^cr/i.test(m[2] || ""));
  const hasLakh = matches.some((m) => /^l/i.test(m[2] || ""));
  const hasThousand = matches.some((m) => /^k/i.test(m[2] || ""));

  const toRupees = (raw: string, unit: string | undefined): number => {
    const n = Number.parseFloat(raw);
    if (!Number.isFinite(n)) return 0;
    const normalizedUnit = (unit || "").toLowerCase();
    if (normalizedUnit.startsWith("cr")) return Math.round(n * 10000000);
    if (normalizedUnit.startsWith("l")) return Math.round(n * 100000);
    if (normalizedUnit === "k") return Math.round(n * 1000);
    if (hasCrore) return Math.round(n * 10000000);
    if (hasLakh) return Math.round(n * 100000);
    if (hasThousand) return Math.round(n * 1000);
    // Bare small numbers are conventionally lakhs in Indian job posts.
    return period === "annual" && n < 200 ? Math.round(n * 100000) : Math.round(n);
  };

  const nums = matches
    .map((m) => toRupees(m[1], m[2] || undefined))
    .filter((n) => n > 0);
  if (nums.length === 0) return { min: 0, max: 0 };
  if (nums.length === 1) return { min: nums[0], max: nums[0] };
  return { min: Math.min(nums[0], nums[1]), max: Math.max(nums[0], nums[1]) };
}

// Explicit lifecycle: every transition is intentional, including reopening a
// closed requisition instead of leaving it permanently stuck (#32).
const JOB_STATUS_TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  [JobStatus.DRAFT]: [JobStatus.ACTIVE, JobStatus.PAUSED, JobStatus.CLOSED],
  [JobStatus.ACTIVE]: [JobStatus.PAUSED, JobStatus.CLOSED],
  [JobStatus.PAUSED]: [JobStatus.ACTIVE, JobStatus.CLOSED],
  [JobStatus.CLOSED]: [JobStatus.DRAFT, JobStatus.ACTIVE],
};

function canTransitionJob(from: JobStatus, to: JobStatus): boolean {
  if (from === to) return true;
  return (JOB_STATUS_TRANSITIONS[from] ?? []).includes(to);
}

class JobStatusConflictError extends Error {
  constructor() {
    super("Job status changed concurrently");
    this.name = "JobStatusConflictError";
  }
}

const updateStatusSchema = z.object({
  status: z.string().min(1, "Status is required").max(40),
  // Optional optimistic-concurrency guard (#33).
  expectedStatus: z.string().max(40).optional(),
});

async function parseOptionalUser(req: Request): Promise<AuthUserPayload | null> {
  const token = extractRequestToken(req);
  if (!token) {
    return null;
  }

  try {
    const decoded = verifyAuthToken(token);
    const userId = decoded?.sub;
    if (!userId || !decoded?.role || userId.startsWith("demo-")) {
      return null;
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        tokenVersion: true,
        organizationId: true,
        organization: { select: { name: true, status: true } },
      },
    });

    if (!dbUser || !dbUser.isActive || decoded.ver !== dbUser.tokenVersion) {
      return null;
    }

    // Mirror requireAuth's organization-status gate; otherwise a recruiter in a
    // suspended org could still browse and act on jobs (#29).
    if (dbUser.role !== "CANDIDATE" && dbUser.role !== "SUPER_ADMIN") {
      if (!dbUser.organizationId || !dbUser.organization) return null;
      if (
        dbUser.organization.status !== "ACTIVE" &&
        dbUser.organization.status !== "TRIAL"
      ) {
        return null;
      }
    }

    return {
      id: dbUser.id,
      email: dbUser.email,
      fullName: dbUser.fullName,
      role: dbUser.role,
      organizationId: dbUser.organizationId ?? null,
      organizationName: dbUser.organization?.name ?? null,
    };
  } catch {
    return null;
  }
}

router.get(
  "/duplicates",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const user = req.user!;
    const isSuperAdmin = user.role === "SUPER_ADMIN";
    const requestedOrgId =
      typeof req.query.organizationId === "string" && req.query.organizationId.trim()
        ? req.query.organizationId.trim()
        : undefined;
    if (!isSuperAdmin && !user.organizationId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    try {
      const organizationId = isSuperAdmin
        ? requestedOrgId
          ? requestedOrgId
          : user.organizationId ?? undefined
        : user.organizationId!;

      const title = typeof req.query.title === "string" ? req.query.title.trim() : "";
      const location = typeof req.query.location === "string" ? req.query.location.trim() : "";
      const department = typeof req.query.department === "string" ? req.query.department.trim() : "";

      if (title) {
        if (!organizationId) {
          res.status(400).json({ error: "organizationId is required when checking duplicates by title as SUPER_ADMIN" });
          return;
        }
        const matches = await findDuplicateOpenJobs({
          organizationId,
          title,
          location,
          department,
        });
        res.status(200).json({ duplicates: matches, count: matches.length });
        return;
      }

      const openJobs = await prisma.job.findMany({
        where: {
          status: { in: [JobStatus.ACTIVE, JobStatus.DRAFT, JobStatus.PAUSED] },
          ...(organizationId ? { organizationId } : {}),
        },
        select: {
          id: true,
          organizationId: true,
          title: true,
          department: true,
          location: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      });

      const groups = new Map<string, typeof openJobs>();
      for (const job of openJobs) {
        const key = [
          job.organizationId,
          normalizeJobKeyPart(job.title),
          normalizeJobKeyPart(job.location),
          normalizeJobKeyPart(job.department),
        ].join("::");
        const list = groups.get(key) ?? [];
        list.push(job);
        groups.set(key, list);
      }

      const duplicateGroups = Array.from(groups.values())
        .filter((list) => list.length > 1)
        .map((list) => ({
          organizationId: list[0].organizationId,
          title: list[0].title,
          location: list[0].location,
          department: list[0].department,
          count: list.length,
          jobs: list,
        }));

      res.status(200).json({
        duplicates: duplicateGroups,
        count: duplicateGroups.length,
      });
    } catch (err) {
      handleRouteError(res, err, "jobs/duplicates");
    }
  },
);

router.get("/options", requireAuth, requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"), async (req, res) => {
  const user = req.user!;
  if (user.role !== "SUPER_ADMIN" && !user.organizationId) {
    res.status(403).json({ error: "Organization membership is required" });
    return;
  }
  try {
    const jobs = await prisma.job.findMany({
      where: user.role === "SUPER_ADMIN" ? {} : { organizationId: user.organizationId! },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, title: true },
      take: 500,
    });
    res.json({ jobs });
  } catch (error) {
    handleRouteError(res, error, "jobs/options");
  }
});

router.get(
  "/export.csv",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const user = req.user!;
    if (user.role !== "SUPER_ADMIN" && !user.organizationId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }
    try {
      const jobs = await prisma.job.findMany({
        where: user.role === "SUPER_ADMIN" ? {} : { organizationId: user.organizationId! },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1000,
        include: {
          organization: { select: { name: true } },
          _count: { select: { applications: true } },
        },
      });

      const headers = [
        "ID",
        "Title",
        "Organization",
        "Department",
        "Location",
        "Work Mode",
        "Type",
        "Status",
        "Experience",
        "Salary",
        "Openings",
        "Applications",
        "Deadline",
        "Created At",
      ];

      const rows = jobs.map((job) => [
        job.id,
        job.title,
        job.organization?.name ?? "",
        job.department,
        job.location,
        job.workMode,
        job.type,
        job.status,
        job.experience,
        job.salaryDisplay,
        job.openings,
        job._count.applications,
        job.applicationDeadline ? job.applicationDeadline.toISOString() : "",
        job.createdAt.toISOString(),
      ]);

      const csv = buildCsv(headers, rows);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="jobs-export.csv"');
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.status(200).send(csv);
    } catch (error) {
      handleRouteError(res, error, "jobs/export.csv");
    }
  },
);

router.get("/", async (req: Request, res: Response) => {
  try {
    // `scope=public` forces the anonymous view, so public pages never inherit
    // an employer's org-scoped listing just because a session cookie exists.
    const publicScope = req.query.scope === "public";
    const caller = publicScope ? null : await parseOptionalUser(req);
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50));
    const skip = (page - 1) * limit;

    let whereClause: Record<string, unknown> = {
      status: JobStatus.ACTIVE,
      openings: { gt: 0 },
      organization: { status: { in: ["ACTIVE", "TRIAL"] } },
      // A job whose deadline has passed is no longer open, even if nobody
      // flipped its status.
      OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: new Date() } }],
    };
    if (caller?.role === "SUPER_ADMIN") {
      whereClause = {};
    } else if (
      caller &&
      caller.role !== "CANDIDATE" &&
      caller.organizationId
    ) {
      // Scope employer job listing to their own organization's jobs.
      whereClause = { organizationId: caller.organizationId };
    }

    const businessUnitIdFilter =
      typeof req.query.businessUnitId === "string" && req.query.businessUnitId.trim()
        ? req.query.businessUnitId.trim()
        : "";
    if (businessUnitIdFilter) {
      whereClause = { ...whereClause, businessUnitId: businessUnitIdFilter };
    }

    const rawQ =
      typeof req.query.q === "string" && req.query.q.trim()
        ? req.query.q.trim()
        : typeof req.query.search === "string"
          ? req.query.search.trim()
          : "";
    const searchTerms = parseJobSearchTerms(rawQ);
    if (searchTerms.length > 0) {
      const searchAnd = await buildJobSearchAndConditions(searchTerms);
      whereClause = {
        AND: [whereClause, ...searchAnd],
      };
    }

    const [jobs, total] = await Promise.all([
      prisma.job.findMany({
        where: whereClause,
        include: {
          organization: { select: { id: true, name: true } },
          _count: { select: { applications: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip,
        take: limit,
      }),
      prisma.job.count({ where: whereClause }),
    ]);
    // Real shortlist counts for the employer dashboard (#71).
    const jobIds = jobs.map((job) => job.id);
    const shortlistCounts =
      jobIds.length === 0
        ? []
        : await prisma.application.groupBy({
            by: ["jobId"],
            where: { jobId: { in: jobIds }, stage: "Shortlisted" },
            _count: { _all: true },
          });
    const shortlistMap = new Map(
      shortlistCounts.map((row) => [row.jobId, row._count._all]),
    );

    res.status(200).json({
      jobs: jobs.map(({ jobEmbedding: _embedding, ...job }) => ({
        ...job,
        shortlistedCount: shortlistMap.get(job.id) ?? 0,
      })),
      page,
      limit,
      total,
    });
  } catch (err) {
    handleRouteError(res, err, "jobs/list");
  }
});

const generateJobSchema = z.object({
  title: z.string().trim().min(1, "Job title or prompt is required").max(200),
  department: z.string().max(120).optional(),
  experience: z.string().max(120).optional(),
  location: z.string().max(160).optional(),
  workMode: z.string().max(80).optional(),
  skills: z.array(z.string().trim().max(200)).max(50).optional(),
  notes: z.string().max(2000).optional(),
});

function extractJsonObjectFromText(raw: string): Record<string, unknown> | null {
  const text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

router.post(
  "/generate",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = generateJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid job generation payload",
      });
      return;
    }

    const { title, department, experience, location, workMode, skills, notes } =
      parsed.data;

    try {
      const settings = await getEffectiveAISettings(req.user!.organizationId);
      const prompt = [
        `Generate a structured, production-ready Job Description for the role "${title}".`,
        department ? `Department: ${department}` : "",
        experience ? `Experience: ${experience}` : "",
        location ? `Location: ${location}` : "",
        workMode ? `Work Mode: ${workMode}` : "",
        skills?.length ? `Key Skills: ${skills.join(", ")}` : "",
        notes ? `Additional Context: ${notes}` : "",
        `Return strict JSON only: {"title":string,"department":string,"experience":string,"location":string,"workMode":string,"description":string,"skills":string[],"checklist":[{"label":string,"category":"must_have"|"nice_to_have","weight":number}],"screeningQuestions":string[]}`,
      ]
        .filter(Boolean)
        .join("\n");

      const aiRes = await callAIProvider(
        prompt,
        "You are an expert technical recruiter and HRBP. Return valid JSON only with a clear, compelling job description, 6-12 concrete skills, and 4-8 structured evaluation checklist items.",
        settings,
      );

      const json = aiRes.text ? extractJsonObjectFromText(aiRes.text) : null;
      if (!json || typeof json.description !== "string" || !json.description.trim()) {
        // Upstream error bodies can include account details; log them and
        // return a stable message.
        if (aiRes.error) {
          console.error("[jobs/generate] Provider failure:", aiRes.error);
        }
        res.status(503).json({
          error:
            "No AI provider is configured or able to generate a job description. Connect a provider in Settings -> AI Provider.",
          attempted: aiRes.attempted ?? [],
        });
        return;
      }

      const outSkills = Array.isArray(json.skills)
        ? json.skills.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 15)
        : skills ?? [];
      const outChecklist = Array.isArray(json.checklist)
        ? json.checklist
            .filter((item) => item && typeof item === "object")
            .map((item) => {
              const rec = item as Record<string, unknown>;
              return {
                label: String(rec.label || "").trim(),
                category:
                  rec.category === "nice_to_have" ? "nice_to_have" : "must_have",
                weight: Number(rec.weight) || 1,
              };
            })
            .filter((item) => item.label)
            .slice(0, 10)
        : [];
      const outScreening = Array.isArray(json.screeningQuestions)
        ? json.screeningQuestions.map(String).map((q) => q.trim()).filter(Boolean).slice(0, 6)
        : [];

      res.status(200).json({
        title: String(json.title || title).trim(),
        department: String(json.department || department || "").trim(),
        experience: String(json.experience || experience || "").trim(),
        location: String(json.location || location || "").trim(),
        workMode: String(json.workMode || workMode || "").trim(),
        description: json.description.trim(),
        skills: outSkills,
        checklist: outChecklist,
        screeningQuestions: outScreening,
        provider: aiRes.provider,
      });
    } catch (err) {
      handleRouteError(res, err, "jobs/generate");
    }
  },
);

router.post(
  "/",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = createJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid job payload",
      });
      return;
    }

    const data = parsed.data;
    const mappedType = data.type
      ? JOB_TYPE_MAP[data.type.toUpperCase()]
      : JobType.STANDARD;
    if (!mappedType) {
      res.status(400).json({
        error: "Job type must be one of Standard, Hot, SMB, or Internship",
      });
      return;
    }

    const mappedStatus = data.status
      ? JOB_STATUS_MAP[data.status.toUpperCase()]
      : JobStatus.ACTIVE;
    if (!mappedStatus) {
      res.status(400).json({
        error: "Status must be one of Active, Draft, Paused, or Closed",
      });
      return;
    }

    const salaryText = data.salaryDisplay?.trim() || data.salary?.trim() || "";
    const payPeriod = data.payPeriod ?? statedPeriods(salaryText)[0] ?? null;
    const parsedRange = parseSalaryRange(salaryText, payPeriod);
    const salaryMin = data.salaryMin ?? parsedRange.min;
    const salaryMax = data.salaryMax ?? parsedRange.max;
    const issue = validatePeriod(salaryText, payPeriod, salaryMin, salaryMax);
    if (issue) {
      res.status(400).json({ error: issue });
      return;
    }
    if ((salaryMin > 0 || salaryMax > 0) && salaryMax < salaryMin) {
      res.status(400).json({
        error: "salaryMax must be greater than or equal to salaryMin",
      });
      return;
    }

    let deadlineDate: Date | null = null;
    if (data.applicationDeadline) {
      const d = new Date(data.applicationDeadline);
      if (Number.isNaN(d.getTime())) {
        res.status(400).json({ error: "Invalid applicationDeadline date" });
        return;
      }
      // A job used to be creatable with a deadline that had already passed (#27).
      if (d.getTime() <= Date.now()) {
        res.status(400).json({
          error: "applicationDeadline must be a future date",
        });
        return;
      }
      deadlineDate = d;
    }

    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    if (!isSuperAdmin && !req.user!.organizationId) {
      res.status(403).json({
        error: "Organization membership is required to create a job",
      });
      return;
    }

    try {
      const organizationId = isSuperAdmin
        ? await resolveOrganizationId(
            data.organizationId || req.user?.organizationId,
          )
        : req.user!.organizationId!;

      let resolvedBusinessUnitId: string | null = null;
      if (data.businessUnitId) {
        const bu = await prisma.businessUnit.findFirst({
          where: { id: data.businessUnitId, organizationId },
          select: { id: true },
        });
        if (!bu) {
          res.status(404).json({ error: "Business unit not found in this organization" });
          return;
        }
        resolvedBusinessUnitId = bu.id;
      }

      const actorId = await resolveActorId(req.user);

      // R11: Detect duplicate open postings in the same organization.
      const duplicateMatches = await findDuplicateOpenJobs({
        organizationId,
        title: data.title,
        location: data.location,
        department: data.department,
      });

      // R10: Automated job quality & inclusive-language verification before publishing.
      const qualityText = [
        data.title.trim(),
        data.description?.trim(),
        (data.skills ?? []).join(", "),
      ]
        .filter(Boolean)
        .join("\n");
      const qualityReport = analyzeJobDescription(qualityText);
      const hasCriticalQualityIssues =
        mappedStatus === JobStatus.ACTIVE && qualityReport.hints.length > 0;
      const overrideReason = data.qualityOverrideReason?.trim() || "";

      if (hasCriticalQualityIssues && !overrideReason) {
        res.status(422).json({
          error:
            "Job quality verification flagged inclusive-language or bias issues. Fix the flagged terms or provide qualityOverrideReason to publish.",
          code: "JOB_QUALITY_CHECK_FAILED",
          qualityReport,
          duplicateMatches,
        });
        return;
      }

      const settings = await getEffectiveAISettings(organizationId);
      const jobText = [
        data.title.trim(),
        data.department?.trim(),
        data.experience?.trim(),
        (data.skills ?? []).join(", "),
        data.description?.trim(),
      ]
        .filter(Boolean)
        .join("\n");
      const [jobEmbedding, checklist] = await Promise.all([
        embedText(jobText, settings),
        extractChecklistFromJob(jobText, settings),
      ]);

      const job = await prisma.$transaction(async (tx) => {
        const created = await tx.job.create({
          data: {
            organizationId,
            businessUnitId: resolvedBusinessUnitId,
            createdById: req.user!.id,
            title: data.title.trim(),
            // Untouched fields stay empty rather than inventing Engineering /
            // Bengaluru / Hybrid / Competitive data (#31).
            department: data.department?.trim() || "",
            location: data.location?.trim() || "",
            workMode: data.workMode?.trim() || "",
            salaryMin,
            salaryMax,
            salaryDisplay: salaryText || "",
            payPeriod,
            experience: data.experience?.trim() || "",
            hiringManager: data.hiringManager?.trim() || "",
            openings: data.openings ?? 1,
            applicationDeadline: deadlineDate,
            type: mappedType,
            status: mappedStatus,
            description: data.description?.trim() || "",
            skills: data.skills ?? [],
            screeningQuestions: data.screeningQuestions ?? [],
            autoShortlistThreshold: data.autoShortlistThreshold ?? 80,
            jobEmbedding: jobEmbedding as unknown as Prisma.InputJsonValue,
            checklistJson: checklist as unknown as Prisma.InputJsonValue,
          },
          include: {
            organization: { select: { id: true, name: true } },
            _count: { select: { applications: true } },
          },
        });

        await tx.auditLog.create({
          data: {
            actorId,
            action: "JOB_CREATED",
            targetType: "Job",
            targetId: created.id,
            metadata: {
              title: created.title,
              status: created.status,
              actorEmail: req.user?.email ?? null,
              qualityScore: qualityReport.score,
              duplicateMatchCount: duplicateMatches.length,
            },
          },
        });

        if (hasCriticalQualityIssues && overrideReason) {
          await tx.auditLog.create({
            data: {
              actorId,
              organizationId,
              action: "JOB_QUALITY_OVERRIDE",
              targetType: "Job",
              targetId: created.id,
              metadata: {
                reason: overrideReason,
                score: qualityReport.score,
                hints: qualityReport.hints.map((h) => ({
                  term: h.term,
                  category: h.category,
                  suggestion: h.suggestion,
                })),
                actorEmail: req.user?.email ?? null,
              },
            },
          });
        }

        return created;
      });

      if (job.status === JobStatus.ACTIVE) void notifyMatchingJobAlerts(job.id);
      const { jobEmbedding: _emb, ...publicJob } = job;
      const warnings: string[] = [];
      if (duplicateMatches.length > 0) {
        warnings.push(
          `Found ${duplicateMatches.length} potential duplicate open job posting(s) with matching title, location, and department.`,
        );
      }
      if (qualityReport.hints.length > 0) {
        warnings.push(
          `Job quality check flagged ${qualityReport.hints.length} inclusive-language hint(s)${overrideReason ? " (override recorded)" : ""}.`,
        );
      }
      res.status(201).json({
        job: publicJob,
        qualityReport,
        duplicateMatches,
        warnings,
      });
    } catch (err) {
      handleRouteError(res, err, "jobs/create");
    }
  },
);

const updateJobSchema = createJobSchema.partial();

router.patch(
  "/:id",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = updateJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid job update payload",
      });
      return;
    }

    const jobId = String(req.params.id);
    const data = parsed.data;

    try {
      const existing = await prisma.job.findUnique({
        where: { id: jobId },
      });
      if (!existing) {
        res.status(404).json({ error: "Job not found" });
        return;
      }

      if (
        req.user!.role !== "SUPER_ADMIN" &&
        existing.organizationId !== req.user!.organizationId
      ) {
        res.status(403).json({
          error: "You do not have permission to update this job",
        });
        return;
      }

      let mappedType = existing.type;
      if (data.type !== undefined) {
        const candidateType = JOB_TYPE_MAP[data.type.toUpperCase()];
        if (!candidateType) {
          res.status(400).json({
            error: "Job type must be one of Standard, Hot, SMB, or Internship",
          });
          return;
        }
        mappedType = candidateType;
      }

      let mappedStatus = existing.status;
      if (data.status !== undefined) {
        const candidateStatus = JOB_STATUS_MAP[data.status.toUpperCase()];
        if (!candidateStatus) {
          res.status(400).json({
            error: "Status must be one of Active, Draft, Paused, or Closed",
          });
          return;
        }
        // PATCH used to bypass the lifecycle guard that /status enforces.
        if (!canTransitionJob(existing.status, candidateStatus)) {
          res.status(400).json({
            error: `A job in ${existing.status} cannot move to ${candidateStatus}.`,
          });
          return;
        }
        mappedStatus = candidateStatus;
      }

      // Guard any non-ACTIVE -> ACTIVE transition against 0 remaining openings or expired deadline.
      const nextOpenings = data.openings ?? existing.openings;
      if (existing.status !== JobStatus.ACTIVE && mappedStatus === JobStatus.ACTIVE) {
        if (nextOpenings <= 0) {
          res.status(400).json({
            error: "Cannot activate a job with 0 remaining openings. Increase openings first.",
          });
          return;
        }
        const checkDeadline =
          data.applicationDeadline !== undefined
            ? (data.applicationDeadline ? new Date(data.applicationDeadline) : null)
            : existing.applicationDeadline;
        if (checkDeadline && checkDeadline.getTime() < Date.now()) {
          res.status(400).json({
            error: "Cannot activate a job whose application deadline has passed.",
          });
          return;
        }
      }

      const salaryText =
        data.salaryDisplay !== undefined || data.salary !== undefined
          ? data.salaryDisplay?.trim() || data.salary?.trim() || ""
          : existing.salaryDisplay;
      const changesSalary = [data.salaryDisplay, data.salary, data.salaryMin, data.salaryMax, data.payPeriod].some(v => v !== undefined);
      const payPeriod = data.payPeriod ?? statedPeriods(salaryText)[0] ?? existing.payPeriod;
      const parsedRange = parseSalaryRange(salaryText, payPeriod);
      const salaryMin =
        data.salaryMin ??
        (data.salaryDisplay !== undefined || data.salary !== undefined
          ? parsedRange.min
          : existing.salaryMin);
      const salaryMax =
        data.salaryMax ??
        (data.salaryDisplay !== undefined || data.salary !== undefined
          ? parsedRange.max
          : existing.salaryMax);
      if (changesSalary) {
        const issue = validatePeriod(salaryText, payPeriod, salaryMin, salaryMax);
        if (issue) {
          res.status(400).json({ error: issue });
          return;
        }
      }
      if ((salaryMin > 0 || salaryMax > 0) && salaryMax < salaryMin) {
        res.status(400).json({
          error: "salaryMax must be greater than or equal to salaryMin",
        });
        return;
      }

      let deadlineDate = existing.applicationDeadline;
      if (data.applicationDeadline !== undefined) {
        if (!data.applicationDeadline) {
          deadlineDate = null;
        } else {
          const d = new Date(data.applicationDeadline);
          if (Number.isNaN(d.getTime())) {
            res.status(400).json({ error: "Invalid applicationDeadline date" });
            return;
          }
          // Creating a job required a future deadline; updating it did not.
          if (d.getTime() <= Date.now()) {
            res.status(400).json({ error: "applicationDeadline must be a future date" });
            return;
          }
          deadlineDate = d;
        }
      }

      const nextTitle = data.title?.trim() ?? existing.title;
      const nextDepartment = data.department?.trim() ?? existing.department;
      const nextExperience = data.experience?.trim() ?? existing.experience;
      const nextDescription = data.description?.trim() ?? existing.description;
      const nextSkills = data.skills ?? existing.skills;

      const skillsChanged =
        data.skills !== undefined &&
        (nextSkills.length !== existing.skills.length ||
          nextSkills.some((skill, idx) => skill !== existing.skills[idx]));
      const semanticFieldsChanged =
        nextTitle !== existing.title ||
        nextDepartment !== existing.department ||
        nextExperience !== existing.experience ||
        nextDescription !== existing.description ||
        skillsChanged;

      let nextJobEmbedding: unknown = existing.jobEmbedding;
      let nextChecklist: unknown = existing.checklistJson;
      if (semanticFieldsChanged) {
        const settings = await getEffectiveAISettings(existing.organizationId);
        const jobText = [
          nextTitle,
          nextDepartment,
          nextExperience,
          nextSkills.join(", "),
          nextDescription,
        ]
          .filter(Boolean)
          .join("\n");
        const [jobEmbedding, checklist] = await Promise.all([
          embedText(jobText, settings),
          extractChecklistFromJob(jobText, settings),
        ]);
        nextJobEmbedding = jobEmbedding;
        nextChecklist = checklist;
      }

      let nextBusinessUnitId = existing.businessUnitId;
      if (data.businessUnitId !== undefined) {
        if (data.businessUnitId === null || data.businessUnitId === "") {
          nextBusinessUnitId = null;
        } else {
          const bu = await prisma.businessUnit.findFirst({
            where: { id: data.businessUnitId, organizationId: existing.organizationId },
            select: { id: true },
          });
          if (!bu) {
            res.status(404).json({ error: "Business unit not found in this organization" });
            return;
          }
          nextBusinessUnitId = bu.id;
        }
      }

      const actorId = await resolveActorId(req.user);
      const job = await prisma.$transaction(async (tx) => {
        const updated = await tx.job.update({
          where: { id: jobId },
          data: {
            title: nextTitle,
            businessUnitId: nextBusinessUnitId,
            department: nextDepartment,
            location: data.location?.trim() ?? existing.location,
            workMode: data.workMode?.trim() ?? existing.workMode,
            salaryMin,
            salaryMax,
            salaryDisplay: salaryText,
            payPeriod: changesSalary ? payPeriod : existing.payPeriod,
            experience: nextExperience,
            hiringManager: data.hiringManager?.trim() ?? existing.hiringManager,
            openings: data.openings ?? existing.openings,
            applicationDeadline: deadlineDate,
            type: mappedType,
            status: mappedStatus,
            ...(mappedStatus !== existing.status ? { autoClosed: false } : {}),
            description: nextDescription,
            skills: nextSkills,
            screeningQuestions:
              data.screeningQuestions ?? existing.screeningQuestions,
            autoShortlistThreshold:
              data.autoShortlistThreshold ?? existing.autoShortlistThreshold,
            ...(semanticFieldsChanged
              ? {
                  jobEmbedding: nextJobEmbedding as Prisma.InputJsonValue,
                  checklistJson: nextChecklist as Prisma.InputJsonValue,
                }
              : {}),
          },
          include: {
            organization: { select: { id: true, name: true } },
            _count: { select: { applications: true } },
          },
        });

        await tx.auditLog.create({
          data: {
            actorId,
            action: "JOB_UPDATED",
            targetType: "Job",
            targetId: updated.id,
            metadata: {
              title: updated.title,
              status: updated.status,
              actorEmail: req.user?.email ?? null,
            },
          },
        });

        return updated;
      });

      if (existing.status !== JobStatus.ACTIVE && job.status === JobStatus.ACTIVE) void notifyMatchingJobAlerts(job.id);
      const { jobEmbedding: _emb, ...publicJob } = job;
      res.status(200).json({ job: publicJob });
    } catch (err) {
      handleRouteError(res, err, "jobs/update");
    }
  },
);

router.patch(
  "/:id/status",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid status payload",
      });
      return;
    }

    const mappedStatus = JOB_STATUS_MAP[parsed.data.status.toUpperCase()];
    if (!mappedStatus) {
      res.status(400).json({
        error: "Status must be one of Active, Draft, Paused, or Closed",
      });
      return;
    }

    const jobId = String(req.params.id);

    try {
      const existing = await prisma.job.findUnique({
        where: { id: jobId },
        select: {
          id: true,
          organizationId: true,
          status: true,
          openings: true,
          applicationDeadline: true,
        },
      });

      if (!existing) {
        res.status(404).json({ error: "Job not found" });
        return;
      }

      if (
        req.user!.role !== "SUPER_ADMIN" &&
        existing.organizationId !== req.user!.organizationId
      ) {
        res.status(403).json({
          error: "You do not have permission to update this job",
        });
        return;
      }

      const expectedStatus = parsed.data.expectedStatus
        ? JOB_STATUS_MAP[parsed.data.expectedStatus.toUpperCase()]
        : undefined;
      if (parsed.data.expectedStatus && !expectedStatus) {
        res.status(400).json({ error: "Invalid expectedStatus value" });
        return;
      }

      if (expectedStatus && existing.status !== expectedStatus) {
        res.status(409).json({
          error: "This job's status changed since you loaded it. Refresh and try again.",
        });
        return;
      }

      const currentStatus = existing.status;
      if (!canTransitionJob(currentStatus, mappedStatus)) {
        res.status(400).json({
          error: `A job in ${currentStatus} cannot move to ${mappedStatus}.`,
        });
        return;
      }

      if (currentStatus !== JobStatus.ACTIVE && mappedStatus === JobStatus.ACTIVE) {
        if (existing.openings <= 0) {
          res.status(400).json({ error: "Cannot activate a job with 0 remaining openings." });
          return;
        }
        if (existing.applicationDeadline && existing.applicationDeadline.getTime() <= Date.now()) {
          res.status(400).json({ error: "Cannot activate a job whose application deadline has passed." });
          return;
        }
      }

      const actorId = await resolveActorId(req.user);

      const job = await prisma.$transaction(async (tx) => {
        // Compare-and-set: last write used to win with no concurrency check (#33).
        const guard = await tx.job.updateMany({
          where: { id: jobId, status: currentStatus },
          data: { status: mappedStatus, autoClosed: false },
        });
        if (guard.count === 0) {
          throw new JobStatusConflictError();
        }

        const updated = await tx.job.findUniqueOrThrow({
          where: { id: jobId },
          include: {
            organization: { select: { id: true, name: true } },
            _count: { select: { applications: true } },
          },
        });

        await tx.auditLog.create({
          data: {
            actorId,
            action: "JOB_STATUS_UPDATED",
            targetType: "Job",
            targetId: updated.id,
            metadata: {
              status: updated.status,
              actorEmail: req.user?.email ?? null,
            },
          },
        });

        return updated;
      });

      if (currentStatus !== JobStatus.ACTIVE && job.status === JobStatus.ACTIVE) void notifyMatchingJobAlerts(job.id);
      const { jobEmbedding: _emb, ...publicJob } = job;
      res.status(200).json({ job: publicJob });
    } catch (err) {
      if (err instanceof JobStatusConflictError) {
        res.status(409).json({
          error: "This job's status changed since you loaded it. Refresh and try again.",
        });
        return;
      }
      handleRouteError(res, err, "jobs/update-status");
    }
  },
);

router.get("/:id", async (req: Request, res: Response) => {
  try {
    const caller = await parseOptionalUser(req);
    const job = await prisma.job.findFirst({
      where: { id: String(req.params.id) },
      include: {
        organization: { select: { id: true, name: true, industry: true, status: true } },
        _count: { select: { applications: true } },
      },
    });

    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    // Employers can preview their own drafts/paused roles; the public only sees
    // live jobs from live organizations (#28).
    const isOwnerPreview =
      caller?.role === "SUPER_ADMIN" ||
      (caller != null &&
        caller.organizationId != null &&
        caller.organizationId === job.organizationId);

    const orgIsLive =
      job.organization.status === "ACTIVE" || job.organization.status === "TRIAL";

    const isExpired =
      Boolean(job.applicationDeadline) &&
      new Date(job.applicationDeadline!).getTime() < Date.now();
    if (!isOwnerPreview && (job.status !== JobStatus.ACTIVE || !orgIsLive || isExpired)) {
      res.status(404).json({
        error: "Job not found or no longer accepting applications",
      });
      return;
    }

    const organization = {
      id: job.organization.id,
      name: job.organization.name,
      industry: job.organization.industry,
    };
    // Embeddings are internal ranking data and must not be shipped to clients.
    const { jobEmbedding: _embedding, ...publicJob } = job;
    res.status(200).json({ job: { ...publicJob, organization } });
  } catch (err) {
    handleRouteError(res, err, "jobs/detail");
  }
});

export default router;
