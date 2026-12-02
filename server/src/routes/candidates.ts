import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError, resolveActorId } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import { generateCandidateQA, getEffectiveAISettings } from "../services/aiProvider";
import { searchCandidatesRAG } from "../services/ragSearch";

const router = Router();

const experienceItemSchema = z.object({
  company: z.string().max(120),
  role: z.string().max(120),
  period: z.string().max(80),
  impact: z.string().max(1000),
});

const updateCandidateMeSchema = z.object({
  fullName: z.string().trim().min(1, "Full name cannot be empty").max(120).optional(),
  headline: z.string().max(200).optional(),
  city: z.string().max(120).optional(),
  location: z.string().max(120).optional(),
  noticePeriod: z.string().max(80).optional(),
  availability: z.string().max(80).optional(),
  currentCtc: z.string().max(60).optional(),
  expectedCtc: z.string().max(60).optional(),
  expectedSalary: z.string().max(60).optional(),
  summary: z.string().max(4000).optional(),
  phone: z.string().max(30).optional(),
  workStatus: z.string().max(40).optional(),
  skills: z.array(z.string().max(80)).max(50).optional(),
  experience: z.array(experienceItemSchema).max(30).optional(),
  experienceJson: z.array(experienceItemSchema).max(30).optional(),
  certifications: z.array(z.string().max(160)).max(30).optional(),
});

const createCandidateSchema = z.object({
  fullName: z.string().optional(),
  name: z.string().optional(),
  email: z.string().email("Valid email is required"),
  role: z.string().optional(),
  headline: z.string().optional(),
  city: z.string().optional(),
  noticePeriod: z.string().optional(),
  notice: z.string().optional(),
  currentCtc: z.string().optional(),
  expectedCtc: z.string().optional(),
  summary: z.string().optional(),
  phone: z.string().optional(),
  exp: z.string().optional(),
  jobId: z.string().optional(),
  skills: z.array(z.string()).optional(),
});

const updateStageSchema = z.object({
  stage: z.string().min(1, "Stage is required"),
  applicationId: z.string().optional(),
});

const addNoteSchema = z.object({
  note: z.string().min(1, "Note text is required"),
  applicationId: z.string().optional(),
});

function formatSelfProfile(
  user: { id: string; email: string; fullName: string },
  profile: {
    id: string;
    headline: string;
    phone?: string;
    workStatus?: string;
    city: string;
    noticePeriod: string;
    currentCtc: string;
    expectedCtc: string;
    summary: string;
    skills: string[];
    experienceJson: unknown;
    certifications: string[];
  },
) {
  const experience = Array.isArray(profile.experienceJson)
    ? profile.experienceJson
    : [];
  return {
    id: profile.id,
    userId: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: profile.phone ?? "",
    workStatus: profile.workStatus ?? "",
    headline: profile.headline,
    city: profile.city,
    location: profile.city,
    noticePeriod: profile.noticePeriod,
    availability: profile.noticePeriod,
    currentCtc: profile.currentCtc,
    expectedCtc: profile.expectedCtc,
    expectedSalary: profile.expectedCtc,
    summary: profile.summary,
    skills: profile.skills,
    experience,
    experienceJson: experience,
    certifications: profile.certifications,
  };
}

function readMetaString(meta: unknown, key: string): string {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return "";
  const val = (meta as Record<string, unknown>)[key];
  return typeof val === "string" ? val : "";
}

router.get(
  "/me",
  requireAuth,
  requireRole("CANDIDATE"),
  async (req: Request, res: Response) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: { id: true, email: true, fullName: true },
      });

      if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
      }

      const profile = await prisma.candidateProfile.upsert({
        where: { userId: user.id },
        update: {},
        create: {
          userId: user.id,
          headline: "Open to opportunities",
          skills: [],
          certifications: [],
        },
      });

      res.status(200).json({ profile: formatSelfProfile(user, profile) });
    } catch (err) {
      handleRouteError(res, err, "candidates/me-get");
    }
  },
);

router.patch(
  "/me",
  requireAuth,
  requireRole("CANDIDATE"),
  async (req: Request, res: Response) => {
    const parsed = updateCandidateMeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid profile payload",
      });
      return;
    }

    const data = parsed.data;
    const nextCity = data.city ?? data.location;
    const nextNotice = data.noticePeriod ?? data.availability;
    const nextExpectedCtc = data.expectedCtc ?? data.expectedSalary;
    const nextExperience = data.experience ?? data.experienceJson;

    try {
      const existingUser = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: { id: true, email: true, fullName: true },
      });
      if (!existingUser) {
        res.status(404).json({ error: "User not found" });
        return;
      }

      const result = await prisma.$transaction(async (tx) => {
        const updatedUser =
          data.fullName !== undefined
            ? await tx.user.update({
                where: { id: existingUser.id },
                data: { fullName: data.fullName.trim() },
                select: { id: true, email: true, fullName: true },
              })
            : existingUser;

        const cleanSkills = data.skills
          ?.map((s) => s.trim())
          .filter(Boolean);
        const cleanCerts = data.certifications
          ?.map((c) => c.trim())
          .filter(Boolean);

        const profile = await tx.candidateProfile.upsert({
          where: { userId: existingUser.id },
          create: {
            userId: existingUser.id,
            headline: data.headline?.trim() ?? "Open to opportunities",
            phone: data.phone?.trim() ?? "",
            workStatus: data.workStatus?.trim() ?? "",
            city: nextCity?.trim() ?? "Bengaluru",
            noticePeriod: nextNotice?.trim() ?? "30 days",
            currentCtc: data.currentCtc?.trim() ?? "",
            expectedCtc: nextExpectedCtc?.trim() ?? "",
            summary: data.summary?.trim() ?? "",
            skills: cleanSkills ?? [],
            experienceJson: nextExperience ?? [],
            certifications: cleanCerts ?? [],
          },
          update: {
            ...(data.headline !== undefined
              ? { headline: data.headline.trim() }
              : {}),
            ...(data.phone !== undefined ? { phone: data.phone.trim() } : {}),
            ...(data.workStatus !== undefined
              ? { workStatus: data.workStatus.trim() }
              : {}),
            ...(nextCity !== undefined ? { city: nextCity.trim() } : {}),
            ...(nextNotice !== undefined
              ? { noticePeriod: nextNotice.trim() }
              : {}),
            ...(data.currentCtc !== undefined
              ? { currentCtc: data.currentCtc.trim() }
              : {}),
            ...(nextExpectedCtc !== undefined
              ? { expectedCtc: nextExpectedCtc.trim() }
              : {}),
            ...(data.summary !== undefined
              ? { summary: data.summary.trim() }
              : {}),
            ...(cleanSkills !== undefined ? { skills: cleanSkills } : {}),
            ...(nextExperience !== undefined
              ? { experienceJson: nextExperience }
              : {}),
            ...(cleanCerts !== undefined
              ? { certifications: cleanCerts }
              : {}),
          },
        });

        return { user: updatedUser, profile };
      });

      res.status(200).json({
        profile: formatSelfProfile(result.user, result.profile),
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/me-update");
    }
  },
);

router.get(
  "/",
  requireAuth,
  requireRole(
    "RECRUITER",
    "HIRING_MANAGER",
    "INTERVIEWER",
    "COMPANY_ADMIN",
    "SUPER_ADMIN",
  ),
  async (req: Request, res: Response) => {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = req.user!.organizationId;
    if (!isSuperAdmin && !orgId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    try {
      const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50));
      const skip = (page - 1) * limit;
      const where = isSuperAdmin
        ? undefined
        : {
            applications: {
              some: { job: { organizationId: orgId! } },
            },
          };

      const [candidates, total] = await Promise.all([
        prisma.candidateProfile.findMany({
          where,
          include: {
            user: { select: { id: true, fullName: true, email: true } },
            resumes: {
              orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
              take: 1,
            },
            applications: {
              where: isSuperAdmin
                ? undefined
                : { job: { organizationId: orgId! } },
              orderBy: { updatedAt: "desc" },
              take: 5,
              include: { job: { select: { id: true, title: true } } },
            },
          },
          orderBy: { updatedAt: "desc" },
          skip,
          take: limit,
        }),
        prisma.candidateProfile.count({ where }),
      ]);

      res.status(200).json({ candidates, page, limit, total });
    } catch (err) {
      handleRouteError(res, err, "candidates/list");
    }
  },
);

router.post(
  "/",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = createCandidateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid candidate payload",
      });
      return;
    }

    const data = parsed.data;
    const fullName = (data.fullName || data.name || "").trim();
    if (!fullName) {
      res.status(400).json({ error: "Candidate name is required" });
      return;
    }

    const normalizedEmail = data.email.toLowerCase().trim();

    try {
      const existingUser = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        include: {
          candidateProfile: {
            include: {
              user: { select: { id: true, fullName: true, email: true } },
            },
          },
        },
      });

      if (existingUser) {
        if (existingUser.role !== "CANDIDATE") {
          res.status(409).json({
            error:
              "An account with this email already exists with a non-candidate role",
          });
          return;
        }
        if (existingUser.candidateProfile) {
          res.status(200).json({ candidate: existingUser.candidateProfile });
          return;
        }
      }

      const randomPassword = crypto.randomBytes(24).toString("hex");
      const passwordHash = await bcrypt.hash(randomPassword, 10);

      const candidate = await prisma.$transaction(async (tx) => {
        const user =
          existingUser ??
          (await tx.user.create({
            data: {
              email: normalizedEmail,
              passwordHash,
              fullName,
              role: "CANDIDATE",
            },
          }));

        return tx.candidateProfile.create({
          data: {
            userId: user.id,
            headline:
              data.headline?.trim() ||
              data.role?.trim() ||
              "Open to opportunities",
            phone: data.phone?.trim() || "",
            city: data.city?.trim() || "Bengaluru",
            noticePeriod:
              data.noticePeriod?.trim() || data.notice?.trim() || "30 days",
            currentCtc: data.currentCtc?.trim() || "",
            expectedCtc: data.expectedCtc?.trim() || "",
            summary: data.summary?.trim() || "",
            skills: data.skills ?? [],
            experienceJson: data.exp?.trim()
              ? [
                  {
                    company: "",
                    role: data.role?.trim() || "Experience",
                    period: data.exp.trim(),
                    impact: "",
                  },
                ]
              : [],
            certifications: [],
          },
          include: {
            user: { select: { id: true, fullName: true, email: true } },
          },
        });
      });

      res.status(201).json({ candidate });
    } catch (err) {
      handleRouteError(res, err, "candidates/create");
    }
  },
);

router.patch(
  "/:id/stage",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = updateStageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid stage payload",
      });
      return;
    }

    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = req.user!.organizationId;
    if (!isSuperAdmin && !orgId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const candidateId = String(req.params.id);
    const stage = parsed.data.stage.trim();

    try {
      const targetApplication = parsed.data.applicationId
        ? await prisma.application.findUnique({
            where: { id: parsed.data.applicationId },
            include: { job: { select: { organizationId: true } } },
          })
        : await prisma.application.findFirst({
            where: {
              candidateId,
              ...(isSuperAdmin ? {} : { job: { organizationId: orgId! } }),
            },
            include: { job: { select: { organizationId: true } } },
            orderBy: { updatedAt: "desc" },
          });

      if (!targetApplication || targetApplication.candidateId !== candidateId) {
        res.status(404).json({
          error: "Application not found for this candidate in your organization",
        });
        return;
      }

      if (!isSuperAdmin && targetApplication.job.organizationId !== orgId) {
        res.status(403).json({
          error: "You do not have permission to modify this candidate's application",
        });
        return;
      }

      const updated = await prisma.application.update({
        where: { id: targetApplication.id },
        data: { stage },
      });

      res.status(200).json({
        ok: true,
        candidateId,
        stage: updated.stage,
        updatedApplication: updated,
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/update-stage");
    }
  },
);

router.post(
  "/:id/notes",
  requireAuth,
  requireRole(
    "RECRUITER",
    "HIRING_MANAGER",
    "INTERVIEWER",
    "COMPANY_ADMIN",
    "SUPER_ADMIN",
  ),
  async (req: Request, res: Response) => {
    const parsed = addNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid note payload",
      });
      return;
    }

    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = req.user!.organizationId;
    if (!isSuperAdmin && !orgId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const candidateId = String(req.params.id);
    const noteText = parsed.data.note.trim();

    try {
      const targetApplication = parsed.data.applicationId
        ? await prisma.application.findUnique({
            where: { id: parsed.data.applicationId },
            include: { job: { select: { organizationId: true } } },
          })
        : await prisma.application.findFirst({
            where: {
              candidateId,
              ...(isSuperAdmin ? {} : { job: { organizationId: orgId! } }),
            },
            include: { job: { select: { organizationId: true } } },
            orderBy: { updatedAt: "desc" },
          });

      if (!targetApplication || targetApplication.candidateId !== candidateId) {
        res.status(404).json({
          error: "Application not found for this candidate in your organization",
        });
        return;
      }

      if (!isSuperAdmin && targetApplication.job.organizationId !== orgId) {
        res.status(403).json({
          error: "You do not have permission to add notes to this candidate",
        });
        return;
      }

      const nextNotes = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT id FROM "Application" WHERE id = ${targetApplication.id} FOR UPDATE`;
        const fresh = await tx.application.findUniqueOrThrow({
          where: { id: targetApplication.id },
          select: { notesJson: true },
        });
        const existingNotes = Array.isArray(fresh.notesJson)
          ? fresh.notesJson
          : [];
        const noteEntry = {
          id: crypto.randomUUID(),
          text: noteText,
          authorId: req.user!.id,
          authorName: req.user!.fullName,
          authorRole: req.user!.role,
          createdAt: new Date().toISOString(),
        };
        const updatedNotes = [noteEntry, ...existingNotes];

        await tx.application.update({
          where: { id: targetApplication.id },
          data: { notesJson: updatedNotes },
        });

        return updatedNotes;
      });

      res.status(201).json({
        ok: true,
        candidateId,
        notes: nextNotes,
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/add-note");
    }
  },
);

router.post(
  "/search-rag",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const q = typeof req.body?.query === "string" ? req.body.query.trim() : "";
    const limit = Number(req.body?.limit || 20);
    try {
      const results = await searchCandidatesRAG({
        query: q,
        organizationId: req.user!.organizationId,
        isSuperAdmin: req.user!.role === "SUPER_ADMIN",
        limit,
      });
      res.status(200).json({ results });
    } catch (err) {
      handleRouteError(res, err, "candidates/search-rag");
    }
  },
);

router.post(
  "/:id/generate-questions",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const candidateId = String(req.params.id);
    try {
      const candidate = await prisma.candidateProfile.findUnique({
        where: { id: candidateId },
        include: { user: { select: { fullName: true, email: true } } },
      });
      if (!candidate) {
        res.status(404).json({ error: "Candidate not found" });
        return;
      }
      if (req.user!.role !== "SUPER_ADMIN") {
        const hasApp = await prisma.application.findFirst({
          where: { candidateId, job: { organizationId: req.user!.organizationId! } },
          select: { id: true },
        });
        if (!hasApp) {
          res.status(403).json({ error: "You do not have permission to generate questions for this candidate" });
          return;
        }
      }

      const settings = await getEffectiveAISettings(req.user!.organizationId);
      const qa = await generateCandidateQA(
        {
          fullName: candidate.user.fullName,
          headline: candidate.headline,
          city: candidate.city,
          noticePeriod: candidate.noticePeriod,
          summary: candidate.summary,
          skills: candidate.skills,
          experienceJson: candidate.experienceJson,
        },
        settings,
      );

      await prisma.candidateProfile.update({
        where: { id: candidateId },
        data: {
          hrQuestionsJson: qa.hrQuestions as unknown as object,
          technicalQuestionsJson: qa.technicalQuestions as unknown as object,
        },
      });

      res.status(200).json({
        hrQuestions: qa.hrQuestions,
        technicalQuestions: qa.technicalQuestions,
        provider: qa.provider,
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/generate-questions");
    }
  },
);

export default router;
