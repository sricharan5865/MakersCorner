import crypto from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { requireAuth, type AuthUserPayload } from "../middleware/auth";
import { handleRouteError } from "../lib/routeHelpers";

const router = Router();
router.use(requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const CAN_CREATE_REAL_JOBS = new Set([
  "RECRUITER",
  "HIRING_MANAGER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
]);

function getScope(user: AuthUserPayload) {
  const orgId =
    user.organizationId && !user.organizationId.startsWith("demo-")
      ? user.organizationId
      : null;
  const actorId = user.id && !user.id.startsWith("demo-") ? user.id : null;
  const scopeWhere: Prisma.AuditLogWhereInput = orgId
    ? { organizationId: orgId }
    : { actorId: actorId ?? "__none__", organizationId: null };
  return { orgId, actorId, scopeWhere };
}

function asObj(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function toJson(value: Record<string, unknown>): Prisma.InputJsonValue {
  return value as unknown as Prisma.InputJsonValue;
}

function wrap(
  fn: (req: Request, res: Response, user: AuthUserPayload) => Promise<void>,
  context: string,
): RequestHandler {
  return async (req, res) => {
    try {
      await fn(req, res, req.user!);
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({
          error: err.issues[0]?.message || "Invalid request payload",
          issues: err.issues,
        });
        return;
      }
      handleRouteError(res, err, context);
    }
  };
}

// ---------------------------------------------------------------------------
// 1. STAFFING AGENCY / CONSULTANCY PORTAL  (/api/ecosystem/agency/*)
// ---------------------------------------------------------------------------

const agencyRegisterSchema = z.object({
  agencyName: z.string().trim().min(2).max(160),
  website: z.string().trim().max(240).optional().default(""),
  specialization: z.string().trim().min(2).max(120).default("Technology & Product"),
  locations: z.string().trim().max(200).optional().default("Bengaluru, Remote"),
  contactEmail: z.string().trim().email(),
  contactPhone: z.string().trim().max(40).optional().default(""),
  registrationNumber: z.string().trim().max(80).optional().default(""),
  sharingPermissions: z
    .object({
      shareCandidatePhone: z.boolean().default(false),
      shareCandidateEmail: z.boolean().default(true),
      allowClientDirectContact: z.boolean().default(false),
      requireCandidateConsent: z.boolean().default(true),
      anonymizeUntilShortlist: z.boolean().default(false),
    })
    .optional(),
});

const agencyClientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  industry: z.string().trim().max(100).optional().default("Technology"),
  contactName: z.string().trim().max(120).optional().default(""),
  contactEmail: z.string().trim().email().or(z.literal("")).optional().default(""),
  feePercentage: z.number().min(0).max(50).optional().default(12),
  slaDays: z.number().int().min(1).max(180).optional().default(30),
  status: z.enum(["ACTIVE", "ONBOARDING", "PAUSED"]).optional().default("ACTIVE"),
  notes: z.string().trim().max(600).optional().default(""),
});

const agencySubmissionSchema = z.object({
  clientId: z.string().trim().min(1).max(120),
  clientName: z.string().trim().min(1).max(160).optional().default(""),
  jobTitle: z.string().trim().min(2).max(160),
  candidateName: z.string().trim().min(2).max(160),
  candidateEmail: z.string().trim().email(),
  candidatePhone: z.string().trim().max(40).optional().default(""),
  expectedCtc: z.string().trim().max(60).optional().default(""),
  noticePeriod: z.string().trim().max(60).optional().default("30 days"),
  matchScore: z.number().int().min(0).max(100).optional().default(82),
  stage: z
    .enum(["SUBMITTED", "SHORTLISTED", "INTERVIEW", "OFFERED", "PLACED", "REJECTED"])
    .optional()
    .default("SUBMITTED"),
  notes: z.string().trim().max(1000).optional().default(""),
  consentConfirmed: z.boolean().optional().default(true),
});

const agencySubmissionPatchSchema = z.object({
  stage: z
    .enum(["SUBMITTED", "SHORTLISTED", "INTERVIEW", "OFFERED", "PLACED", "REJECTED"])
    .optional(),
  notes: z.string().trim().max(1000).optional(),
  matchScore: z.number().int().min(0).max(100).optional(),
  feeAmount: z.number().min(0).optional(),
});

const agencyBulkJobsSchema = z.object({
  clientId: z.string().trim().min(1).max(120).optional().default(""),
  clientName: z.string().trim().max(160).optional().default("General Client"),
  publishLive: z.boolean().optional().default(false),
  jobs: z
    .array(
      z.object({
        title: z.string().trim().min(2).max(160),
        department: z.string().trim().max(100).optional().default("Engineering"),
        location: z.string().trim().max(120).optional().default("Bengaluru"),
        workMode: z.enum(["Remote", "Hybrid", "Onsite"]).optional().default("Hybrid"),
        salaryDisplay: z.string().trim().max(80).optional().default(""),
        experience: z.string().trim().max(60).optional().default("2-5 yrs"),
        openings: z.number().int().min(1).max(500).optional().default(1),
        skills: z.array(z.string().trim().min(1).max(60)).max(20).optional().default([]),
        description: z.string().trim().max(2000).optional().default(""),
      }),
    )
    .min(1)
    .max(50),
});

router.get(
  "/agency/overview",
  wrap(async (_req, res, user) => {
    const { orgId, scopeWhere } = getScope(user);

    const [profileRow, clientRows, submissionRows, bulkJobRows, liveJobsCount] =
      await Promise.all([
        prisma.auditLog.findFirst({
          where: { ...scopeWhere, targetType: "ECOSYSTEM_AGENCY_PROFILE" },
          orderBy: { createdAt: "desc" },
        }),
        prisma.auditLog.findMany({
          where: { ...scopeWhere, targetType: "ECOSYSTEM_AGENCY_CLIENT" },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        prisma.auditLog.findMany({
          where: { ...scopeWhere, targetType: "ECOSYSTEM_AGENCY_SUBMISSION" },
          orderBy: { createdAt: "desc" },
          take: 500,
        }),
        prisma.auditLog.findMany({
          where: { ...scopeWhere, targetType: "ECOSYSTEM_AGENCY_BULK_JOB" },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        orgId
          ? prisma.job.count({ where: { organizationId: orgId, status: "ACTIVE" } })
          : Promise.resolve(0),
      ]);

    const profile = profileRow
      ? { id: profileRow.id, ...asObj(profileRow.metadata), updatedAt: profileRow.createdAt }
      : null;

    const clients = clientRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      createdAt: row.createdAt,
    }));

    const submissions = submissionRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      createdAt: row.createdAt,
    }));

    const batchJobs = bulkJobRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      createdAt: row.createdAt,
    }));

    const stageCounts: Record<string, number> = {
      SUBMITTED: 0,
      SHORTLISTED: 0,
      INTERVIEW: 0,
      OFFERED: 0,
      PLACED: 0,
      REJECTED: 0,
    };
    let totalPlacements = 0;
    let totalProjectedFees = 0;
    for (const sub of submissions) {
      const stage = String((sub as Record<string, unknown>).stage || "SUBMITTED");
      stageCounts[stage] = (stageCounts[stage] || 0) + 1;
      if (stage === "PLACED") {
        totalPlacements += 1;
        const fee = Number((sub as Record<string, unknown>).feeAmount || 0);
        if (Number.isFinite(fee)) totalProjectedFees += fee;
      }
    }

    const conversionRate =
      submissions.length > 0 ? Math.round((totalPlacements / submissions.length) * 100) : 0;

    res.json({
      profile,
      clients,
      submissions,
      batchJobs,
      analytics: {
        totalClients: clients.length,
        activeClients: clients.filter((c) => (c as Record<string, unknown>).status === "ACTIVE").length,
        totalSubmissions: submissions.length,
        totalPlacements,
        conversionRate,
        totalProjectedFees,
        batchJobsCount: batchJobs.length,
        liveOrgJobsCount: liveJobsCount,
        stageCounts,
        canCreateLiveJobs: Boolean(orgId && CAN_CREATE_REAL_JOBS.has(user.role)),
      },
    });
  }, "agency overview"),
);

router.post(
  "/agency/register",
  wrap(async (req, res, user) => {
    const parsed = agencyRegisterSchema.parse(req.body);
    const { orgId, actorId } = getScope(user);
    const now = new Date().toISOString();

    const metadata = {
      ...parsed,
      sharingPermissions: parsed.sharingPermissions ?? {
        shareCandidatePhone: false,
        shareCandidateEmail: true,
        allowClientDirectContact: false,
        requireCandidateConsent: true,
        anonymizeUntilShortlist: false,
      },
      status: "ACTIVE",
      registeredByEmail: user.email,
      updatedAt: now,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "AGENCY_PROFILE_SAVED",
        targetType: "ECOSYSTEM_AGENCY_PROFILE",
        targetId: orgId ?? user.id,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({
      id: row.id,
      ...metadata,
      updatedAt: row.createdAt,
    });
  }, "agency registration"),
);

router.post(
  "/agency/clients",
  wrap(async (req, res, user) => {
    const parsed = agencyClientSchema.parse(req.body);
    const { orgId, actorId } = getScope(user);
    const clientId = `cl_${crypto.randomUUID().slice(0, 12)}`;
    const metadata = {
      ...parsed,
      createdBy: user.email,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "AGENCY_CLIENT_CREATED",
        targetType: "ECOSYSTEM_AGENCY_CLIENT",
        targetId: clientId,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({
      id: clientId,
      auditId: row.id,
      ...metadata,
      createdAt: row.createdAt,
    });
  }, "create agency client"),
);

router.post(
  "/agency/submissions",
  wrap(async (req, res, user) => {
    const parsed = agencySubmissionSchema.parse(req.body);
    const { orgId, actorId, scopeWhere } = getScope(user);

    let resolvedClientName = parsed.clientName;
    if (!resolvedClientName) {
      const clientRow = await prisma.auditLog.findFirst({
        where: {
          ...scopeWhere,
          targetType: "ECOSYSTEM_AGENCY_CLIENT",
          targetId: parsed.clientId,
        },
      });
      resolvedClientName = String(asObj(clientRow?.metadata).name || "Client");
    }

    const submissionId = `sub_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const metadata = {
      ...parsed,
      clientName: resolvedClientName,
      submittedBy: user.email,
      feeAmount: 0,
      submittedAt: now,
      updatedAt: now,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "AGENCY_SUBMISSION_CREATED",
        targetType: "ECOSYSTEM_AGENCY_SUBMISSION",
        targetId: submissionId,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({
      id: submissionId,
      auditId: row.id,
      ...metadata,
      createdAt: row.createdAt,
    });
  }, "create agency submission"),
);

router.patch(
  "/agency/submissions/:id",
  wrap(async (req, res, user) => {
    const parsed = agencySubmissionPatchSchema.parse(req.body);
    const submissionId = String(req.params.id || "").trim();
    const { scopeWhere } = getScope(user);

    const existing = await prisma.auditLog.findFirst({
      where: {
        ...scopeWhere,
        targetType: "ECOSYSTEM_AGENCY_SUBMISSION",
        targetId: submissionId,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!existing) {
      res.status(404).json({ error: "Submission not found" });
      return;
    }

    const nextMeta = {
      ...asObj(existing.metadata),
      ...parsed,
      updatedAt: new Date().toISOString(),
    };

    const updated = await prisma.auditLog.update({
      where: { id: existing.id },
      data: { metadata: toJson(nextMeta) },
    });

    res.json({
      id: updated.targetId,
      auditId: updated.id,
      ...nextMeta,
      createdAt: updated.createdAt,
    });
  }, "update agency submission"),
);

router.post(
  "/agency/bulk-jobs",
  wrap(async (req, res, user) => {
    const parsed = agencyBulkJobsSchema.parse(req.body);
    const { orgId, actorId } = getScope(user);
    const allowLive = Boolean(parsed.publishLive && orgId && CAN_CREATE_REAL_JOBS.has(user.role));
    const created: Array<Record<string, unknown>> = [];

    for (const item of parsed.jobs) {
      let linkedJobId: string | null = null;
      let status = "DRAFT";

      if (allowLive && orgId) {
        const liveJob = await prisma.job.create({
          data: {
            organizationId: orgId,
            title: item.title,
            department: item.department,
            location: item.location,
            workMode: item.workMode,
            salaryDisplay: item.salaryDisplay,
            experience: item.experience,
            hiringManager: parsed.clientName || user.fullName,
            createdById: actorId,
            openings: item.openings,
            skills: item.skills,
            description: item.description || `Agency requisition for ${parsed.clientName}`,
            status: "ACTIVE",
          },
          select: { id: true },
        });
        linkedJobId = liveJob.id;
        status = "LIVE";
      }

      const batchJobId = `bjob_${crypto.randomUUID().slice(0, 12)}`;
      const metadata = {
        clientId: parsed.clientId,
        clientName: parsed.clientName,
        ...item,
        status,
        linkedJobId,
        createdBy: user.email,
      };

      const row = await prisma.auditLog.create({
        data: {
          actorId,
          organizationId: orgId,
          action: "AGENCY_BULK_JOB_CREATED",
          targetType: "ECOSYSTEM_AGENCY_BULK_JOB",
          targetId: batchJobId,
          metadata: toJson(metadata),
        },
      });

      created.push({
        id: batchJobId,
        auditId: row.id,
        ...metadata,
        createdAt: row.createdAt,
      });
    }

    res.status(201).json({
      createdCount: created.length,
      liveCreatedCount: created.filter((j) => j.status === "LIVE").length,
      jobs: created,
    });
  }, "bulk upload agency jobs"),
);

// ---------------------------------------------------------------------------
// 2. COLLEGE / TRAINING INSTITUTE PORTAL  (/api/ecosystem/college/*)
// ---------------------------------------------------------------------------

const collegeRegisterSchema = z.object({
  institutionName: z.string().trim().min(2).max(160),
  accreditation: z.string().trim().max(120).optional().default(""),
  city: z.string().trim().max(120).optional().default("Bengaluru"),
  website: z.string().trim().max(240).optional().default(""),
  placementOfficerName: z.string().trim().min(2).max(120),
  placementOfficerEmail: z.string().trim().email(),
  contactPhone: z.string().trim().max(40).optional().default(""),
  defaultConsentPolicy: z
    .enum(["OPT_IN_REQUIRED", "BATCH_VERIFIED", "RESTRICTED"])
    .optional()
    .default("OPT_IN_REQUIRED"),
});

const collegeBatchSchema = z.object({
  name: z.string().trim().min(2).max(160),
  program: z.string().trim().min(2).max(120).default("B.Tech Computer Science"),
  graduationYear: z.number().int().min(2020).max(2035),
  coordinator: z.string().trim().max(120).optional().default(""),
  targetRoles: z.string().trim().max(240).optional().default("Software Engineer, Data Analyst"),
});

const rosterImportSchema = z.object({
  batchId: z.string().trim().min(1).max(120),
  students: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(160),
        email: z.string().trim().email(),
        branch: z.string().trim().max(100).optional().default("CSE"),
        cgpa: z.number().min(0).max(10).optional().default(7.5),
        skills: z.array(z.string().trim().min(1).max(60)).max(20).optional().default([]),
        consentStatus: z.enum(["PENDING", "GRANTED", "REVOKED"]).optional().default("PENDING"),
      }),
    )
    .min(1)
    .max(500),
});

const collegeDriveSchema = z.object({
  title: z.string().trim().min(2).max(160),
  company: z.string().trim().min(2).max(160),
  role: z.string().trim().min(2).max(160),
  batchId: z.string().trim().max(120).optional().default(""),
  batchName: z.string().trim().max(160).optional().default("All Eligible Batches"),
  date: z.string().trim().min(4).max(40),
  mode: z.enum(["ONLINE", "ON_CAMPUS", "HYBRID"]).optional().default("ON_CAMPUS"),
  venue: z.string().trim().max(200).optional().default("Main Auditorium / Virtual"),
  minCgpa: z.number().min(0).max(10).optional().default(6.5),
  packageLpa: z.string().trim().max(80).optional().default(""),
  status: z.enum(["SCHEDULED", "ACTIVE", "COMPLETED"]).optional().default("SCHEDULED"),
});

const consentPatchSchema = z.object({
  batchId: z.string().trim().min(1).max(120),
  consentStatus: z.enum(["PENDING", "GRANTED", "REVOKED"]),
  placementStatus: z.enum(["SEEKING", "INTERVIEWING", "OFFERED", "PLACED"]).optional(),
  offerCompany: z.string().trim().max(160).optional(),
  offerCtc: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(500).optional().default(""),
});

const alumniSchema = z.object({
  name: z.string().trim().min(2).max(160),
  email: z.string().trim().email(),
  graduationYear: z.number().int().min(1980).max(2035),
  company: z.string().trim().max(160).optional().default(""),
  role: z.string().trim().max(160).optional().default(""),
  location: z.string().trim().max(120).optional().default(""),
  willingToMentor: z.boolean().optional().default(true),
  referralOpen: z.boolean().optional().default(false),
});

router.get(
  "/college/overview",
  wrap(async (_req, res, user) => {
    const { scopeWhere } = getScope(user);

    const [profileRow, batchRows, driveRows, alumniRows, activeVacancies] =
      await Promise.all([
        prisma.auditLog.findFirst({
          where: { ...scopeWhere, targetType: "ECOSYSTEM_COLLEGE_PROFILE" },
          orderBy: { createdAt: "desc" },
        }),
        prisma.auditLog.findMany({
          where: { ...scopeWhere, targetType: "ECOSYSTEM_COLLEGE_BATCH" },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
        prisma.auditLog.findMany({
          where: { ...scopeWhere, targetType: "ECOSYSTEM_COLLEGE_DRIVE" },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
        prisma.auditLog.findMany({
          where: { ...scopeWhere, targetType: "ECOSYSTEM_COLLEGE_ALUMNI" },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        prisma.job.findMany({
          where: { status: "ACTIVE" },
          orderBy: { createdAt: "desc" },
          take: 12,
          select: {
            id: true,
            title: true,
            location: true,
            workMode: true,
            salaryDisplay: true,
            type: true,
            organization: { select: { name: true } },
          },
        }),
      ]);

    const profile = profileRow
      ? { id: profileRow.id, ...asObj(profileRow.metadata), updatedAt: profileRow.createdAt }
      : null;

    const batches = batchRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      students: Array.isArray(asObj(row.metadata).students)
        ? (asObj(row.metadata).students as Array<Record<string, unknown>>)
        : [],
      createdAt: row.createdAt,
    }));

    const drives = driveRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      createdAt: row.createdAt,
    }));

    const alumni = alumniRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      createdAt: row.createdAt,
    }));

    let totalStudents = 0;
    let consentedStudents = 0;
    let pendingConsent = 0;
    let placedStudents = 0;
    let offeredStudents = 0;

    for (const batch of batches) {
      for (const s of batch.students) {
        totalStudents += 1;
        if (s.consentStatus === "GRANTED") consentedStudents += 1;
        if (s.consentStatus === "PENDING") pendingConsent += 1;
        if (s.placementStatus === "PLACED") placedStudents += 1;
        if (s.placementStatus === "OFFERED" || s.placementStatus === "PLACED") {
          offeredStudents += 1;
        }
      }
    }

    const placementRate =
      totalStudents > 0 ? Math.round((placedStudents / totalStudents) * 100) : 0;

    res.json({
      profile,
      batches,
      drives,
      alumni,
      activeVacancies: activeVacancies.map((v) => ({
        id: v.id,
        title: v.title,
        company: v.organization?.name || "Hiring Partner",
        location: v.location,
        workMode: v.workMode,
        salaryDisplay: v.salaryDisplay,
        type: v.type,
      })),
      analytics: {
        totalBatches: batches.length,
        totalStudents,
        consentedStudents,
        pendingConsent,
        placedStudents,
        offeredStudents,
        placementRate,
        totalDrives: drives.length,
        totalAlumni: alumni.length,
        mentorsCount: alumni.filter((a) => Boolean((a as Record<string, unknown>).willingToMentor)).length,
      },
    });
  }, "college overview"),
);

router.post(
  "/college/register",
  wrap(async (req, res, user) => {
    const parsed = collegeRegisterSchema.parse(req.body);
    const { orgId, actorId } = getScope(user);
    const metadata = {
      ...parsed,
      status: "ACTIVE",
      updatedAt: new Date().toISOString(),
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "COLLEGE_PROFILE_SAVED",
        targetType: "ECOSYSTEM_COLLEGE_PROFILE",
        targetId: orgId ?? user.id,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({ id: row.id, ...metadata, updatedAt: row.createdAt });
  }, "college registration"),
);

router.post(
  "/college/batches",
  wrap(async (req, res, user) => {
    const parsed = collegeBatchSchema.parse(req.body);
    const { orgId, actorId } = getScope(user);
    const batchId = `bat_${crypto.randomUUID().slice(0, 12)}`;
    const metadata = {
      ...parsed,
      students: [],
      createdBy: user.email,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "COLLEGE_BATCH_CREATED",
        targetType: "ECOSYSTEM_COLLEGE_BATCH",
        targetId: batchId,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({ id: batchId, auditId: row.id, ...metadata, createdAt: row.createdAt });
  }, "create college batch"),
);

router.post(
  "/college/roster/import",
  wrap(async (req, res, user) => {
    const parsed = rosterImportSchema.parse(req.body);
    const { scopeWhere } = getScope(user);

    const existing = await prisma.auditLog.findFirst({
      where: {
        ...scopeWhere,
        targetType: "ECOSYSTEM_COLLEGE_BATCH",
        targetId: parsed.batchId,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!existing) {
      res.status(404).json({ error: "Cohort batch not found" });
      return;
    }

    const meta = asObj(existing.metadata);
    const currentStudents = Array.isArray(meta.students)
      ? (meta.students as Array<Record<string, unknown>>)
      : [];
    const byEmail = new Set(
      currentStudents.map((s) => String(s.email || "").toLowerCase()),
    );

    const now = new Date().toISOString();
    const added: Array<Record<string, unknown>> = [];
    for (const s of parsed.students) {
      const emailKey = s.email.toLowerCase();
      if (byEmail.has(emailKey)) continue;
      byEmail.add(emailKey);
      const studentObj = {
        id: `stu_${crypto.randomUUID().slice(0, 10)}`,
        name: s.name,
        email: s.email,
        branch: s.branch,
        cgpa: s.cgpa,
        skills: s.skills,
        consentStatus: s.consentStatus,
        consentUpdatedAt: now,
        placementStatus: "SEEKING",
        offerCompany: "",
        offerCtc: "",
        enrolledAt: now,
      };
      added.push(studentObj);
    }

    const updatedStudents = [...currentStudents, ...added];
    const nextMeta = { ...meta, students: updatedStudents, updatedAt: now };

    await prisma.auditLog.update({
      where: { id: existing.id },
      data: { metadata: toJson(nextMeta) },
    });

    res.status(201).json({
      batchId: parsed.batchId,
      importedCount: added.length,
      skippedDuplicates: parsed.students.length - added.length,
      totalStudents: updatedStudents.length,
      added,
    });
  }, "import college roster"),
);

router.post(
  "/college/drives",
  wrap(async (req, res, user) => {
    const parsed = collegeDriveSchema.parse(req.body);
    const { orgId, actorId, scopeWhere } = getScope(user);
    const driveId = `drv_${crypto.randomUUID().slice(0, 12)}`;

    let eligibleCount = 0;
    if (parsed.batchId) {
      const batchRow = await prisma.auditLog.findFirst({
        where: { ...scopeWhere, targetType: "ECOSYSTEM_COLLEGE_BATCH", targetId: parsed.batchId },
      });
      const students = Array.isArray(asObj(batchRow?.metadata).students)
        ? (asObj(batchRow?.metadata).students as Array<Record<string, unknown>>)
        : [];
      eligibleCount = students.filter(
        (s) => Number(s.cgpa || 0) >= parsed.minCgpa && s.consentStatus === "GRANTED",
      ).length;
    }

    const metadata = {
      ...parsed,
      eligibleCount,
      shortlistedCount: 0,
      offersCount: 0,
      createdBy: user.email,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "COLLEGE_DRIVE_CREATED",
        targetType: "ECOSYSTEM_COLLEGE_DRIVE",
        targetId: driveId,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({ id: driveId, auditId: row.id, ...metadata, createdAt: row.createdAt });
  }, "create campus drive"),
);

router.patch(
  "/college/consent/:studentId",
  wrap(async (req, res, user) => {
    const studentId = String(req.params.studentId || "").trim();
    const parsed = consentPatchSchema.parse(req.body);
    const { orgId, actorId, scopeWhere } = getScope(user);

    const existing = await prisma.auditLog.findFirst({
      where: {
        ...scopeWhere,
        targetType: "ECOSYSTEM_COLLEGE_BATCH",
        targetId: parsed.batchId,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!existing) {
      res.status(404).json({ error: "Cohort batch not found" });
      return;
    }

    const meta = asObj(existing.metadata);
    const students = Array.isArray(meta.students)
      ? (meta.students as Array<Record<string, unknown>>)
      : [];
    const idx = students.findIndex((s) => String(s.id) === studentId);
    if (idx === -1) {
      res.status(404).json({ error: "Student not found in batch" });
      return;
    }

    const now = new Date().toISOString();
    const updatedStudent = {
      ...students[idx],
      consentStatus: parsed.consentStatus,
      consentUpdatedAt: now,
      ...(parsed.placementStatus ? { placementStatus: parsed.placementStatus } : {}),
      ...(parsed.offerCompany !== undefined ? { offerCompany: parsed.offerCompany } : {}),
      ...(parsed.offerCtc !== undefined ? { offerCtc: parsed.offerCtc } : {}),
      consentNotes: parsed.notes,
    };

    const nextStudents = [...students];
    nextStudents[idx] = updatedStudent;

    await prisma.auditLog.update({
      where: { id: existing.id },
      data: { metadata: toJson({ ...meta, students: nextStudents, updatedAt: now }) },
    });

    await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "COLLEGE_STUDENT_CONSENT_UPDATED",
        targetType: "ECOSYSTEM_COLLEGE_CONSENT",
        targetId: studentId,
        metadata: toJson({ batchId: parsed.batchId, consentStatus: parsed.consentStatus, notes: parsed.notes }),
      },
    });

    res.json(updatedStudent);
  }, "update student consent"),
);

router.post(
  "/college/alumni",
  wrap(async (req, res, user) => {
    const parsed = alumniSchema.parse(req.body);
    const { orgId, actorId } = getScope(user);
    const alumniId = `alm_${crypto.randomUUID().slice(0, 12)}`;
    const metadata = {
      ...parsed,
      addedBy: user.email,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "COLLEGE_ALUMNI_ADDED",
        targetType: "ECOSYSTEM_COLLEGE_ALUMNI",
        targetId: alumniId,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({ id: alumniId, auditId: row.id, ...metadata, createdAt: row.createdAt });
  }, "add alumni record"),
);

// ---------------------------------------------------------------------------
// 3. REFERRAL / BUSINESS PARTNER PORTAL  (/api/ecosystem/partner/*)
// ---------------------------------------------------------------------------

const partnerRegisterSchema = z.object({
  organizationName: z.string().trim().min(2).max(160),
  partnerType: z
    .enum(["AFFILIATE", "CONSULTING", "COMMUNITY", "CAMPUS_AMBASSADOR", "AGENCY_PARTNER"])
    .optional()
    .default("AFFILIATE"),
  contactName: z.string().trim().min(2).max(120),
  contactEmail: z.string().trim().email(),
  contactPhone: z.string().trim().max(40).optional().default(""),
  website: z.string().trim().max(240).optional().default(""),
});

const partnerTermsSchema = z.object({
  accepted: z.literal(true),
  termsVersion: z.string().trim().max(40).optional().default("partner-v1.0"),
});

const partnerPayoutSchema = z.object({
  payoutMethod: z.enum(["BANK_TRANSFER", "UPI", "PAYPAL", "STRIPE"]),
  accountHolder: z.string().trim().min(2).max(160),
  payoutReference: z.string().trim().min(3).max(160),
  taxId: z.string().trim().max(80).optional().default(""),
});

const partnerLeadSchema = z.object({
  leadType: z.enum(["EMPLOYER", "CANDIDATE"]),
  name: z.string().trim().min(2).max(160),
  email: z.string().trim().email(),
  phone: z.string().trim().max(40).optional().default(""),
  companyOrRole: z.string().trim().max(160).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
  referralCode: z.string().trim().max(60).optional(),
});

const partnerDisputeSchema = z.object({
  leadId: z.string().trim().max(120).optional().default(""),
  subject: z.string().trim().min(3).max(200),
  reason: z.string().trim().min(5).max(1500),
  amountClaimed: z.number().min(0).max(10_000_000).optional().default(0),
});

const partnerSupportSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  category: z
    .enum(["COMMISSION", "ATTRIBUTION", "PAYOUT", "MARKETING", "TECHNICAL", "OTHER"])
    .optional()
    .default("OTHER"),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional().default("MEDIUM"),
  message: z.string().trim().min(5).max(2000),
});

const COMMISSION_RATES = {
  EMPLOYER_INR: 15000,
  CANDIDATE_INR: 2500,
};

function generatePartnerCode(seed: string): string {
  const hash = crypto.createHash("sha256").update(seed).digest("hex").slice(0, 6).toUpperCase();
  const clean = seed.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || "PTR";
  return `MC-${clean}-${hash}`;
}

async function getLatestPartnerProfile(scopeWhere: Prisma.AuditLogWhereInput) {
  return prisma.auditLog.findFirst({
    where: { ...scopeWhere, targetType: "ECOSYSTEM_PARTNER_PROFILE" },
    orderBy: { createdAt: "desc" },
  });
}

router.get(
  "/partner/overview",
  wrap(async (_req, res, user) => {
    const { scopeWhere } = getScope(user);

    const [profileRow, leadRows, disputeRows, supportRows] = await Promise.all([
      getLatestPartnerProfile(scopeWhere),
      prisma.auditLog.findMany({
        where: { ...scopeWhere, targetType: "ECOSYSTEM_PARTNER_LEAD" },
        orderBy: { createdAt: "desc" },
        take: 500,
      }),
      prisma.auditLog.findMany({
        where: { ...scopeWhere, targetType: "ECOSYSTEM_PARTNER_DISPUTE" },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.auditLog.findMany({
        where: { ...scopeWhere, targetType: "ECOSYSTEM_PARTNER_SUPPORT" },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);

    const profileData = profileRow ? asObj(profileRow.metadata) : null;
    const referralCode = String(
      profileData?.referralCode || generatePartnerCode(user.id || user.email),
    );

    const profile = profileRow
      ? { id: profileRow.id, ...profileData, referralCode, updatedAt: profileRow.createdAt }
      : null;

    const leads = leadRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      createdAt: row.createdAt,
    }));

    const disputes = disputeRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      createdAt: row.createdAt,
    }));

    const supportCases = supportRows.map((row) => ({
      id: row.targetId,
      auditId: row.id,
      ...asObj(row.metadata),
      createdAt: row.createdAt,
    }));

    let employerLeads = 0;
    let candidateLeads = 0;
    let qualifiedLeads = 0;
    let convertedLeads = 0;
    let pendingCommissionInr = 0;
    let earnedCommissionInr = 0;
    let paidCommissionInr = 0;

    for (const lead of leads) {
      const rec = lead as Record<string, unknown>;
      const type = String(rec.leadType || "CANDIDATE");
      const status = String(rec.status || "SUBMITTED");
      const est = Number(
        rec.estimatedCommission ??
          (type === "EMPLOYER" ? COMMISSION_RATES.EMPLOYER_INR : COMMISSION_RATES.CANDIDATE_INR),
      );
      if (type === "EMPLOYER") employerLeads += 1;
      else candidateLeads += 1;

      if (status === "QUALIFIED") {
        qualifiedLeads += 1;
        pendingCommissionInr += est;
      } else if (status === "CONVERTED") {
        convertedLeads += 1;
        earnedCommissionInr += est;
      } else if (status === "PAID") {
        convertedLeads += 1;
        earnedCommissionInr += est;
        paidCommissionInr += est;
      } else if (status === "SUBMITTED") {
        pendingCommissionInr += est;
      }
    }

    const commissionRules = [
      {
        id: "rule-employer",
        tier: "Employer Referral",
        rewardInr: COMMISSION_RATES.EMPLOYER_INR,
        trigger: "Employer activates a paid hiring plan and stays active 30 days",
        payoutCycle: "Monthly (Net 15)",
      },
      {
        id: "rule-candidate",
        tier: "Candidate Referral",
        rewardInr: COMMISSION_RATES.CANDIDATE_INR,
        trigger: "Referred candidate gets hired and completes 30 days on the job",
        payoutCycle: "Monthly (Net 15)",
      },
    ];

    const marketingKit = [
      {
        id: "kit-employer-email",
        title: "Employer Intro Email",
        channel: "Email",
        copy: `Hi! We partner with MakersCorner to help hiring teams cut time-to-hire with AI screening and structured interviews. Try it using our partner code ${referralCode}: /refer?ref=${referralCode}`,
      },
      {
        id: "kit-candidate-social",
        title: "Candidate LinkedIn / WhatsApp Post",
        channel: "Social / WhatsApp",
        copy: `Looking for your next role? Join MakersCorner for curated job matches, interview scheduling, and offer tracking. Use partner code ${referralCode} at signup!`,
      },
      {
        id: "kit-one-pager",
        title: "Partner Pitch Summary",
        channel: "Deck Copy",
        copy: `MakersCorner connects employers, staffing agencies, colleges, and candidates on a single AI hiring OS. Attribution is automatically tracked for 90 days via code ${referralCode}.`,
      },
    ];

    res.json({
      profile,
      referralCode,
      leads,
      disputes,
      supportCases,
      commissionRules,
      commissionStatement: {
        totalLeads: leads.length,
        employerLeads,
        candidateLeads,
        qualifiedLeads,
        convertedLeads,
        pendingCommissionInr,
        earnedCommissionInr,
        paidCommissionInr,
        outstandingCommissionInr: Math.max(0, earnedCommissionInr - paidCommissionInr),
      },
      marketingKit,
    });
  }, "partner overview"),
);

router.post(
  "/partner/register",
  wrap(async (req, res, user) => {
    const parsed = partnerRegisterSchema.parse(req.body);
    const { orgId, actorId, scopeWhere } = getScope(user);
    const existing = await getLatestPartnerProfile(scopeWhere);
    const prevMeta = asObj(existing?.metadata);
    const referralCode = String(
      prevMeta.referralCode || generatePartnerCode(parsed.organizationName + user.id),
    );
    const now = new Date().toISOString();

    const metadata = {
      ...prevMeta,
      ...parsed,
      referralCode,
      status: "ACTIVE",
      termsAccepted: Boolean(prevMeta.termsAccepted),
      updatedAt: now,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "PARTNER_PROFILE_SAVED",
        targetType: "ECOSYSTEM_PARTNER_PROFILE",
        targetId: orgId ?? user.id,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({ id: row.id, ...metadata, updatedAt: row.createdAt });
  }, "partner registration"),
);

router.post(
  "/partner/accept-terms",
  wrap(async (req, res, user) => {
    const parsed = partnerTermsSchema.parse(req.body);
    const { orgId, actorId, scopeWhere } = getScope(user);
    const existing = await getLatestPartnerProfile(scopeWhere);
    const prevMeta = asObj(existing?.metadata);
    const referralCode = String(
      prevMeta.referralCode || generatePartnerCode(user.id || user.email),
    );
    const now = new Date().toISOString();

    const metadata = {
      ...prevMeta,
      organizationName: String(prevMeta.organizationName || user.organizationName || user.fullName),
      contactName: String(prevMeta.contactName || user.fullName),
      contactEmail: String(prevMeta.contactEmail || user.email),
      referralCode,
      termsAccepted: parsed.accepted,
      termsVersion: parsed.termsVersion,
      termsAcceptedAt: now,
      updatedAt: now,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "PARTNER_TERMS_ACCEPTED",
        targetType: "ECOSYSTEM_PARTNER_PROFILE",
        targetId: orgId ?? user.id,
        metadata: toJson(metadata),
      },
    });

    res.json({ id: row.id, ...metadata, updatedAt: row.createdAt });
  }, "partner accept terms"),
);

router.post(
  "/partner/payout-details",
  wrap(async (req, res, user) => {
    const parsed = partnerPayoutSchema.parse(req.body);
    const { orgId, actorId, scopeWhere } = getScope(user);
    const existing = await getLatestPartnerProfile(scopeWhere);
    const prevMeta = asObj(existing?.metadata);
    const referralCode = String(
      prevMeta.referralCode || generatePartnerCode(user.id || user.email),
    );
    const now = new Date().toISOString();

    const metadata = {
      ...prevMeta,
      organizationName: String(prevMeta.organizationName || user.organizationName || user.fullName),
      contactName: String(prevMeta.contactName || user.fullName),
      contactEmail: String(prevMeta.contactEmail || user.email),
      referralCode,
      payoutMethod: parsed.payoutMethod,
      payoutAccountHolder: parsed.accountHolder,
      payoutReference: parsed.payoutReference,
      payoutTaxId: parsed.taxId,
      payoutUpdatedAt: now,
      updatedAt: now,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "PARTNER_PAYOUT_UPDATED",
        targetType: "ECOSYSTEM_PARTNER_PROFILE",
        targetId: orgId ?? user.id,
        metadata: toJson(metadata),
      },
    });

    res.json({ id: row.id, ...metadata, updatedAt: row.createdAt });
  }, "partner payout details"),
);

router.post(
  "/partner/leads",
  wrap(async (req, res, user) => {
    const parsed = partnerLeadSchema.parse(req.body);
    const { orgId, actorId, scopeWhere } = getScope(user);
    const profile = await getLatestPartnerProfile(scopeWhere);
    const profileCode = String(
      asObj(profile?.metadata).referralCode || generatePartnerCode(user.id || user.email),
    );
    const leadId = `lead_${crypto.randomUUID().slice(0, 12)}`;
    const estimatedCommission =
      parsed.leadType === "EMPLOYER"
        ? COMMISSION_RATES.EMPLOYER_INR
        : COMMISSION_RATES.CANDIDATE_INR;

    const metadata = {
      ...parsed,
      referralCode: parsed.referralCode?.trim() || profileCode,
      status: "SUBMITTED",
      estimatedCommission,
      earnedCommission: 0,
      submittedBy: user.email,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "PARTNER_LEAD_CREATED",
        targetType: "ECOSYSTEM_PARTNER_LEAD",
        targetId: leadId,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({ id: leadId, auditId: row.id, ...metadata, createdAt: row.createdAt });
  }, "create partner lead"),
);

router.post(
  "/partner/disputes",
  wrap(async (req, res, user) => {
    const parsed = partnerDisputeSchema.parse(req.body);
    const { orgId, actorId } = getScope(user);
    const disputeId = `dsp_${crypto.randomUUID().slice(0, 12)}`;
    const metadata = {
      ...parsed,
      status: "OPEN",
      submittedBy: user.email,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "PARTNER_DISPUTE_CREATED",
        targetType: "ECOSYSTEM_PARTNER_DISPUTE",
        targetId: disputeId,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({ id: disputeId, auditId: row.id, ...metadata, createdAt: row.createdAt });
  }, "create partner dispute"),
);

router.post(
  "/partner/support-cases",
  wrap(async (req, res, user) => {
    const parsed = partnerSupportSchema.parse(req.body);
    const { orgId, actorId } = getScope(user);
    const caseId = `sup_${crypto.randomUUID().slice(0, 12)}`;
    const metadata = {
      ...parsed,
      status: "OPEN",
      submittedBy: user.email,
    };

    const row = await prisma.auditLog.create({
      data: {
        actorId,
        organizationId: orgId,
        action: "PARTNER_SUPPORT_CREATED",
        targetType: "ECOSYSTEM_PARTNER_SUPPORT",
        targetId: caseId,
        metadata: toJson(metadata),
      },
    });

    res.status(201).json({ id: caseId, auditId: row.id, ...metadata, createdAt: row.createdAt });
  }, "create partner support case"),
);

export default router;
