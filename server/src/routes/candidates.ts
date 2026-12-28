import {
  decodeSearchCursor,
  findCandidateSearchPage,
  parseExperienceYears,
  parseSalaryLacs,
  type CandidateSearchSort,
} from "../lib/postgresKeywordSearch";
import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import prisma, { prismaRead } from "../lib/prisma";
import { enqueueOutboxEvent } from "../lib/outboxWorker";
import { isOpenSearchConfigured, searchOpenSearch } from "../services/openSearchService";
import { isQdrantConfigured } from "../services/qdrantService";
import { ensureCandidateProfileId, handleRouteError, resolveActorId, resolveCandidateProfileId } from "../lib/routeHelpers";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import { isAllowedStage, isPermittedTerminalTransition } from "../lib/stages";
import {
  applyApplicationStageTransition,
  NoOpeningsError as SharedNoOpeningsError,
} from "../lib/stageTransitions";
import { notifyUser } from "../services/notificationService";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  callAIProvider,
  generateCandidateQA,
  getEffectiveAISettings,
} from "../services/aiProvider";
import { scoreCandidateForJob } from "../services/intelligenceEngine";
import { evaluateCandidateAts } from "../services/atsScoring";
import { type CandidatePrivacyPrefs } from "../lib/privacy";
import { compressCandidateProfile } from "../services/ollamaOptimizer";
import { searchCandidatesRAG, findSimilarCandidates } from "../services/ragSearch";
import { compileCandidateKeywordQuery, validateBooleanParentheses } from "../lib/candidateSearchQuery";

const router = Router();

const experienceItemSchema = z.object({
  company: z.string().max(120),
  role: z.string().max(120),
  period: z.string().max(80),
  impact: z.string().max(1000),
});

const updateCandidateMeSchema = z.object({
  fullName: z.string().trim().min(1, "Full name cannot be empty").max(120).optional(),
  email: z.string().trim().email("Enter a valid email address").max(254).optional(),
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
  fullName: z.string().trim().max(120).optional(),
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email("Valid email is required").max(254),
  role: z.string().trim().max(160).optional(),
  headline: z.string().trim().max(200).optional(),
  city: z.string().trim().max(100).optional(),
  noticePeriod: z.string().trim().max(80).optional(),
  notice: z.string().trim().max(80).optional(),
  currentCtc: z.string().trim().max(80).optional(),
  expectedCtc: z.string().trim().max(80).optional(),
  summary: z.string().max(4000).optional(),
  phone: z.string().trim().max(40).optional(),
  exp: z.string().trim().max(80).optional(),
  jobId: z.string().trim().max(100).optional(),
  skills: z.array(z.string().trim().max(80)).max(50).optional(),
});

const updateStageSchema = z.object({
  stage: z.string().min(1, "Stage is required").max(80),
  applicationId: z.string().max(100).optional(),
});

const addNoteSchema = z.object({
  note: z.string().trim().min(1, "Note text is required").max(5000, "Note is too long"),
  applicationId: z.string().max(100).optional(),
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

function parseNoticePeriodDays(raw: string): number | null {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return null;
  if (s.includes("immediate") || s.includes("serving")) return 0;
  const monthMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:months?|mos?\b)/i);
  if (monthMatch) return Math.round(Number(monthMatch[1]) * 30);
  const weekMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:weeks?|wks?\b)/i);
  if (weekMatch) return Math.round(Number(weekMatch[1]) * 7);
  const dayMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:days?|d\b)/i);
  if (dayMatch) return Math.round(Number(dayMatch[1]));
  const bare = Number(s);
  return Number.isFinite(bare) && bare >= 0 && bare <= 365 ? Math.round(bare) : null;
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

      const normalizedEmail = data.email?.toLowerCase().trim();
      if (normalizedEmail && normalizedEmail !== existingUser.email.toLowerCase()) {
        res.status(403).json({
          error: "Email changes require verification and cannot be made directly from profile update.",
        });
        return;
      }

      const result = await prisma.$transaction(async (tx) => {
        const userUpdates: { fullName?: string } = {};
        if (data.fullName !== undefined) userUpdates.fullName = data.fullName.trim();
        const updatedUser =
          Object.keys(userUpdates).length > 0
            ? await tx.user.update({
                where: { id: existingUser.id },
                data: userUpdates,
                select: { id: true, email: true, fullName: true },
              })
            : existingUser;

        const cleanSkills = data.skills
          ?.map((s) => s.trim())
          .filter(Boolean);
        const cleanCerts = data.certifications
          ?.map((c) => c.trim())
          .filter(Boolean);

        const existingProfile = await tx.candidateProfile.findUnique({
          where: { userId: existingUser.id },
          select: {
            headline: true,
            summary: true,
            experienceJson: true,
            expectedCtc: true,
            noticePeriod: true,
          },
        });
        const effHeadline = data.headline !== undefined ? data.headline.trim() : existingProfile?.headline ?? "";
        const effSummary = data.summary !== undefined ? data.summary.trim() : existingProfile?.summary ?? "";
        const effExperience = nextExperience !== undefined ? nextExperience : existingProfile?.experienceJson ?? [];
        const effExpectedCtc = nextExpectedCtc !== undefined ? nextExpectedCtc.trim() : existingProfile?.expectedCtc ?? "";
        const effNotice = nextNotice !== undefined ? nextNotice.trim() : existingProfile?.noticePeriod ?? "";

        const derivedFields: {
          experienceYears?: number | null;
          expectedCtcLakhs?: number | null;
          noticePeriodDays?: number | null;
        } = {};
        if (
          !existingProfile ||
          data.headline !== undefined ||
          data.summary !== undefined ||
          nextExperience !== undefined
        ) {
          derivedFields.experienceYears = parseExperienceYears(effHeadline, effSummary, effExperience);
        }
        if (!existingProfile || nextExpectedCtc !== undefined) {
          derivedFields.expectedCtcLakhs = parseSalaryLacs(effExpectedCtc);
        }
        if (!existingProfile || nextNotice !== undefined) {
          derivedFields.noticePeriodDays = parseNoticePeriodDays(effNotice);
        }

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
            ...derivedFields,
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
            ...derivedFields,
          },
        });

        // Skills drive the match score, so stored applications must be
        // rescored when the candidate edits them. Use the same weighted
        // scorer as the rest of the pipeline: the old skills-only score
        // replaced the real one and left aiDecision/scoreBreakdown stale.
        if (cleanSkills !== undefined) {
          const applications = await tx.application.findMany({
            where: {
              candidateId: profile.id,
              stage: { notIn: ["Rejected", "Withdrawn", "Hired", "Joined"] },
            },
            take: 200,
            include: {
              job: true,
              interviews: {
                include: {
                  feedbacks: {
                    select: {
                      technicalScore: true,
                      problemSolvingScore: true,
                      communicationScore: true,
                      cultureScore: true,
                      recommendation: true,
                    },
                  },
                },
              },
            },
          });
          const uniqueOrgIds = Array.from(
            new Set(applications.map((a) => a.job.organizationId)),
          );
          const [configs, hireCounts, resumeChunks] = await Promise.all([
            uniqueOrgIds.length > 0
              ? tx.algorithmConfig.findMany({
                  where: { organizationId: { in: uniqueOrgIds } },
                  take: uniqueOrgIds.length,
                })
              : Promise.resolve([]),
            Promise.all(
              uniqueOrgIds.map(async (orgId) => [
                orgId,
                await tx.application.count({
                  where: {
                    stage: { in: ["Hired", "Joined"] },
                    job: { organizationId: orgId },
                  },
                }),
              ] as const),
            ),
            tx.resumeChunk.findMany({
              where: { candidateId: profile.id },
              select: { section: true, text: true, embedding: true },
              take: 20,
            }),
          ]);
          const configByOrg = new Map(configs.map((c) => [c.organizationId, c]));
          const countByOrg = new Map(hireCounts);
          const profileWithChunks = { ...profile, resumeChunks };
          for (const application of applications) {
            const orgConfig = configByOrg.get(application.job.organizationId) ?? null;
            const orgHistoryCount = countByOrg.get(application.job.organizationId) ?? 0;
            const feedbacks = application.interviews.flatMap((iv) => iv.feedbacks);
            const breakdown = scoreCandidateForJob(
              profileWithChunks,
              application.job,
              orgConfig,
              feedbacks,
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

        if (isOpenSearchConfigured() || isQdrantConfigured()) {
          await enqueueOutboxEvent(tx, "candidate.indexed", {
            candidateId: profile.id,
            reason: "profile_updated",
          });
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

const PREMIUM_INSTITUTE_RE = /\b(iit|nit|iiit|bits|iim|stanford|mit|oxford)\b/i;

interface SearchCardAssessmentRow {
  id: string;
  status: string;
  score: number | null;
  submittedAt: Date | null;
  assessment: {
    id: string;
    title: string;
    type: string;
    passingScore: number;
  } | null;
}

interface SearchCardCandidateRow {
  id: string;
  headline: string;
  phone: string;
  city: string;
  summary: string;
  skills: string[];
  experienceJson: Prisma.JsonValue;
  parsedMetaJson: Prisma.JsonValue;
  resumeText: string;
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
  createdAt: Date;
  updatedAt: Date;
  user: { fullName: string; email: string };
  assessments?: SearchCardAssessmentRow[];
}

interface SearchCardResumeRow {
  id: string;
  title: string;
  fileName: string;
  targetRole: string;
  atsScore: number | null;
  primarySkills: string[];
}

interface SearchCardOrgAppRow {
  stage: string;
  matchScore: number | null;
  job?: { title: string };
}

function buildSearchCardSummary(
  c: SearchCardCandidateRow,
  defResume: SearchCardResumeRow | null,
  orgApp: SearchCardOrgAppRow | null,
  isInterviewer = false,
) {
  const allSkills: string[] =
    Array.isArray(c.skills) && c.skills.length > 0
      ? c.skills
      : Array.isArray(defResume?.primarySkills)
        ? defResume.primarySkills
        : [];
  const expArr = Array.isArray(c.experienceJson) ? c.experienceJson : [];
  let currentRole = c.headline || defResume?.targetRole || "Candidate";
  if (expArr.length > 0 && expArr[0] && typeof expArr[0] === "object") {
    const first = expArr[0] as Record<string, unknown>;
    const role = String(first.role || first.title || "").trim();
    const company = String(first.company || "").trim();
    if (role && company) currentRole = `${role} at ${company}`;
    else if (role) currentRole = role;
  }
  const expYears = parseExperienceYears(c.headline || "", c.summary || "", c.experienceJson);
  const yearsLabel = expYears !== null ? `${expYears}y` : "N/A";
  const eduArr = Array.isArray((c.parsedMetaJson as Record<string, unknown> | null)?.education)
    ? ((c.parsedMetaJson as Record<string, unknown>).education as unknown[])
    : [];
  const eduText = eduArr
    .map((e) => (e && typeof e === "object" ? Object.values(e as Record<string, unknown>).join(" ") : ""))
    .join(" ");
  const hasPremiumInstitute = PREMIUM_INSTITUTE_RE.test(`${eduText} ${c.summary || ""}`);
  const rawSummary = String(c.summary || "").replace(/\s+/g, " ").trim();
  const briefSummary = rawSummary.length > 220 ? `${rawSummary.slice(0, 217)}…` : rawSummary;
  const completedAssessments = Array.isArray(c.assessments) ? c.assessments : [];
  const assessmentEvidence = completedAssessments.map((a) => ({
    submissionId: a.id,
    assessmentId: a.assessment?.id ?? null,
    title: a.assessment?.title ?? "Assessment",
    type: a.assessment?.type ?? "MCQ",
    status: a.status,
    score: a.score ?? null,
    passed:
      typeof a.score === "number" && typeof a.assessment?.passingScore === "number"
        ? a.score >= a.assessment.passingScore
        : null,
    submittedAt: a.submittedAt ?? null,
  }));

  return {
    id: c.id,
    fullName: c.user.fullName,
    ...(isInterviewer ? {} : { email: c.user.email, phone: c.phone || "" }),
    headline: c.headline || defResume?.targetRole || "Candidate",
    currentRole,
    yearsLabel,
    city: c.city || "",
    noticePeriod: c.noticePeriod || "",
    ...(isInterviewer ? {} : { currentCtc: c.currentCtc || "", expectedCtc: c.expectedCtc || "" }),
    summary: briefSummary,
    skills: allSkills.slice(0, 5),
    skillsCount: allSkills.length,
    hasPremiumInstitute,
    defaultResumeId: defResume?.id ?? null,
    defaultResumeTitle: defResume?.title ?? null,
    defaultResumeFileName: defResume?.fileName ?? null,
    atsScore: defResume?.atsScore ?? null,
    hasResume: Boolean(defResume || c.resumeText),
    assessmentBacked: assessmentEvidence.length > 0,
    assessmentCount: assessmentEvidence.length,
    assessmentEvidence,
    stage: orgApp?.stage ?? "Open Pool",
    matchScore: orgApp?.matchScore ?? defResume?.atsScore ?? null,
    scoreBasis:
      orgApp?.matchScore != null && orgApp.job?.title
        ? `Application match for ${orgApp.job.title}`
        : defResume?.atsScore != null
          ? "Résumé ATS score"
          : "Score unavailable",
    inOrgPipeline: Boolean(orgApp),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

async function readSearchCards(db: Prisma.TransactionClient, ids: string[], orgId: string | null | undefined,
  isSuperAdmin: boolean, orgName?: string, isInterviewer = false) {
  if (!ids.length) return [];
  const rows = await db.candidateProfile.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, headline: true, phone: true, city: true, summary: true, skills: true,
      experienceJson: true, parsedMetaJson: true, resumeText: true, privacyJson: true,
      currentCtc: true, expectedCtc: true, noticePeriod: true, createdAt: true, updatedAt: true,
      user: { select: { id: true, fullName: true, email: true } },
      resumes: {
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
        take: 1,
        select: {
          id: true,
          title: true,
          fileName: true,
          targetRole: true,
          atsScore: true,
          primarySkills: true,
          updatedAt: true,
        },
      },
      assessments: {
        where: {
          AND: [
            {
              OR: [
                { status: { in: ["SUBMITTED", "GRADED", "COMPLETED", "REVIEWED"] } },
                { submittedAt: { not: null } },
              ],
            },
            ...(isSuperAdmin || !orgId
              ? []
              : [
                  {
                    OR: [
                      { assessment: { organizationId: orgId } },
                      { sharedResult: true },
                    ],
                  },
                ]),
          ],
        },
        orderBy: [{ submittedAt: "desc" }, { updatedAt: "desc" }],
        take: 5,
        select: {
          id: true,
          status: true,
          score: true,
          submittedAt: true,
          assessment: {
            select: {
              id: true,
              title: true,
              type: true,
              passingScore: true,
            },
          },
        },
      },
      applications: orgId
        ? {
            where: { job: { organizationId: orgId } },
            orderBy: { updatedAt: "desc" },
            take: 1,
            select: { stage: true, matchScore: true, job: { select: { title: true } } },
          }
        : false,
    },
  });
  const byId = new Map(rows.map(row => [row.id, row]));
  return ids.flatMap(id => {
    const row = byId.get(id);
    if (!row) return [];
    const app = row.applications?.[0] ?? null;
    if (!isSuperAdmin && !app && !isCandidateDiscoverableToOrg(row.privacyJson, orgName, { requireDirectView: true })) return [];
    return [buildSearchCardSummary(row, row.resumes[0] ?? null, app, isInterviewer)];
  });
}

router.get(
  "/search",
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
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
      const booleanMode = req.query.booleanMode === "1";
      const mandatory = req.query.mandatory !== "0";
      const searchIn = typeof req.query.searchIn === "string" ? req.query.searchIn : "entire_resume";
      const exclude = typeof req.query.exclude === "string" ? req.query.exclude.trim() : "";
      const itSkillsRaw = typeof req.query.itSkills === "string" ? req.query.itSkills.trim() : "";
      const skill = typeof req.query.skill === "string" ? req.query.skill.trim() : "";
      const exactSkill = req.query.exactSkill === "1";
      const refineKeyword = typeof req.query.refineKeyword === "string" ? req.query.refineKeyword.trim() : "";
      const sortByRaw = typeof req.query.sortBy === "string" ? req.query.sortBy.trim().toLowerCase() : "relevance";
      const sortBy: CandidateSearchSort =
        sortByRaw === "active" || sortByRaw === "modified" ? sortByRaw : "relevance";
      const cursorRaw = typeof req.query.cursor === "string" ? req.query.cursor.trim() : undefined;
      const parsedCursor = decodeSearchCursor(cursorRaw);
      const location = typeof req.query.location === "string" ? req.query.location.trim() : "";
      const includeRelocate = req.query.includeRelocate === "1";
      const excludeLocation = typeof req.query.excludeLocation === "string" ? req.query.excludeLocation.trim() : "";
      // S-028: Validate numeric search filters for finiteness.
      const parseFiniteParam = (raw: unknown): number | null => {
        if (raw === undefined || raw === "") return null;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : null;
      };
      const minExp = parseFiniteParam(req.query.minExp);
      const maxExp = parseFiniteParam(req.query.maxExp);
      const minSalary = parseFiniteParam(req.query.minSalary);
      const maxSalary = parseFiniteParam(req.query.maxSalary);
      const includeNoSalary = req.query.includeNoSalary !== "0";
      const company = typeof req.query.company === "string" ? req.query.company.trim().toLowerCase() : "";
      const excludeCompany = typeof req.query.excludeCompany === "string" ? req.query.excludeCompany.trim().toLowerCase() : "";
      const department = typeof req.query.department === "string" ? req.query.department.trim().toLowerCase() : "";
      const industry = typeof req.query.industry === "string" ? req.query.industry.trim().toLowerCase() : "";
      const designation = typeof req.query.designation === "string" ? req.query.designation.trim() : "";
      const designationBoolean = req.query.designationBoolean === "1";
      const noticePeriod = typeof req.query.noticePeriod === "string" ? req.query.noticePeriod.trim().toLowerCase() : "";
      const education = typeof req.query.education === "string" ? req.query.education.trim().toLowerCase() : "";
      const ugQual = typeof req.query.ugQual === "string" ? req.query.ugQual.trim().toLowerCase() : "";
      const pgQual = typeof req.query.pgQual === "string" ? req.query.pgQual.trim().toLowerCase() : "";
      const ppgQual = typeof req.query.ppgQual === "string" ? req.query.ppgQual.trim().toLowerCase() : "";
      const gender = typeof req.query.gender === "string" ? req.query.gender.trim().toLowerCase() : "";
      const careerBreak = req.query.careerBreak === "1";
      const differentlyAbled = typeof req.query.differentlyAbled === "string" ? req.query.differentlyAbled.trim().toLowerCase() : "";
      const defence = typeof req.query.defence === "string" ? req.query.defence.trim().toLowerCase() : "";
      const candidateCategory = typeof req.query.candidateCategory === "string" ? req.query.candidateCategory.trim().toLowerCase() : "";
      const jobType = typeof req.query.jobType === "string" ? req.query.jobType.trim().toLowerCase() : "";
      const employmentType = typeof req.query.employmentType === "string" ? req.query.employmentType.trim().toLowerCase() : "";
      const workPermit = typeof req.query.workPermit === "string" ? req.query.workPermit.trim().toLowerCase() : "";
      const displayShow = typeof req.query.displayShow === "string" ? req.query.displayShow.trim().toLowerCase() : "all";
      const verifiedMobile = req.query.verifiedMobile === "1";
      const verifiedEmail = req.query.verifiedEmail === "1";
      const attachedResume = req.query.attachedResume === "1";
      const assessmentBacked = req.query.assessmentBacked === "1";
      const activeInDays = parseFiniteParam(req.query.activeInDays);
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "60"), 10) || 60));

      const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? "0"), 10) || 0);
      const compiledQuery = compileCandidateKeywordQuery(q, booleanMode, mandatory);
      if (compiledQuery.queryWarning) {
        const parenIssue = booleanMode ? validateBooleanParentheses(q) : null;
        res.status(200).json({
          candidates: [],
          total: 0,
          offset,
          limit,
          hasMore: false,
          queryWarning: compiledQuery.queryWarning,
          ...(parenIssue && !parenIssue.valid
            ? {
                queryWarningDetails: {
                  offendingIndex: parenIssue.offendingIndex,
                  offendingChar: parenIssue.offendingChar,
                },
              }
            : {}),
        });
        return;
      }

      const excludeTerms = exclude
        ? exclude.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
        : [];
      const requiredSkills = [
        ...(skill ? [skill.toLowerCase()] : []),
        ...(itSkillsRaw ? itSkillsRaw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : []),
      ];
      const locationTerms = location
        ? location.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
        : [];
      const excludeLocTerms = excludeLocation
        ? excludeLocation.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
        : [];

      const callerOrg = orgId
        ? await prismaRead.organization.findUnique({ where: { id: orgId }, select: { name: true } })
        : null;

      // Fast path: Phase 3 Enterprise OpenSearch when configured and all requested filters are supported.
      const hasUnsupportedOsFilters = Boolean(
        exactSkill ||
          refineKeyword ||
          parsedCursor ||
          sortBy !== "relevance" ||
          displayShow === "modified" ||
          displayShow === "new" ||
          designationBoolean ||
          department ||
          industry ||
          (ugQual && ugQual !== "any") ||
          (pgQual && pgQual !== "any") ||
          ppgQual ||
          (gender && gender !== "all") ||
          careerBreak ||
          (differentlyAbled && differentlyAbled !== "any") ||
          (defence && defence !== "any") ||
          candidateCategory ||
          jobType ||
          employmentType ||
          workPermit ||
          assessmentBacked,
      );
      if (isOpenSearchConfigured() && !hasUnsupportedOsFilters) {
        const osResult = await searchOpenSearch({
          query: q || undefined,
          booleanMode,
          mandatory,
          searchIn: searchIn === "headline" || searchIn === "skills" || searchIn === "experience" ? searchIn : "all",
          excludeTerms,
          requiredSkills,
          locationTerms,
          excludeLocationTerms: excludeLocTerms,
          includeRelocate,
          minExp: minExp !== null && Number.isFinite(minExp) ? minExp : null,
          maxExp: maxExp !== null && Number.isFinite(maxExp) ? maxExp : null,
          minSalary: minSalary !== null && Number.isFinite(minSalary) ? minSalary : null,
          maxSalary: maxSalary !== null && Number.isFinite(maxSalary) ? maxSalary : null,
          includeNoSalary,
          activeInDays: activeInDays && Number.isFinite(activeInDays) && activeInDays > 0 ? activeInDays : null,
          noticePeriodTerms:
            noticePeriod && noticePeriod !== "any"
              ? noticePeriod.split(",").map((s) => s.trim()).filter((s) => s && s !== "any")
              : undefined,
          verifiedMobile,
          verifiedEmail,
          attachedResume,
          company: company || undefined,
          excludeCompanyTerms: excludeCompany
            ? excludeCompany.split(",").map((s) => s.trim()).filter(Boolean)
            : undefined,
          designation: !designationBoolean && designation ? designation : undefined,
          education: education || undefined,
          callerOrgId: orgId,
          callerOrgName: callerOrg?.name,
          isSuperAdmin,
          requireDirectView: true,
          offset,
          limit,
        });

        if (osResult) {
          const isInterviewer = req.user!.role === "INTERVIEWER";
          const hitIds = osResult.hits.map((h) => h.id);
          const results = await readSearchCards(prismaRead, hitIds, orgId, isSuperAdmin, callerOrg?.name, isInterviewer);

          const filteredOutCount = Math.max(0, osResult.hits.length - results.length);
          const adjustedTotal = Math.max(offset + results.length, osResult.total - filteredOutCount);
          res.status(200).json({
            candidates: results,
            total: adjustedTotal,
            totalIsEstimate: filteredOutCount > 0,
            offset,
            limit,
            hasMore: osResult.hits.length === limit && offset + osResult.hits.length < osResult.total,
            nextOffset: offset + osResult.hits.length,
            engine: "opensearch",
            tookMs: osResult.tookMs,
            ...(osResult.nextCursor ? { nextCursor: osResult.nextCursor } : {}),
            ...(osResult.facets ? { facets: osResult.facets } : {}),
          });
          return;
        }
      }

      const noticeAliases: Record<string, string[]> = {
        "0 - 15 days": ["immediate", "0 day", "0-15", "0 - 15", "15"],
        "1 month": ["1 month", "30"],
        "2 months": ["2 month", "60"],
        "3 months": ["3 month", "90"],
      };
      const noticeTerms = noticePeriod
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t && t !== "any")
        .flatMap((t) => (Object.hasOwn(noticeAliases, t) ? noticeAliases[t] : [t]));

      const activeSince =
        activeInDays && Number.isFinite(activeInDays) && activeInDays > 0
          ? new Date(Date.now() - activeInDays * 86_400_000)
          : undefined;

      // Evaluate text, Boolean, and structured filters inside PostgreSQL so large
      // resumeText / extractedText blobs are never sent to Node.js.
      const assessmentBackedIds = assessmentBacked
        ? new Set(
            (
              await prismaRead.assessmentSubmission.findMany({
                where: {
                  AND: [
                    {
                      OR: [
                        { status: { in: ["SUBMITTED", "GRADED", "COMPLETED", "REVIEWED"] } },
                        { submittedAt: { not: null } },
                      ],
                    },
                    ...(isSuperAdmin || !orgId
                      ? []
                      : [
                          {
                            OR: [
                              { assessment: { organizationId: orgId } },
                              { sharedResult: true },
                            ],
                          },
                        ]),
                  ],
                },
                select: { candidateId: true },
                distinct: ["candidateId"],
              })
            ).map((row) => row.candidateId),
          )
        : null;

      if (assessmentBackedIds && assessmentBackedIds.size === 0) {
        res.status(200).json({
          candidates: [],
          total: 0,
          offset,
          limit,
          hasMore: false,
          nextOffset: offset,
          engine: "postgres",
        });
        return;
      }

      const page = await prismaRead.$transaction(
        async (tx) => {
          const effectiveOffset = assessmentBackedIds ? 0 : offset;
          const effectiveLimit = assessmentBackedIds
            ? Math.min(500, Math.max(limit, offset + limit + 200))
            : limit;
          const { ids: rawIds, total: rawTotal, nextCursor: rawNextCursor } = await findCandidateSearchPage(tx, {
            compiledQuery,
            mandatory,
            scope: searchIn,
            orgId,
            orgName: callerOrg?.name,
            admin: isSuperAdmin,
            excludeTerms,
            requiredSkills,
            exactSkill,
            refineKeyword,
            sortBy,
            cursor: assessmentBackedIds ? null : parsedCursor,
            locationTerms,
            includeRelocate,
            excludeLocTerms,
            minExp,
            maxExp,
            minSalary,
            maxSalary,
            includeNoSalary,
            company,
            excludeCompany,
            department,
            industry,
            designation,
            designationBoolean,
            noticeTerms,
            education,
            ugQual,
            pgQual,
            ppgQual,
            gender,
            careerBreak,
            differentlyAbled,
            defence,
            candidateCategory,
            jobType,
            employmentType,
            workPermit,
            displayShow,
            activeSince,
            verifiedMobile,
            verifiedEmail,
            attachedResume,
            offset: effectiveOffset,
            limit: effectiveLimit,
          });
          const filteredIds = assessmentBackedIds
            ? rawIds.filter((id) => assessmentBackedIds.has(id))
            : rawIds;
          const ids = assessmentBackedIds ? filteredIds.slice(offset, offset + limit) : filteredIds;
          const total = assessmentBackedIds ? filteredIds.length : rawTotal;
          const nextCursor = assessmentBackedIds ? undefined : rawNextCursor;
          return {
            ids,
            total,
            nextCursor,
            candidates: await readSearchCards(
              tx,
              ids,
              orgId,
              isSuperAdmin,
              callerOrg?.name,
              req.user!.role === "INTERVIEWER",
            ),
          };
        },
        { isolationLevel: "RepeatableRead" },
      );

      res.status(200).json({
        candidates: page.candidates,
        total: page.total,
        offset,
        limit,
        hasMore: Boolean(page.nextCursor) || offset + page.ids.length < page.total,
        nextOffset: offset + page.ids.length,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        engine: "postgres",
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/search");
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

      const isInterviewer = req.user!.role === "INTERVIEWER";
      const [candidates, total] = await Promise.all([
        prisma.candidateProfile.findMany({
          where,
          omit: {
            resumeText: true,
            privacyJson: true,
            parsedMetaJson: true,
            hrQuestionsJson: true,
            technicalQuestionsJson: true,
            ...(isInterviewer
              ? { phone: true, currentCtc: true, expectedCtc: true }
              : {}),
          },
          include: {
            user: {
              select: {
                id: true,
                fullName: true,
                email: !isInterviewer,
              },
            },
            resumes: {
              omit: { extractedText: true },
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
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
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
          const safeCand = existingUser.candidateProfile;
          res.status(200).json({
            candidate: {
              ...safeCand,
              user: {
                id: existingUser.id,
                fullName: existingUser.fullName,
                email: existingUser.email,
              },
            },
          });
          return;
        }
      }

      const randomPassword = existingUser
        ? ""
        : crypto.randomBytes(24).toString("hex");
      const passwordHash = existingUser
        ? ""
        : await bcrypt.hash(randomPassword, 10);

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
      let targetApplication = parsed.data.applicationId
        ? await prisma.application.findUnique({
            where: { id: parsed.data.applicationId },
            include: { job: { select: { organizationId: true } } },
          })
        : null;

      if (!parsed.data.applicationId) {
        const matches = await prisma.application.findMany({
          where: {
            candidateId,
            ...(isSuperAdmin ? {} : { job: { organizationId: orgId! } }),
          },
          include: { job: { select: { organizationId: true } } },
          orderBy: { updatedAt: "desc" },
          take: 2,
        });
        if (matches.length > 1) {
          res.status(409).json({
            error: "Candidate has multiple applications in this organization; specify applicationId.",
          });
          return;
        }
        targetApplication = matches[0] ?? null;
      }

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
        !isPermittedTerminalTransition(targetApplication.stage, stage)
      ) {
        res.status(400).json({
          error: `Cannot move application out of terminal stage "${targetApplication.stage}"`,
        });
        return;
      }

      const actorId = await resolveActorId(req.user);
      const { application: updated, fromStage, changed } = await prisma.$transaction(async (tx) => {
        // Route CRM stage updates through the shared transition service so history and seat counts stay in sync (F03).
        const result = await applyApplicationStageTransition(tx, {
          applicationId: targetApplication.id,
          toStage: stage,
          actorId,
          actorEmail: req.user?.email ?? null,
          allowTerminalExit: isSuperAdmin,
          note: "Updated via Candidate CRM",
          reason:
            stage === "Hired" || stage === "Joined"
              ? "CANDIDATE_HIRED"
              : targetApplication.stage === "Hired" || targetApplication.stage === "Joined"
                ? "HIRE_REVERTED"
                : "STAGE_UPDATED",
        });

        if (result.changed) {
          await tx.auditLog.create({
            data: {
              actorId,
              action: "APPLICATION_STAGE_UPDATED",
              targetType: "Application",
              targetId: result.application.id,
              metadata: {
                stage: result.application.stage,
                previousStage: result.fromStage,
                actorEmail: req.user?.email ?? null,
              },
            },
          });
        }

        return result;
      });

      if (changed && fromStage !== updated.stage) {
        const candProfile = await prisma.candidateProfile.findUnique({
          where: { id: candidateId },
          select: { userId: true },
        });
        if (candProfile?.userId) {
          void notifyUser(candProfile.userId, {
            organizationId: targetApplication.job.organizationId,
            category: "APPLICATION",
            title: `Application status: ${updated.stage}`,
            detail: `Your application moved from ${fromStage} to ${updated.stage}.`,
            to: "/candidate/applications",
          });
        }
      }

      res.status(200).json({
        ok: true,
        candidateId,
        stage: updated.stage,
        updatedApplication: updated,
      });
    } catch (err) {
      if (err instanceof SharedNoOpeningsError) {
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
      let targetApplication = parsed.data.applicationId
        ? await prisma.application.findUnique({
            where: { id: parsed.data.applicationId },
            include: { job: { select: { organizationId: true } } },
          })
        : null;

      if (!parsed.data.applicationId) {
        const matches = await prisma.application.findMany({
          where: {
            candidateId,
            ...(isSuperAdmin ? {} : { job: { organizationId: orgId! } }),
          },
          include: { job: { select: { organizationId: true } } },
          orderBy: { updatedAt: "desc" },
          take: 2,
        });
        if (matches.length > 1) {
          res.status(409).json({
            error: "Candidate has multiple applications in this organization; specify applicationId.",
          });
          return;
        }
        targetApplication = matches[0] ?? null;
      }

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
        // S-014: Cap Application.notesJson at 100 newest entries to prevent unbounded growth.
        const updatedNotes = [noteEntry, ...existingNotes].slice(0, 100);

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
        notesCount: nextNotes.length,
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/add-note");
    }
  },
);

const searchRagSchema = z.object({
  query: z.string().trim().min(2, "Search query is too short").max(500),
  limit: z.coerce.number().finite().optional(),
});

router.post(
  "/search-rag",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = searchRagSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Search query is too short" });
      return;
    }
    const q = parsed.data.query;
    const requested = parsed.data.limit ?? 20;
    const limit = Math.min(50, Math.max(1, Math.trunc(requested)));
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
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidateId} FOR UPDATE`;
        const freshProfile = await tx.candidateProfile.findUnique({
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

        await tx.candidateProfile.update({
          where: { id: candidateId },
          data: {
            hrQuestionsJson: qa.hrQuestions as unknown as object,
            technicalQuestionsJson: qa.technicalQuestions as unknown as object,
            parsedMetaJson: { ...meta, questionHistory: nextHistory } as unknown as object,
          },
        });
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
      jobId: z.string().max(100).optional(),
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

// S-005 & S-006: Keep all fields optional so partial PUT merges without resetting
// omitted consents or blockedCompanies; include allowEmailOutreach.
const privacySchema = z.object({
  visibilityMode: z.enum(["active", "stealth", "private"]).optional(),
  blockedCompanies: z.array(z.string().trim().max(120)).max(50).optional(),
  dpdpConsents: z
    .object({
      allowAiMatching: z.boolean().optional(),
      allowWhatsAppOutreach: z.boolean().optional(),
      allowEmailOutreach: z.boolean().optional(),
      allowRecruiterDirectView: z.boolean().optional(),
      allowSalaryBenchmarking: z.boolean().optional(),
      allowTalentPoolRediscovery: z.boolean().optional(),
    })
    .optional(),
});

router.get("/me/privacy", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ privacy: {} });
      return;
    }
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateId },
      select: { privacyJson: true },
    });
    res.status(200).json({ privacy: profile?.privacyJson ?? {} });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/privacy:get");
  }
});

router.put("/me/privacy", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const parsed = privacySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid privacy settings" });
    return;
  }
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidateId} FOR UPDATE`;
      const existingPrivacyRow = await tx.candidateProfile.findUnique({
        where: { id: candidateId },
        select: { privacyJson: true },
      });
      const existingPrivacy =
        existingPrivacyRow?.privacyJson &&
        typeof existingPrivacyRow.privacyJson === "object" &&
        !Array.isArray(existingPrivacyRow.privacyJson)
          ? (existingPrivacyRow.privacyJson as Record<string, unknown>)
          : {};
      const existingConsents =
        existingPrivacy.dpdpConsents &&
        typeof existingPrivacy.dpdpConsents === "object" &&
        !Array.isArray(existingPrivacy.dpdpConsents)
          ? (existingPrivacy.dpdpConsents as Record<string, unknown>)
          : {};
      const mergedConsents = parsed.data.dpdpConsents
        ? { ...existingConsents, ...parsed.data.dpdpConsents }
        : existingConsents;
      const hasPriorConsentedAt =
        typeof existingPrivacy.consentedAt === "string" &&
        existingPrivacy.consentedAt.trim().length > 0;
      const consentBooleanChanged = parsed.data.dpdpConsents
        ? Object.entries(parsed.data.dpdpConsents).some(
            ([key, val]) => typeof val === "boolean" && existingConsents[key] !== val,
          )
        : false;
      const shouldStampConsentedAt =
        Boolean(parsed.data.dpdpConsents) &&
        (consentBooleanChanged || !hasPriorConsentedAt);
      const consentStamped = {
        ...existingPrivacy,
        visibilityMode:
          parsed.data.visibilityMode ??
          (typeof existingPrivacy.visibilityMode === "string"
            ? existingPrivacy.visibilityMode
            : "stealth"),
        blockedCompanies:
          parsed.data.blockedCompanies ??
          (Array.isArray(existingPrivacy.blockedCompanies)
            ? existingPrivacy.blockedCompanies
            : []),
        dpdpConsents: mergedConsents,
        ...(shouldStampConsentedAt
          ? { consentedAt: new Date().toISOString(), consentVersion: "2026-12" }
          : {}),
      };
      const saved = await tx.candidateProfile.update({
        where: { id: candidateId },
        data: { privacyJson: JSON.parse(JSON.stringify(consentStamped)) },
        select: { privacyJson: true },
      });

      if (parsed.data.dpdpConsents) {
        const consentEntries = Object.entries(parsed.data.dpdpConsents).filter(
          (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
        );
        if (consentEntries.length > 0) {
          await tx.consentEvent.createMany({
            data: consentEntries.map(([channel, granted]) => ({
              userId: req.user!.id,
              candidateId,
              channel,
              granted,
              policyVersion: "2026-12",
              source: "SETTINGS",
            })),
          });
        }
      }

      return saved;
    });
    if (isOpenSearchConfigured() || isQdrantConfigured()) {
      await enqueueOutboxEvent(prisma, "candidate.indexed", {
        candidateId,
        reason: "privacy_updated",
      }).catch((err) => {
        console.warn("[candidates/me/privacy] Failed to enqueue re-index:", err instanceof Error ? err.message : err);
      });
    }
    await prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: "PRIVACY_CONSENT_UPDATED",
        targetType: "CandidateProfile",
        targetId: candidateId,
        metadata: {
          consentVersion: "2026-12",
          visibilityMode: (updated.privacyJson as Record<string, unknown>)?.visibilityMode ?? null,
          blockedCount: Array.isArray((updated.privacyJson as Record<string, unknown>)?.blockedCompanies)
            ? ((updated.privacyJson as Record<string, unknown>).blockedCompanies as unknown[]).length
            : 0,
          dpdpConsents: (updated.privacyJson as Record<string, unknown>)?.dpdpConsents ?? null,
        },
      },
    }).catch((err) => {
      console.warn("[candidates/me/privacy] Failed to write audit log:", err instanceof Error ? err.message : err);
    });
    res.status(200).json({ privacy: updated.privacyJson });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/privacy:put");
  }
});

router.get("/me/export", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateId },
      include: {
        user: { select: { id: true, email: true, fullName: true, role: true, createdAt: true } },
        resumes: { select: { id: true, title: true, fileName: true, targetRole: true, atsScore: true, isDefault: true, createdAt: true } },
        applications: {
          select: { id: true, stage: true, matchScore: true, createdAt: true, job: { select: { title: true, location: true } } },
        },
      },
    });
    res.setHeader("Content-Disposition", `attachment; filename="makerscorner_career_data.json"`);
    res.status(200).json({ exportedAt: new Date().toISOString(), profile });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/export");
  }
});

// GET /api/candidates/me/consent-history — Last 50 DPDP consent events
router.get("/me/consent-history", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const events = await prisma.consentEvent.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        channel: true,
        granted: true,
        policyVersion: true,
        source: true,
        createdAt: true,
      },
    });
    res.status(200).json({ events });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/consent-history");
  }
});

const workspaceTodoSchema = z.object({
  id: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1).max(300),
  done: z.boolean(),
  dueDate: z.string().trim().max(40).optional(),
});

const workspaceItemsSchema = z.object({
  todos: z.array(workspaceTodoSchema).max(100).optional(),
  followedCompanies: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
});

// GET /api/candidates/me/workspace-items — Server-side candidate todos & followed companies
router.get("/me/workspace-items", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ todos: [], followedCompanies: [] });
      return;
    }
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateId },
      select: { todosJson: true, followedCompanies: true },
    });
    res.status(200).json({
      todos: Array.isArray(profile?.todosJson) ? profile.todosJson : [],
      followedCompanies: profile?.followedCompanies ?? [],
    });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/workspace-items:get");
  }
});

// PUT /api/candidates/me/workspace-items — Persist candidate todos & followed companies
router.put("/me/workspace-items", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const parsed = workspaceItemsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid workspace items payload" });
    return;
  }
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const updateData: Prisma.CandidateProfileUpdateInput = {};
    if (parsed.data.todos !== undefined) {
      updateData.todosJson = JSON.parse(JSON.stringify(parsed.data.todos));
    }
    if (parsed.data.followedCompanies !== undefined) {
      updateData.followedCompanies = Array.from(new Set(parsed.data.followedCompanies));
    }
    const updated = await prisma.candidateProfile.update({
      where: { id: candidateId },
      data: updateData,
      select: { todosJson: true, followedCompanies: true },
    });
    res.status(200).json({
      todos: Array.isArray(updated.todosJson) ? updated.todosJson : [],
      followedCompanies: updated.followedCompanies ?? [],
    });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/workspace-items:put");
  }
});

router.get("/me/saved-jobs", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ savedJobIds: [] });
      return;
    }
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateId },
      select: { savedJobIds: true },
    });
    res.status(200).json({ savedJobIds: profile?.savedJobIds ?? [] });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/saved-jobs:get");
  }
});

const savedJobSchema = z.object({
  jobId: z.string().trim().min(1, "jobId is required").max(100),
  saved: z.boolean().optional(),
});

router.post("/me/saved-jobs", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const parsed = savedJobSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "jobId is required" });
    return;
  }
  const { jobId, saved: explicitSaved } = parsed.data;
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidateId} FOR UPDATE`;
      const profile = await tx.candidateProfile.findUnique({
        where: { id: candidateId },
        select: { savedJobIds: true },
      });
      const current = profile?.savedJobIds ?? [];
      const exists = current.includes(jobId);
      const shouldSave = explicitSaved !== undefined ? explicitSaved : !exists;
      if (shouldSave && !exists) {
        const activeJob = await tx.job.findFirst({
          where: {
            id: jobId,
            status: "ACTIVE",
            organization: { status: { in: ["ACTIVE", "TRIAL"] } },
          },
          select: { id: true },
        });
        if (!activeJob) {
          return { notFound: true as const, limitReached: false as const, savedJobIds: current, saved: false };
        }
        if (current.length >= 200) {
          return { notFound: false as const, limitReached: true as const, savedJobIds: current, saved: false };
        }
      }
      const next = shouldSave
        ? exists
          ? current
          : [...current, jobId]
        : current.filter((id) => id !== jobId);
      if (next !== current) {
        await tx.candidateProfile.update({
          where: { id: candidateId },
          data: { savedJobIds: next },
        });
      }
      return { notFound: false as const, limitReached: false as const, savedJobIds: next, saved: shouldSave };
    });
    if (result.notFound) {
      res.status(404).json({ error: "Active job not found" });
      return;
    }
    if (result.limitReached) {
      res.status(400).json({ error: "You can save up to 200 jobs" });
      return;
    }
    res.status(200).json({ savedJobIds: result.savedJobIds, saved: result.saved });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/saved-jobs:post");
  }
});

const talentPoolOptInSchema = z.object({
  optIn: z.boolean(),
});

// POST /api/candidates/me/talent-pool-optin — Post-rejection DPDP talent pool opt-in (#269)
router.post("/me/talent-pool-optin", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const parsed = talentPoolOptInSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "optIn boolean is required" });
    return;
  }
  const { optIn } = parsed.data;
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidateId} FOR UPDATE`;
      const existing = await tx.candidateProfile.findUnique({
        where: { id: candidateId },
        select: { privacyJson: true },
      });
      const base =
        existing?.privacyJson && typeof existing.privacyJson === "object"
          ? (existing.privacyJson as Record<string, unknown>)
          : {};
      const nextPrivacy = {
        ...base,
        allowTalentPoolRediscovery: optIn,
        talentPoolUpdatedAt: new Date().toISOString(),
      };
      await tx.candidateProfile.update({
        where: { id: candidateId },
        data: { privacyJson: JSON.parse(JSON.stringify(nextPrivacy)) },
      });
    });
    await prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: optIn ? "TALENT_POOL_OPT_IN" : "TALENT_POOL_OPT_OUT",
        targetType: "CandidateProfile",
        targetId: candidateId,
        metadata: { optIn },
      },
    }).catch((err) => {
      console.warn("[candidates/me/talent-pool-optin] Failed to write audit log:", err instanceof Error ? err.message : err);
    });
    res.status(200).json({ ok: true, allowTalentPoolRediscovery: optIn });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/talent-pool-optin");
  }
});

// GET /api/candidates/me/extended-profile — Load extended profile fields from DB (DF-29)
router.get("/me/extended-profile", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateId },
      select: { parsedMetaJson: true },
    });
    const meta =
      profile?.parsedMetaJson && typeof profile.parsedMetaJson === "object" && !Array.isArray(profile.parsedMetaJson)
        ? (profile.parsedMetaJson as Record<string, unknown>)
        : {};
    const extendedProfile =
      meta.extendedProfile && typeof meta.extendedProfile === "object" && !Array.isArray(meta.extendedProfile)
        ? meta.extendedProfile
        : null;
    res.status(200).json({ extendedProfile });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/extended-profile:get");
  }
});

const extendedProfileSchema = z.object({
  availability: z.string().trim().max(80).optional(),
  preferredLocation: z.string().trim().max(120).optional(),
  preferredJobType: z.string().trim().max(80).optional(),
  gender: z.string().trim().max(40).optional(),
  dob: z.string().trim().max(32).optional(),
  education: z.array(z.object({
    level: z.string().trim().max(80),
    degree: z.string().trim().max(140),
    institute: z.string().trim().max(180),
    year: z.string().trim().max(20),
  })).max(20).optional(),
  internships: z.array(z.object({
    role: z.string().trim().max(140),
    company: z.string().trim().max(140),
    period: z.string().trim().max(80),
    summary: z.string().trim().max(1000),
  })).max(20).optional(),
  projects: z.array(z.object({
    title: z.string().trim().max(140),
    role: z.string().trim().max(120),
    summary: z.string().trim().max(1000),
  })).max(30).optional(),
  accomplishments: z.array(z.object({
    type: z.string().trim().max(80),
    title: z.string().trim().max(180),
    url: z.string().trim().max(400).optional(),
  })).max(30).optional(),
  competitiveExams: z.array(z.object({
    name: z.string().trim().max(120),
    score: z.string().trim().max(60),
    year: z.string().trim().max(20),
  })).max(20).optional(),
  academicAchievements: z.array(z.string().trim().max(300)).max(30).optional(),
  languages: z.array(z.object({
    name: z.string().trim().max(60),
    proficiency: z.string().trim().max(60),
  })).max(20).optional(),
});

// PUT /api/candidates/me/extended-profile — Persist extended profile fields in DB (DF-29)
router.put("/me/extended-profile", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const parsed = extendedProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid extended profile payload" });
    return;
  }
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidateId} FOR UPDATE`;
      const existing = await tx.candidateProfile.findUnique({
        where: { id: candidateId },
        select: { parsedMetaJson: true },
      });
      const baseMeta =
        existing?.parsedMetaJson && typeof existing.parsedMetaJson === "object" && !Array.isArray(existing.parsedMetaJson)
          ? (existing.parsedMetaJson as Record<string, unknown>)
          : {};
      const nextMeta: Record<string, unknown> = {
        ...baseMeta,
        extendedProfile: parsed.data,
        ...(Array.isArray(parsed.data.education) ? { education: parsed.data.education } : {}),
      };
      await tx.candidateProfile.update({
        where: { id: candidateId },
        data: { parsedMetaJson: JSON.parse(JSON.stringify(nextMeta)) },
      });
    });
    if (isOpenSearchConfigured() || isQdrantConfigured()) {
      await enqueueOutboxEvent(prisma, "candidate.indexed", {
        candidateId,
        reason: "extended_profile_updated",
      }).catch((err) => {
        console.warn("[candidates/me/extended-profile] Failed to enqueue re-index:", err instanceof Error ? err.message : err);
      });
    }
    res.status(200).json({ ok: true, extendedProfile: parsed.data });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/extended-profile:put");
  }
});

// GET /api/candidates/:id — Full candidate dossier for employer detail drawer
router.get(
  "/:id",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const candidateId = String(req.params.id);
    try {
      const user = req.user!;
      const isSuperAdmin = user.role === "SUPER_ADMIN";
      const orgId = user.organizationId ?? null;

      const candidate = await prismaRead.candidateProfile.findUnique({
        where: { id: candidateId },
        include: {
          user: { select: { id: true, fullName: true, email: true } },
          resumes: {
            orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
            select: {
              id: true,
              title: true,
              fileName: true,
              fileUrl: true,
              fileSize: true,
              targetRole: true,
              atsScore: true,
              isDefault: true,
              primarySkills: true,
              extractedText: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          applications: orgId
            ? {
                where: { job: { organizationId: orgId } },
                orderBy: { updatedAt: "desc" },
                take: 5,
                select: {
                  id: true,
                  stage: true,
                  matchScore: true,
                  updatedAt: true,
                  job: { select: { id: true, title: true } },
                },
              }
            : false,
        },
      });

      if (!candidate) {
        res.status(404).json({ error: "Candidate not found" });
        return;
      }

      if (!isSuperAdmin && orgId) {
        const hasOrgApp = Array.isArray(candidate.applications) && candidate.applications.length > 0;
        const [hasThread, callerOrg] = await Promise.all([
          hasOrgApp
            ? Promise.resolve(true)
            : prismaRead.messageThread
                .findUnique({
                  where: {
                    candidateId_organizationId: { candidateId, organizationId: orgId },
                  },
                  select: { id: true },
                })
                .then(Boolean),
          hasOrgApp
            ? Promise.resolve(null)
            : prismaRead.organization.findUnique({
                where: { id: orgId },
                select: { name: true },
              }),
        ]);
        const discoverable =
          hasOrgApp ||
          hasThread ||
          isCandidateDiscoverableToOrg(candidate.privacyJson, callerOrg?.name, {
            requireDirectView: true,
          });
        if (!discoverable) {
          res.status(403).json({ error: "You do not have permission to view this candidate" });
          return;
        }
      }

      const meta =
        candidate.parsedMetaJson &&
        typeof candidate.parsedMetaJson === "object" &&
        !Array.isArray(candidate.parsedMetaJson)
          ? (candidate.parsedMetaJson as Record<string, unknown>)
          : {};
      const defResume = candidate.resumes[0] ?? null;
      const orgApp = Array.isArray(candidate.applications)
        ? ((candidate.applications[0] as {
            stage: string;
            matchScore: number | null;
            job?: { title: string };
          }) ?? null)
        : null;
      const skills =
        candidate.skills.length > 0 ? candidate.skills : defResume?.primarySkills ?? [];

      const isInterviewer = req.user!.role === "INTERVIEWER";
      res.status(200).json({
        candidate: {
          id: candidate.id,
          fullName: candidate.user.fullName,
          ...(isInterviewer ? {} : { email: candidate.user.email, phone: candidate.phone || "" }),
          headline: candidate.headline || defResume?.targetRole || "Candidate",
          city: candidate.city || "",
          noticePeriod: candidate.noticePeriod || "",
          ...(isInterviewer
            ? {}
            : { currentCtc: candidate.currentCtc || "", expectedCtc: candidate.expectedCtc || "" }),
          summary: candidate.summary || "",
          skills,
          experienceJson: candidate.experienceJson,
          educationJson: Array.isArray(meta.education) ? meta.education : [],
          stage: orgApp?.stage ?? "Open Pool",
          matchScore: orgApp?.matchScore ?? defResume?.atsScore ?? null,
          scoreBasis:
            orgApp?.matchScore != null
              ? `Application match for ${orgApp.job?.title || "role"}`
              : defResume?.atsScore != null
                ? "Résumé ATS score"
                : "Score unavailable",
          inOrgPipeline: Boolean(orgApp),
          atsScore: defResume?.atsScore ?? null,
          atsAssessment:
            meta.atsAssessment && typeof meta.atsAssessment === "object"
              ? meta.atsAssessment
              : null,
          hasResume: Boolean(defResume || candidate.resumeText),
          defaultResumeId: defResume?.id ?? null,
          defaultResumeTitle: defResume?.title ?? null,
          defaultResumeFileName: defResume?.fileName ?? null,
          createdAt: candidate.createdAt,
          updatedAt: candidate.updatedAt,
          resumes: candidate.resumes.map((r) => {
            const lower = (r.fileName || "").toLowerCase();
            const isPdf = lower.endsWith(".pdf");
            const needsOcr = isPdf && !r.extractedText.trim();
            return {
              id: r.id,
              title: r.title,
              fileName: r.fileName,
              fileSize: r.fileSize,
              targetRole: r.targetRole,
              atsScore: r.atsScore,
              isDefault: r.isDefault,
              isPdf,
              needsOcr,
              hasFile: Boolean(r.fileUrl && r.fileUrl.startsWith("/uploads/")),
              hasExtractedText: Boolean(r.extractedText.trim()),
              createdAt: r.createdAt,
              updatedAt: r.updatedAt,
            };
          }),
        },
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/detail");
    }
  },
);

const reScoreSchema = z.object({
  jobId: z.string().trim().max(100).nullable().optional(),
});

// POST /api/candidates/:id/re-score — Re-calculate ATS competency (+ optional job match)
router.post(
  "/:id/re-score",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const candidateId = String(req.params.id);
    const parsed = reScoreSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid re-score payload" });
      return;
    }
    const requestedJobId = parsed.data.jobId || null;

    try {
      const user = req.user!;
      const isSuperAdmin = user.role === "SUPER_ADMIN";
      const orgId = user.organizationId ?? null;

      const candidate = await prisma.candidateProfile.findUnique({
        where: { id: candidateId },
        include: {
          user: { select: { id: true, fullName: true, email: true } },
          resumes: { orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }], take: 1 },
          applications: orgId
            ? {
                where: { job: { organizationId: orgId } },
                orderBy: { updatedAt: "desc" },
                take: 5,
                include: {
                  job: {
                    select: {
                      id: true,
                      title: true,
                      description: true,
                      skills: true,
                      experience: true,
                      checklistJson: true,
                    },
                  },
                },
              }
            : false,
        },
      });

      if (!candidate) {
        res.status(404).json({ error: "Candidate not found" });
        return;
      }

      type SelectedJob = {
        id: string;
        title: string;
        description: string;
        skills: string[];
        experience: string;
        checklistJson: unknown;
      };
      const orgApps = Array.isArray(candidate.applications)
        ? (candidate.applications as unknown as Array<{ id: string; jobId: string; job: SelectedJob }>)
        : [];

      if (!isSuperAdmin && orgId) {
        const hasOrgApp = orgApps.length > 0;
        const [hasThread, callerOrg] = await Promise.all([
          hasOrgApp
            ? Promise.resolve(true)
            : prisma.messageThread
                .findUnique({
                  where: { candidateId_organizationId: { candidateId, organizationId: orgId } },
                  select: { id: true },
                })
                .then(Boolean),
          hasOrgApp
            ? Promise.resolve(null)
            : prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } }),
        ]);
        const discoverable =
          hasOrgApp ||
          hasThread ||
          isCandidateDiscoverableToOrg(candidate.privacyJson, callerOrg?.name, {
            requireDirectView: true,
          });
        if (!discoverable) {
          res.status(403).json({ error: "You do not have permission to score this candidate" });
          return;
        }
      }

      let rawJob: SelectedJob | null = null;
      if (requestedJobId) {
        const foundJob = await prisma.job.findFirst({
          where: {
            id: requestedJobId,
            ...(isSuperAdmin || !orgId ? {} : { organizationId: orgId }),
          },
          select: {
            id: true,
            title: true,
            description: true,
            skills: true,
            experience: true,
            checklistJson: true,
          },
        });
        if (!foundJob) {
          res.status(404).json({ error: "Selected job not found" });
          return;
        }
        rawJob = foundJob;
      } else if (orgApps.length > 0) {
        rawJob = orgApps[0].job;
      }

      const targetJob = rawJob
        ? {
            id: rawJob.id,
            title: rawJob.title,
            description: rawJob.description || "",
            requirements: [
              ...(Array.isArray(rawJob.skills) ? rawJob.skills : []),
              rawJob.experience ? `${rawJob.experience} experience` : "",
            ]
              .filter(Boolean)
              .join("\n"),
            requirementsChecklist: Array.isArray(rawJob.checklistJson)
              ? rawJob.checklistJson
                  .map((item) =>
                    typeof item === "string"
                      ? item
                      : item && typeof item === "object"
                        ? String((item as Record<string, unknown>).requirement ?? (item as Record<string, unknown>).label ?? "")
                        : "",
                  )
                  .filter(Boolean)
              : [],
          }
        : null;

      const meta =
        candidate.parsedMetaJson &&
        typeof candidate.parsedMetaJson === "object" &&
        !Array.isArray(candidate.parsedMetaJson)
          ? (candidate.parsedMetaJson as Record<string, unknown>)
          : {};
      const privacyPrefs =
        candidate.privacyJson && typeof candidate.privacyJson === "object"
          ? (candidate.privacyJson as CandidatePrivacyPrefs)
          : {};
      const allowAiMatching = privacyPrefs.dpdpConsents?.allowAiMatching !== false;

      const defResume = candidate.resumes[0] ?? null;
      const skills =
        candidate.skills.length > 0 ? candidate.skills : defResume?.primarySkills ?? [];

      const settings = allowAiMatching ? await getEffectiveAISettings(orgId) : null;
      const assessment = await evaluateCandidateAts(
        {
          fullName: candidate.user.fullName,
          email: candidate.user.email,
          phone: candidate.phone,
          headline: candidate.headline || defResume?.targetRole || "",
          city: candidate.city,
          summary: candidate.summary,
          skills,
          experienceJson: candidate.experienceJson,
          educationJson: Array.isArray(meta.education) ? meta.education : [],
          extractedText: defResume?.extractedText || candidate.resumeText || "",
          allowAiMatching,
        },
        targetJob,
        settings,
      );

      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidate.id} FOR UPDATE`;
        const fresh = await tx.candidateProfile.findUnique({
          where: { id: candidate.id },
          select: { parsedMetaJson: true },
        });
        const freshMeta =
          fresh?.parsedMetaJson && typeof fresh.parsedMetaJson === "object"
            ? (fresh.parsedMetaJson as Record<string, unknown>)
            : {};
        await tx.candidateProfile.update({
          where: { id: candidate.id },
          data: {
            parsedMetaJson: JSON.parse(
              JSON.stringify({ ...freshMeta, atsAssessment: assessment }),
            ),
          },
        });

        if (defResume) {
          await tx.resumeVersion.update({
            where: { id: defResume.id },
            data: { atsScore: assessment.atsScore },
          });
        }

        if (targetJob && assessment.jobMatchScore !== null) {
          const matchedApp = orgApps.find((a) => a.jobId === targetJob.id);
          if (matchedApp) {
            const [jobCfg, existingApp] = await Promise.all([
              tx.job.findUnique({
                where: { id: targetJob.id },
                select: { autoShortlistThreshold: true, organizationId: true },
              }),
              tx.application.findUnique({
                where: { id: matchedApp.id },
                select: { scoreBreakdown: true },
              }),
            ]);
            const orgAlgCfg = jobCfg?.organizationId
              ? await tx.algorithmConfig.findFirst({
                  where: { organizationId: jobCfg.organizationId },
                })
              : null;
            const shortlistThreshold =
              jobCfg?.autoShortlistThreshold ?? orgAlgCfg?.autoShortlistThreshold ?? 80;
            const rejectThreshold = orgAlgCfg?.autoRejectThreshold ?? 35;
            const derivedAiDecision =
              assessment.jobMatchScore >= shortlistThreshold
                ? "AUTO_SHORTLIST"
                : assessment.jobMatchScore <= rejectThreshold
                  ? "AUTO_REJECT"
                  : "REVIEW";
            const existingBreakdown =
              existingApp?.scoreBreakdown &&
              typeof existingApp.scoreBreakdown === "object" &&
              !Array.isArray(existingApp.scoreBreakdown)
                ? (existingApp.scoreBreakdown as Record<string, unknown>)
                : {};
            await tx.application.update({
              where: { id: matchedApp.id },
              data: {
                matchScore: assessment.jobMatchScore,
                aiDecision: derivedAiDecision,
                scoreBreakdown: JSON.parse(
                  JSON.stringify({
                    ...existingBreakdown,
                    atsAssessment: {
                      source: "atsScoring",
                      method: assessment.method,
                      matchingSkills: assessment.jobMatchingSkills,
                      missingSkills: assessment.jobMissingSkills,
                      reasoning: assessment.jobReasoning,
                      checklist: assessment.checklist,
                      passedCoreSkills: assessment.passedCoreSkills,
                      scoredAt: assessment.scoredAt,
                    },
                  }),
                ),
              },
            });
          }
        }
      });

      res.status(200).json({
        candidateId: candidate.id,
        atsScore: assessment.atsScore,
        matchScore: assessment.jobMatchScore ?? assessment.atsScore,
        assessment,
      });
    } catch (err) {
      handleRouteError(res, err, "candidates/re-score");
    }
  },
);

export default router;
