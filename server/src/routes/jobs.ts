import { Router, type Request, type Response } from "express";
import { JobStatus, JobType } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import {
  handleRouteError,
  resolveActorId,
  resolveOrganizationId,
} from "../lib/routeHelpers";
import {
  requireAuth,
  requireRole,
  verifyAuthToken,
  type AuthUserPayload,
} from "../middleware/auth";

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
  title: z.string().min(1, "Job title is required").max(200),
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
  const nums = Array.from(display.matchAll(/(\d+(?:\.\d+)?)\s*(L|l|LPA|k|K)?/g))
    .map((m) => {
      const n = Number.parseFloat(m[1]);
      const unit = (m[2] || "").toLowerCase();
      if (!Number.isFinite(n)) return 0;
      if (unit.startsWith("l")) return Math.round(n * 100000);
      if (unit === "k") return Math.round(n * 1000);
      return n < 200 ? Math.round(n * 100000) : Math.round(n);
    })
    .filter((n) => n > 0);
  if (nums.length === 0) return { min: 0, max: 0 };
  if (nums.length === 1) return { min: nums[0], max: nums[0] };
  return { min: Math.min(nums[0], nums[1]), max: Math.max(nums[0], nums[1]) };
}

const updateStatusSchema = z.object({
  status: z.string().min(1, "Status is required"),
});

async function parseOptionalUser(req: Request): Promise<AuthUserPayload | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token || token.startsWith("demo-local-")) {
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
    const caller = await parseOptionalUser(req);
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50));
    const skip = (page - 1) * limit;

    let whereClause: Record<string, unknown> = {
      status: JobStatus.ACTIVE,
      organization: { status: { in: ["ACTIVE", "TRIAL"] } },
    };
    if (caller?.role === "SUPER_ADMIN") {
      whereClause = {};
    } else if (
      caller &&
      caller.role !== "CANDIDATE" &&
      caller.organizationId
    ) {
      // Scope employer job listing to their own organization's jobs (#8)
      whereClause = { organizationId: caller.organizationId };
    }

    const [jobs, total] = await Promise.all([
      prisma.job.findMany({
        where: whereClause,
        include: {
          organization: { select: { id: true, name: true } },
          _count: { select: { applications: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.job.count({ where: whereClause }),
    ]);
    res.status(200).json({ jobs, page, limit, total });
  } catch (err) {
    handleRouteError(res, err, "jobs/list");
  }
});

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

      const job = await prisma.$transaction(async (tx) => {
        const created = await tx.job.create({
          data: {
            organizationId,
            title: data.title.trim(),
            department: data.department?.trim() || "Engineering",
            location: data.location?.trim() || "Bengaluru",
            workMode: data.workMode?.trim() || "Hybrid",
            salaryMin,
            salaryMax,
            salaryDisplay: salaryText || "Competitive",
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

      res.status(201).json({ job });
    } catch (err) {
      handleRouteError(res, err, "jobs/create");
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
        select: { id: true, organizationId: true, status: true },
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

      if (existing.status === JobStatus.CLOSED && mappedStatus === JobStatus.ACTIVE) {
        res.status(400).json({
          error: "Closed jobs cannot be reopened to Active directly",
        });
        return;
      }

      const actorId = await resolveActorId(req.user);

      const job = await prisma.$transaction(async (tx) => {
        const updated = await tx.job.update({
          where: { id: jobId },
          data: { status: mappedStatus },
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

      res.status(200).json({ job });
    } catch (err) {
      handleRouteError(res, err, "jobs/update-status");
    }
  },
);

router.get("/:id", async (req: Request, res: Response) => {
  try {
    const job = await prisma.job.findFirst({
      where: {
        id: String(req.params.id),
        status: JobStatus.ACTIVE,
        organization: { status: { in: ["ACTIVE", "TRIAL"] } },
      },
      include: {
        organization: { select: { id: true, name: true, industry: true } },
        _count: { select: { applications: true } },
      },
    });

    if (!job) {
      res.status(404).json({ error: "Job not found or no longer accepting applications" });
      return;
    }

    res.status(200).json({ job });
  } catch (err) {
    handleRouteError(res, err, "jobs/detail");
  }
});

export default router;
