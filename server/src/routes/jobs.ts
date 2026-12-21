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
import { notifyMatchingJobAlerts } from "../services/jobAlerts";
import { buildJobSearchAndConditions, parseJobSearchTerms } from "../lib/jobSearch";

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
  salary: z.string().max(120).optional(),
  experience: z.string().max(120).optional(),
  hiringManager: z.string().max(120).optional(),
  openings: z.number().int().positive().optional(),
  applicationDeadline: z.string().optional(),
  type: z.string().optional(),
  status: z.string().optional(),
  description: z.string().max(10000).optional(),
  skills: z.array(z.string()).optional(),
  screeningQuestions: z.array(z.string()).optional(),
  autoShortlistThreshold: z.number().int().min(0).max(100).optional(),
  organizationId: z.string().optional(),
});

function parseSalaryRange(display?: string): { min: number; max: number } {
  if (!display) return { min: 0, max: 0 };

  const normalized = display.replace(/,/g, "");
  const matches = Array.from(
    normalized.matchAll(/(\d+(?:\.\d+)?)\s*(Cr|crore|LPA|L|lac|lakh|k|K)?/gi),
  ).filter((m) => Number.isFinite(Number.parseFloat(m[1])));
  if (matches.length === 0) return { min: 0, max: 0 };

  // A suffix anywhere in the string applies to the whole range, so "15-20k"
  // is ₹15,000–₹20,000 instead of treating 15 as lakh (#30).
  const hasLakh = matches.some((m) => /^l/i.test(m[2] || ""));
  const hasThousand = matches.some((m) => /^k/i.test(m[2] || ""));

  const toRupees = (raw: string, unit: string | undefined): number => {
    const n = Number.parseFloat(raw);
    if (!Number.isFinite(n)) return 0;
    const normalizedUnit = (unit || "").toLowerCase();
    if (normalizedUnit.startsWith("l")) return Math.round(n * 100000);
    if (normalizedUnit === "k") return Math.round(n * 1000);
    if (hasLakh) return Math.round(n * 100000);
    if (hasThousand) return Math.round(n * 1000);
    // Bare small numbers are conventionally lakhs in Indian job posts.
    return n < 200 ? Math.round(n * 100000) : Math.round(n);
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
  status: z.string().min(1, "Status is required"),
  // Optional optimistic-concurrency guard (#33).
  expectedStatus: z.string().optional(),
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
  skills: z.array(z.string()).optional(),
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
    const parsedRange = parseSalaryRange(salaryText);
    const salaryMin = data.salaryMin ?? parsedRange.min;
    const salaryMax = data.salaryMax ?? parsedRange.max;
    if (salaryMax > 0 && salaryMax < salaryMin) {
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
      const actorId = await resolveActorId(req.user);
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
            title: data.title.trim(),
            // Untouched fields stay empty rather than inventing Engineering /
            // Bengaluru / Hybrid / Competitive data (#31).
            department: data.department?.trim() || "",
            location: data.location?.trim() || "",
            workMode: data.workMode?.trim() || "",
            salaryMin,
            salaryMax,
            salaryDisplay: salaryText || "",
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
            },
          },
        });

        return created;
      });

      if (job.status === JobStatus.ACTIVE) void notifyMatchingJobAlerts(job.id);
      const { jobEmbedding: _emb, ...publicJob } = job;
      res.status(201).json({ job: publicJob });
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

      // Openings cannot drop below the people already hired for the role.
      if (data.openings !== undefined) {
        const hiredCount = await prisma.application.count({
          where: { jobId: existing.id, stage: { in: ["Hired", "Joined"] } },
        });
        if (data.openings < Math.max(1, hiredCount)) {
          res.status(400).json({
            error: `Openings cannot be lower than the ${hiredCount} candidate(s) already hired`,
          });
          return;
        }
      }

      const salaryText =
        data.salaryDisplay !== undefined || data.salary !== undefined
          ? data.salaryDisplay?.trim() || data.salary?.trim() || ""
          : existing.salaryDisplay;
      const parsedRange = parseSalaryRange(salaryText);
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
      if (salaryMax > 0 && salaryMax < salaryMin) {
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

      const actorId = await resolveActorId(req.user);
      const job = await prisma.$transaction(async (tx) => {
        const updated = await tx.job.update({
          where: { id: jobId },
          data: {
            title: nextTitle,
            department: nextDepartment,
            location: data.location?.trim() ?? existing.location,
            workMode: data.workMode?.trim() ?? existing.workMode,
            salaryMin,
            salaryMax,
            salaryDisplay: salaryText,
            experience: nextExperience,
            hiringManager: data.hiringManager?.trim() ?? existing.hiringManager,
            openings: data.openings ?? existing.openings,
            applicationDeadline: deadlineDate,
            type: mappedType,
            status: mappedStatus,
            description: nextDescription,
            skills: nextSkills,
            screeningQuestions:
              data.screeningQuestions ?? existing.screeningQuestions,
            autoShortlistThreshold:
              data.autoShortlistThreshold ?? existing.autoShortlistThreshold,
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

      const currentStatus = expectedStatus ?? existing.status;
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
          data: { status: mappedStatus },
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
