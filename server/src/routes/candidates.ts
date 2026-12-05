import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import prisma from "../lib/prisma";
import { handleRouteError, resolveActorId } from "../lib/routeHelpers";
import { isAllowedStage, TERMINAL_STAGES } from "../lib/stages";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  callAIProvider,
  generateCandidateQA,
  getEffectiveAISettings,
} from "../services/aiProvider";
import { scoreCandidateForJob } from "../services/intelligenceEngine";
import { compressCandidateProfile } from "../services/ollamaOptimizer";
import { searchCandidatesRAG, findSimilarCandidates } from "../services/ragSearch";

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
  note: z.string().min(1, "Note text is required").max(5000, "Note is too long"),
  applicationId: z.string().optional(),
});

class NoOpeningsError extends Error {
  constructor() {
    super("This requisition has no remaining openings");
    this.name = "NoOpeningsError";
  }
}

const HIRED_STAGES = new Set(["Hired", "Joined"]);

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

      // A read must not create a row (or a fabricated headline) as a side
      // effect (#19). New candidates see a blank, unsaved profile instead.
      const existing = await prisma.candidateProfile.findUnique({
        where: { userId: user.id },
      });
      const profile = existing ?? {
        id: "",
        headline: "",
        phone: "",
        workStatus: "",
        city: "",
        noticePeriod: "",
        currentCtc: "",
        expectedCtc: "",
        summary: "",
        skills: [],
        experienceJson: [],
        certifications: [],
      };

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
            headline: data.headline?.trim() ?? "",
            phone: data.phone?.trim() ?? "",
            workStatus: data.workStatus?.trim() ?? "",
            city: nextCity?.trim() ?? "",
            noticePeriod: nextNotice?.trim() ?? "",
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

        // Skills drive the match score, so stored applications must be
        // rescored when the candidate edits them. Use the same weighted
        // scorer as the rest of the pipeline: the old skills-only score
        // replaced the real one and left aiDecision/scoreBreakdown stale.
        if (cleanSkills !== undefined) {
          const applications = await tx.application.findMany({
            where: { candidateId: profile.id },
            include: { job: true },
          });
          for (const application of applications) {
            const orgConfig = await tx.algorithmConfig.findFirst({
              where: { organizationId: application.job.organizationId },
            });
            const orgHistoryCount = await tx.application.count({
              where: {
                stage: { in: ["Hired", "Joined"] },
                job: { organizationId: application.job.organizationId },
              },
            });
            const breakdown = scoreCandidateForJob(
              profile,
              application.job,
              orgConfig,
              [],
              orgHistoryCount,
            );
            await tx.application.update({
              where: { id: application.id },
              data: {
                matchScore: breakdown.score,
                aiDecision: breakdown.aiDecision,
                scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue,
              },
            });
          }
        }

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
            OR: [
              {
                applications: {
                  some: { job: { organizationId: orgId! } },
                },
              },
              {
                messageThreads: {
                  some: { organizationId: orgId! },
                },
              },
            ],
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
          const callerOrgId = req.user!.organizationId;
          const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
          if (!isSuperAdmin && callerOrgId) {
            const [hasApp, hasThread] = await Promise.all([
              prisma.application.findFirst({
                where: {
                  candidateId: existingUser.candidateProfile.id,
                  job: { organizationId: callerOrgId },
                },
                select: { id: true },
              }),
              prisma.messageThread.findUnique({
                where: {
                  candidateId_organizationId: {
                    candidateId: existingUser.candidateProfile.id,
                    organizationId: callerOrgId,
                  },
                },
                select: { id: true },
              }),
            ]);
            if (!hasApp && !hasThread) {
              res.status(409).json({
                error: "A candidate account with this email already exists",
              });
              return;
            }
          }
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

        const createdProfile = await tx.candidateProfile.create({
          data: {
            userId: user.id,
            // Untouched fields stay empty: no invented headline, city, or
            // notice period.
            headline: data.headline?.trim() || data.role?.trim() || "",
            phone: data.phone?.trim() || "",
            city: data.city?.trim() || "",
            noticePeriod: data.noticePeriod?.trim() || data.notice?.trim() || "",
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

        // Link newly added candidate to the caller's organization talent pool
        // so GET /api/candidates returns them immediately after creation.
        if (req.user!.organizationId) {
          await tx.messageThread.upsert({
            where: {
              candidateId_organizationId: {
                candidateId: createdProfile.id,
                organizationId: req.user!.organizationId,
              },
            },
            update: {},
            create: {
              candidateId: createdProfile.id,
              organizationId: req.user!.organizationId,
              channel: "Talent Pool",
            },
          });
        }

        return createdProfile;
      });

      // The account was created with a random password nobody knows yet.
      // Return it once so the recruiter can share an invite instead of
      // handing out an account that can never be signed into.
      res.status(201).json({
        candidate,
        temporaryPassword: existingUser ? undefined : randomPassword,
        note: existingUser
          ? undefined
          : "Share this one-time password with the candidate and ask them to change it after signing in.",
      });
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

    // This endpoint used to accept any string and skip the pipeline guard that
    // /api/applications enforces (#22).
    if (!isAllowedStage(stage)) {
      res.status(400).json({ error: "Unknown application stage" });
      return;
    }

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

      if (
        !isSuperAdmin &&
        TERMINAL_STAGES.has(targetApplication.stage) &&
        targetApplication.stage !== stage
      ) {
        res.status(400).json({
          error: `Cannot move application out of terminal stage "${targetApplication.stage}"`,
        });
        return;
      }

      const actorId = await resolveActorId(req.user);
      const updated = await prisma.$transaction(async (tx) => {
        const record = await tx.application.update({
          where: { id: targetApplication.id },
          data: { stage },
        });

        // Hiring through the CRM must consume a requisition seat exactly like
        // the pipeline endpoint does; otherwise the two paths disagree.
        const wasHired = HIRED_STAGES.has(targetApplication.stage);
        const isHired = HIRED_STAGES.has(stage);
        if (wasHired !== isHired) {
          const job = await tx.job.findUnique({
            where: { id: record.jobId },
            select: { openings: true, title: true },
          });
          if (job) {
            if (isHired && job.openings <= 0) {
              throw new NoOpeningsError();
            }
            const remaining = isHired ? job.openings - 1 : job.openings + 1;
            await tx.job.update({
              where: { id: record.jobId },
              data: {
                openings: remaining,
                ...(isHired && remaining === 0
                  ? { status: "CLOSED" }
                  : !isHired && job.openings === 0
                    ? { status: "ACTIVE" }
                    : {}),
              },
            });
            await tx.auditLog.create({
              data: {
                actorId,
                action: "JOB_OPENINGS_UPDATED",
                targetType: "Job",
                targetId: record.jobId,
                metadata: {
                  title: job.title,
                  openings: remaining,
                  reason: isHired ? "CANDIDATE_HIRED" : "HIRE_REVERTED",
                  applicationId: record.id,
                  actorEmail: req.user?.email ?? null,
                },
              },
            });
          }
        }

        await tx.auditLog.create({
          data: {
            actorId,
            action: "APPLICATION_STAGE_UPDATED",
            targetType: "Application",
            targetId: record.id,
            metadata: {
              stage: record.stage,
              previousStage: targetApplication.stage,
              actorEmail: req.user?.email ?? null,
            },
          },
        });

        return record;
      });

      res.status(200).json({
        ok: true,
        candidateId,
        stage: updated.stage,
        updatedApplication: updated,
      });
    } catch (err) {
      if (err instanceof NoOpeningsError) {
        res.status(400).json({ error: err.message });
        return;
      }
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
    if (q.length < 2) {
      res.status(400).json({ error: "Search query is too short" });
      return;
    }
    const requested = Number(req.body?.limit ?? 20);
    const limit = Number.isFinite(requested)
      ? Math.min(50, Math.max(1, Math.trunc(requested)))
      : 20;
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

      if (qa.hrQuestions.length === 0 && qa.technicalQuestions.length === 0) {
        // Never present canned questions as AI output (#41).
        res.status(503).json({
          error:
            "No AI provider produced interview questions. Connect a provider in Settings → AI Provider and try again.",
        });
        return;
      }

      // Keep previous sets in parsedMetaJson so regenerating no longer destroys
      // the questions a panel was already using (#51).
      const freshProfile = await prisma.candidateProfile.findUnique({
        where: { id: candidateId },
        select: { hrQuestionsJson: true, technicalQuestionsJson: true, parsedMetaJson: true },
      });
      const meta =
        freshProfile?.parsedMetaJson &&
        typeof freshProfile.parsedMetaJson === "object" &&
        !Array.isArray(freshProfile.parsedMetaJson)
          ? (freshProfile.parsedMetaJson as Record<string, unknown>)
          : {};
      const history = Array.isArray(meta.questionHistory)
        ? (meta.questionHistory as unknown[])
        : [];
      const nextHistory = [
        {
          generatedAt: new Date().toISOString(),
          provider: qa.provider,
          hrQuestions: freshProfile?.hrQuestionsJson ?? [],
          technicalQuestions: freshProfile?.technicalQuestionsJson ?? [],
        },
        ...history,
      ].slice(0, 5);

      await prisma.candidateProfile.update({
        where: { id: candidateId },
        data: {
          hrQuestionsJson: qa.hrQuestions as unknown as object,
          technicalQuestionsJson: qa.technicalQuestions as unknown as object,
          parsedMetaJson: { ...meta, questionHistory: nextHistory } as unknown as object,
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

function extractJsonFromText(raw: string): Record<string, unknown> | null {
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
  "/:id/generate-jd-questions",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const candidateId = String(req.params.id);
    const bodySchema = z.object({
      jobId: z.string().optional(),
      jobDescription: z.string().max(12000).optional(),
    });
    const parsedBody = bodySchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      res.status(400).json({
        error: parsedBody.error.issues[0]?.message || "Invalid payload",
      });
      return;
    }

    const { jobId, jobDescription } = parsedBody.data;
    if (!jobId && !jobDescription?.trim()) {
      res.status(400).json({
        error: "Either jobId or jobDescription is required",
      });
      return;
    }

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
          res.status(403).json({
            error: "You do not have permission to generate questions for this candidate",
          });
          return;
        }
      }

      let jdContext = jobDescription?.trim() || "";
      let resolvedJobTitle = "";
      if (jobId) {
        const job = await prisma.job.findUnique({
          where: { id: jobId },
          select: {
            id: true,
            organizationId: true,
            title: true,
            department: true,
            experience: true,
            skills: true,
            description: true,
          },
        });
        if (!job) {
          res.status(404).json({ error: "Job not found" });
          return;
        }
        if (
          req.user!.role !== "SUPER_ADMIN" &&
          job.organizationId !== req.user!.organizationId
        ) {
          res.status(403).json({ error: "You do not have permission to access this job" });
          return;
        }
        resolvedJobTitle = job.title;
        jdContext = [
          `Title: ${job.title}`,
          job.department ? `Department: ${job.department}` : "",
          job.experience ? `Experience: ${job.experience}` : "",
          job.skills.length ? `Required Skills: ${job.skills.join(", ")}` : "",
          job.description ? `Description:\n${job.description}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      }

      const settings = await getEffectiveAISettings(req.user!.organizationId);
      const compressed = compressCandidateProfile({
        fullName: candidate.user.fullName,
        headline: candidate.headline,
        city: candidate.city,
        noticePeriod: candidate.noticePeriod,
        summary: candidate.summary,
        skills: candidate.skills,
        experienceJson: candidate.experienceJson,
      });

      const aiRes = await callAIProvider(
        `Generate 4 JD-specific HR interview questions+answers and 4 JD-specific Technical interview questions+answers tailored to this candidate for the target job.\nReturn strict JSON: {"hrQuestions":[{"question":string,"answer":string}],"technicalQuestions":[{"question":string,"answer":string}]}\n\nTARGET JOB:\n${jdContext.slice(0, 5000)}\n\nCANDIDATE:\n${JSON.stringify(compressed)}`,
        "You are a senior hiring panelist. Return valid JSON only with concise, job-specific and candidate-specific questions and strong expected answers.",
        settings,
      );

      const parsedJson = aiRes.text ? extractJsonFromText(aiRes.text) : null;
      const norm = (arr: unknown) =>
        Array.isArray(arr)
          ? arr
              .filter((x) => x && typeof x === "object")
              .map((x) => {
                const r = x as Record<string, unknown>;
                return {
                  question: String(r.question || "").trim(),
                  answer: String(r.answer || "").trim(),
                };
              })
              .filter((x) => x.question && x.answer)
              .slice(0, 4)
          : [];

      const hrQuestions = parsedJson ? norm(parsedJson.hrQuestions) : [];
      const technicalQuestions = parsedJson ? norm(parsedJson.technicalQuestions) : [];

      if (hrQuestions.length === 0 && technicalQuestions.length === 0) {
        res.status(503).json({
          error:
            aiRes.error ||
            "No AI provider produced JD-specific interview questions. Connect a provider in Settings -> AI Provider and try again.",
          attempted: aiRes.attempted ?? [],
        });
        return;
      }

      res.status(200).json({
        hrQuestions,
        technicalQuestions,
        provider: aiRes.provider,
        jobId: jobId ?? null,
        jobTitle: resolvedJobTitle || undefined,
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/generate-jd-questions");
    }
  },
);

router.get(
  "/:id/similar",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const candidateId = String(req.params.id);
    const limit = Math.min(20, Math.max(1, Number.parseInt(String(req.query.limit ?? "5"), 10) || 5));
    try {
      const similar = await findSimilarCandidates(
        candidateId,
        req.user!.organizationId,
        req.user!.role === "SUPER_ADMIN",
        limit,
      );
      res.status(200).json({ candidateId, similar });
    } catch (err) {
      handleRouteError(res, err, "candidates/similar");
    }
  },
);

export default router;
