import { matchesSearchLocation } from "../lib/searchLocation";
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
import { compressCandidateProfile } from "../services/ollamaOptimizer";
import { searchCandidatesRAG, findSimilarCandidates } from "../services/ragSearch";
import {
  compileCandidateKeywordQuery,
  evalBooleanAst,
  parseBooleanAst,
} from "../lib/candidateSearchQuery";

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
  stage: z.string().min(1, "Stage is required"),
  applicationId: z.string().optional(),
});

const addNoteSchema = z.object({
  note: z.string().trim().min(1, "Note text is required").max(5000, "Note is too long"),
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
        const emailOwner = await prisma.user.findUnique({
          where: { email: normalizedEmail },
          select: { id: true },
        });
        if (emailOwner && emailOwner.id !== existingUser.id) {
          res.status(409).json({ error: "That email address is already in use" });
          return;
        }
      }

      const result = await prisma.$transaction(async (tx) => {
        const userUpdates: { fullName?: string; email?: string } = {};
        if (data.fullName !== undefined) userUpdates.fullName = data.fullName.trim();
        if (normalizedEmail && normalizedEmail !== existingUser.email.toLowerCase()) {
          userUpdates.email = normalizedEmail;
        }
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

function parseSalaryLacs(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/,/g, "");
  if (!s) return null;
  const match = s.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (s.includes("cr")) return Math.round(num * 100 * 10) / 10;
  if (num > 500) return Math.round((num / 100_000) * 10) / 10;
  return num;
}

function parseExperienceYears(headline: string, summary: string, expJson: unknown): number | null {
  const arr = Array.isArray(expJson) ? expJson : [];
  for (const item of arr) {
    if (item && typeof item === "object") {
      const period = String((item as Record<string, unknown>).period ?? "");
      const yrMatch = period.match(/(\d+(?:\.\d+)?)\s*(?:\+)?\s*(?:yr|year)/i);
      if (yrMatch) return Number.parseFloat(yrMatch[1]);
    }
  }
  const textMatch = `${headline} ${summary}`.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:yrs?|years?)/i);
  if (textMatch) return Number.parseFloat(textMatch[1]);
  return arr.length > 0 ? arr.length * 2 : null;
}

const PREMIUM_INSTITUTE_RE = /\b(iit|nit|iiit|bits|iim|stanford|mit|oxford)\b/i;

function buildSearchCardSummary(c: any, defResume: any, orgApp: any) {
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

  return {
    id: c.id,
    fullName: c.user.fullName,
    email: c.user.email,
    phone: c.phone || "",
    headline: c.headline || defResume?.targetRole || "Candidate",
    currentRole,
    yearsLabel,
    city: c.city || "",
    noticePeriod: c.noticePeriod || "",
    currentCtc: c.currentCtc || "",
    expectedCtc: c.expectedCtc || "",
    summary: briefSummary,
    skills: allSkills.slice(0, 5),
    skillsCount: allSkills.length,
    hasPremiumInstitute,
    defaultResumeId: defResume?.id ?? null,
    defaultResumeTitle: defResume?.title ?? null,
    defaultResumeFileName: defResume?.fileName ?? null,
    atsScore: defResume?.atsScore ?? null,
    hasResume: Boolean(defResume || c.resumeText),
    stage: orgApp?.stage ?? "Open Pool",
    matchScore: orgApp?.matchScore ?? defResume?.atsScore ?? null,
    scoreBasis:
      orgApp?.matchScore != null
        ? `Application match for ${orgApp.job.title}`
        : defResume?.atsScore != null
          ? "Résumé ATS score"
          : "Score unavailable",
    inOrgPipeline: Boolean(orgApp),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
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
      const location = typeof req.query.location === "string" ? req.query.location.trim() : "";
      const includeRelocate = req.query.includeRelocate === "1";
      const excludeLocation = typeof req.query.excludeLocation === "string" ? req.query.excludeLocation.trim() : "";
      const minExp = req.query.minExp !== undefined && req.query.minExp !== "" ? Number(req.query.minExp) : null;
      const maxExp = req.query.maxExp !== undefined && req.query.maxExp !== "" ? Number(req.query.maxExp) : null;
      const minSalary = req.query.minSalary !== undefined && req.query.minSalary !== "" ? Number(req.query.minSalary) : null;
      const maxSalary = req.query.maxSalary !== undefined && req.query.maxSalary !== "" ? Number(req.query.maxSalary) : null;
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
      const activeInDays = req.query.activeInDays !== undefined && req.query.activeInDays !== "" ? Number(req.query.activeInDays) : null;
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "60"), 10) || 60));

      const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? "0"), 10) || 0);
      const compiledQuery = compileCandidateKeywordQuery(q, booleanMode, mandatory);
      if (compiledQuery.queryWarning) {
        res.status(200).json({
          candidates: [],
          total: 0,
          offset,
          limit,
          hasMore: false,
          queryWarning: compiledQuery.queryWarning,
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

      const discoverableScope: Prisma.CandidateProfileWhereInput = {
        OR: [
          { resumes: { some: {} } },
          { resumeText: { not: "" } },
          ...(orgId
            ? [
                { applications: { some: { job: { organizationId: orgId } } } },
                { messageThreads: { some: { organizationId: orgId } } },
              ]
            : []),
        ],
      };

      const andConditions: Prisma.CandidateProfileWhereInput[] = [discoverableScope];
      if (activeInDays && Number.isFinite(activeInDays) && activeInDays > 0) {
        andConditions.push({
          updatedAt: { gte: new Date(Date.now() - activeInDays * 86_400_000) },
        });
      }
      if (displayShow === "new") {
        andConditions.push({
          createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) },
        });
      }
      if (verifiedMobile) {
        andConditions.push({ phone: { not: "" } });
      }
      if (verifiedEmail) {
        andConditions.push({ user: { email: { not: "" } } });
      }
      if (attachedResume) {
        andConditions.push({ resumes: { some: {} } });
      }
      const callerOrg = orgId
        ? await prismaRead.organization.findUnique({ where: { id: orgId }, select: { name: true } })
        : null;
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN";

      // Fast path: Phase 3 Enterprise OpenSearch when configured and all requested filters are supported.
      const hasUnsupportedOsFilters = Boolean(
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
          workPermit,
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
          callerOrgName: callerOrg?.name,
          isSuperAdmin,
          requireDirectView: true,
          offset,
          limit,
        });

        if (osResult) {
          const hitIds = osResult.hits.map((h) => h.id);
          const rows: any[] =
            hitIds.length > 0
              ? await prismaRead.candidateProfile.findMany({
                  where: { id: { in: hitIds } },
                  include: {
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
                    applications: orgId
                      ? {
                          where: { job: { organizationId: orgId } },
                          orderBy: { updatedAt: "desc" },
                          take: 1,
                          select: { stage: true, matchScore: true, job: { select: { title: true } } },
                        }
                      : false,
                  },
                })
              : [];
          const rowById = new Map(rows.map((r) => [r.id, r]));
          const results = hitIds
            .map((id) => rowById.get(id))
            .filter((c): c is NonNullable<typeof c> => Boolean(c))
            .filter((c) => {
              const orgApp = Array.isArray(c.applications) ? c.applications[0] ?? null : null;
              return (
                isSuperAdmin ||
                Boolean(orgApp) ||
                isCandidateDiscoverableToOrg(c.privacyJson, callerOrg?.name, { requireDirectView: true })
              );
            })
            .map((c) => buildSearchCardSummary(c, c.resumes[0] ?? null, Array.isArray(c.applications) ? c.applications[0] ?? null : null));

          const filteredOutCount = Math.max(0, osResult.hits.length - results.length);
          const adjustedTotal = Math.max(offset + results.length, osResult.total - filteredOutCount);
          res.status(200).json({
            candidates: results,
            total: adjustedTotal,
            offset,
            limit,
            hasMore: osResult.hits.length === limit && offset + osResult.hits.length < osResult.total,
            engine: "opensearch",
            tookMs: osResult.tookMs,
            ...(osResult.nextCursor ? { nextCursor: osResult.nextCursor } : {}),
            ...(osResult.facets ? { facets: osResult.facets } : {}),
          });
          return;
        }
      }

      const matchesCandidate = (c: any): boolean => {
        const orgApp = Array.isArray(c.applications) ? c.applications[0] ?? null : null;
        if (!isSuperAdmin && !orgApp && !isCandidateDiscoverableToOrg(c.privacyJson, callerOrg?.name, { requireDirectView: true })) {
          return false;
        }
        const defResume = c.resumes[0] ?? null;
        const expArr = Array.isArray(c.experienceJson) ? c.experienceJson : [];
        const expText = expArr
          .map((e: unknown) => (e && typeof e === "object" ? Object.values(e as Record<string, unknown>).join(" ") : ""))
          .join(" ");
        const allSkills: string[] = c.skills.length > 0 ? c.skills : defResume?.primarySkills ?? [];
        const fullHaystack = [
          c.user.fullName,
          c.user.email,
          c.headline,
          c.city,
          c.summary,
          allSkills.join(" "),
          expText,
          c.resumeText,
          defResume?.title ?? "",
          defResume?.targetRole ?? "",
          defResume?.extractedText ?? "",
        ]
          .join(" ")
          .toLowerCase();

        const scopedHaystack =
          searchIn === "headline"
            ? `${c.user.fullName} ${c.headline} ${defResume?.title ?? ""} ${defResume?.targetRole ?? ""}`.toLowerCase()
            : searchIn === "skills"
              ? `${allSkills.join(" ")}`.toLowerCase()
              : searchIn === "experience"
                ? `${expText} ${c.summary}`.toLowerCase()
                : fullHaystack;

        if (!compiledQuery.isEmpty && !compiledQuery.matches(scopedHaystack)) return false;

        if (excludeTerms.some((t) => fullHaystack.includes(t))) return false;

        if (requiredSkills.length > 0) {
          const skillsText = `${allSkills.join(" ")} ${fullHaystack}`;
          if (!requiredSkills.every((sk) => skillsText.includes(sk))) return false;
        }

        if (locationTerms.length > 0) {
          const cityLower = (c.city || "").toLowerCase();
          const locMatch = locationTerms.some((loc) =>
            matchesSearchLocation(loc, cityLower, "") || (includeRelocate && fullHaystack.includes(loc)),
          );
          if (!locMatch) return false;
        }

        if (excludeLocTerms.some((loc) => matchesSearchLocation(loc, c.city || "", ""))) {
          return false;
        }

        const expYears = parseExperienceYears(c.headline, c.summary, c.experienceJson);
        if (minExp !== null && Number.isFinite(minExp)) {
          if (expYears === null || expYears < minExp) return false;
        }
        if (maxExp !== null && Number.isFinite(maxExp)) {
          if (expYears !== null && expYears > maxExp) return false;
        }

        if ((minSalary !== null && Number.isFinite(minSalary)) || (maxSalary !== null && Number.isFinite(maxSalary))) {
          const sal = parseSalaryLacs(c.currentCtc) ?? parseSalaryLacs(c.expectedCtc);
          if (sal === null) {
            if (!includeNoSalary) return false;
          } else {
            if (minSalary !== null && Number.isFinite(minSalary) && sal < minSalary) return false;
            if (maxSalary !== null && Number.isFinite(maxSalary) && sal > maxSalary) return false;
          }
        }

        if (company && !expText.toLowerCase().includes(company) && !fullHaystack.includes(company)) return false;
        if (excludeCompany) {
          const exComps = excludeCompany.split(",").map((s) => s.trim()).filter(Boolean);
          if (exComps.some((ec) => expText.toLowerCase().includes(ec) || fullHaystack.includes(ec))) return false;
        }
        if (department && !fullHaystack.includes(department)) return false;
        if (industry && !fullHaystack.includes(industry)) return false;
        if (designation) {
          const desigHaystack = `${c.headline} ${expText}`.toLowerCase();
          if (designationBoolean) {
            const dAst = parseBooleanAst(designation);
            if (!dAst || !evalBooleanAst(dAst, desigHaystack)) return false;
          } else if (!desigHaystack.includes(designation.toLowerCase())) {
            return false;
          }
        }
        if (noticePeriod && noticePeriod !== "any") {
          const npList = noticePeriod.split(",").map((s) => s.trim()).filter((s) => s && s !== "any");
          if (npList.length > 0) {
            const cNp = (c.noticePeriod || "").toLowerCase();
            const npMatch = npList.some((np) => {
              if (np === "0 - 15 days") return cNp.includes("immediate") || cNp.includes("15") || cNp.includes("0");
              if (np === "1 month") return cNp.includes("1 month") || cNp.includes("30");
              if (np === "2 months") return cNp.includes("2 month") || cNp.includes("60");
              if (np === "3 months") return cNp.includes("3 month") || cNp.includes("90");
              return cNp.includes(np);
            });
            if (!npMatch) return false;
          }
        }
        if (education && !fullHaystack.includes(education)) return false;
        if (ugQual && ugQual !== "any") {
          if (ugQual === "none") {
            if (/\b(b\.?tech|b\.?e|b\.?sc|b\.?com|bachelor|ug)\b/i.test(fullHaystack)) return false;
          } else if (!fullHaystack.includes(ugQual)) {
            return false;
          }
        }
        if (pgQual && pgQual !== "any") {
          if (pgQual === "none") {
            if (/\b(m\.?tech|m\.?e|m\.?sc|mba|mca|master|pg)\b/i.test(fullHaystack)) return false;
          } else if (!fullHaystack.includes(pgQual)) {
            return false;
          }
        }
        if (ppgQual && !fullHaystack.includes(ppgQual)) return false;
        if (gender && gender !== "all" && !fullHaystack.includes(gender)) return false;
        if (careerBreak && !fullHaystack.includes("career break") && !fullHaystack.includes("return")) return false;
        if (differentlyAbled && differentlyAbled !== "any" && !fullHaystack.includes(differentlyAbled)) return false;
        if (defence && defence !== "any" && !fullHaystack.includes(defence)) return false;
        if (candidateCategory && !fullHaystack.includes(candidateCategory)) return false;
        if (jobType && !fullHaystack.includes(jobType)) return false;
        if (employmentType && !fullHaystack.includes(employmentType)) return false;
        if (workPermit && !fullHaystack.includes(workPermit)) return false;
        if (displayShow === "new" && Date.now() - c.createdAt.getTime() > 30 * 86_400_000) return false;
        if (displayShow === "modified" && c.updatedAt.getTime() <= c.createdAt.getTime() + 1000) return false;
        if (verifiedMobile && !c.phone) return false;
        if (verifiedEmail && !c.user.email) return false;
        if (attachedResume && !defResume) return false;

        return true;
      };

      // Scan eligible candidates in stable keyset batches so profiles beyond 1,000 are never dropped (S05).
      const BATCH_SIZE = 250;
      let cursor: { updatedAt: Date; id: string } | null = null;
      let totalMatched = 0;
      const pageItems: any[] = [];

      while (true) {
        const batchWhere: Prisma.CandidateProfileWhereInput = cursor
          ? {
              AND: [
                ...andConditions,
                {
                  OR: [
                    { updatedAt: { lt: cursor.updatedAt } },
                    { updatedAt: cursor.updatedAt, id: { lt: cursor.id } },
                  ],
                },
              ],
            }
          : { AND: andConditions };

        const batch: any[] = await prismaRead.candidateProfile.findMany({
          where: batchWhere,
          include: {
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
                extractedText: true,
                updatedAt: true,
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
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: BATCH_SIZE,
        });

        for (const c of batch) {
          if (matchesCandidate(c)) {
            if (totalMatched >= offset && pageItems.length < limit) {
              pageItems.push(c);
            }
            totalMatched += 1;
          }
        }

        if (batch.length < BATCH_SIZE) break;
        const last = batch[batch.length - 1];
        cursor = { updatedAt: last.updatedAt, id: last.id };
      }

      const results = pageItems.map((c) =>
        buildSearchCardSummary(
          c,
          c.resumes[0] ?? null,
          Array.isArray(c.applications) ? c.applications[0] ?? null : null,
        ),
      );

      res.status(200).json({
        candidates: results,
        total: totalMatched,
        offset,
        limit,
        hasMore: offset + results.length < totalMatched,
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
          reason: stage === "Hired" || stage === "Joined" ? "CANDIDATE_HIRED" : "HIRE_REVERTED",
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

const privacySchema = z.object({
  visibilityMode: z.enum(["active", "stealth", "private"]).default("stealth"),
  blockedCompanies: z.array(z.string().trim().max(120)).max(50).default([]),
  dpdpConsents: z
    .object({
      allowAiMatching: z.boolean().default(true),
      allowWhatsAppOutreach: z.boolean().default(true),
      allowRecruiterDirectView: z.boolean().default(true),
      allowSalaryBenchmarking: z.boolean().default(true),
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
    const existingPrivacyRow = await prisma.candidateProfile.findUnique({
      where: { id: candidateId },
      select: { privacyJson: true },
    });
    const existingPrivacy =
      existingPrivacyRow?.privacyJson &&
      typeof existingPrivacyRow.privacyJson === "object" &&
      !Array.isArray(existingPrivacyRow.privacyJson)
        ? (existingPrivacyRow.privacyJson as Record<string, unknown>)
        : {};
    const consentStamped = {
      ...existingPrivacy,
      ...parsed.data,
      consentedAt: new Date().toISOString(),
      consentVersion: "2026-12",
    };
    const updated = await prisma.candidateProfile.update({
      where: { id: candidateId },
      data: { privacyJson: JSON.parse(JSON.stringify(consentStamped)) },
      select: { privacyJson: true },
    });
    if (isOpenSearchConfigured() || isQdrantConfigured()) {
      await enqueueOutboxEvent(prisma, "candidate.indexed", {
        candidateId,
        reason: "privacy_updated",
      }).catch(() => undefined);
    }
    await prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: "PRIVACY_CONSENT_UPDATED",
        targetType: "CandidateProfile",
        targetId: candidateId,
        metadata: {
          consentVersion: consentStamped.consentVersion,
          visibilityMode: parsed.data.visibilityMode ?? null,
          blockedCount: parsed.data.blockedCompanies?.length ?? 0,
          dpdpConsents: parsed.data.dpdpConsents ?? null,
        },
      },
    }).catch(() => undefined);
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

router.post("/me/saved-jobs", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const jobId = typeof req.body?.jobId === "string" ? req.body.jobId.trim() : "";
  if (!jobId) {
    res.status(400).json({ error: "jobId is required" });
    return;
  }
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const job = await prisma.job.findFirst({
      where: {
        id: jobId,
        status: "ACTIVE",
        organization: { status: { in: ["ACTIVE", "TRIAL"] } },
      },
      select: { id: true },
    });
    if (!job) {
      res.status(404).json({ error: "Active job not found" });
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
      if (!exists && current.length >= 200) {
        return { limitReached: true as const, savedJobIds: current, saved: false };
      }
      const next = exists ? current.filter((id) => id !== jobId) : [...current, jobId];
      await tx.candidateProfile.update({
        where: { id: candidateId },
        data: { savedJobIds: next },
      });
      return { limitReached: false as const, savedJobIds: next, saved: !exists };
    });
    if (result.limitReached) {
      res.status(400).json({ error: "You can save up to 200 jobs" });
      return;
    }
    res.status(200).json({ savedJobIds: result.savedJobIds, saved: result.saved });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/saved-jobs:post");
  }
});

// POST /api/candidates/me/talent-pool-optin — Post-rejection DPDP talent pool opt-in (#269)
router.post("/me/talent-pool-optin", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const optIn = typeof req.body?.optIn === "boolean" ? req.body.optIn : null;
  if (optIn === null) {
    res.status(400).json({ error: "optIn boolean is required" });
    return;
  }
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const existing = await prisma.candidateProfile.findUnique({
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
    await prisma.candidateProfile.update({
      where: { id: candidateId },
      data: { privacyJson: JSON.parse(JSON.stringify(nextPrivacy)) },
    });
    await prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: optIn ? "TALENT_POOL_OPT_IN" : "TALENT_POOL_OPT_OUT",
        targetType: "CandidateProfile",
        targetId: candidateId,
        metadata: { optIn },
      },
    }).catch(() => undefined);
    res.status(200).json({ ok: true, allowTalentPoolRediscovery: optIn });
  } catch (err) {
    handleRouteError(res, err, "candidates/me/talent-pool-optin");
  }
});

// GET /api/candidates/me/extended-profile — Load extended profile fields from DB (DF-29)
router.get("/me/extended-profile", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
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
    const existing = await prisma.candidateProfile.findUnique({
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
    await prisma.candidateProfile.update({
      where: { id: candidateId },
      data: { parsedMetaJson: JSON.parse(JSON.stringify(nextMeta)) },
    });
    if (isOpenSearchConfigured() || isQdrantConfigured()) {
      await enqueueOutboxEvent(prisma, "candidate.indexed", {
        candidateId,
        reason: "extended_profile_updated",
      }).catch(() => undefined);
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

      res.status(200).json({
        candidate: {
          id: candidate.id,
          fullName: candidate.user.fullName,
          email: candidate.user.email,
          phone: candidate.phone || "",
          headline: candidate.headline || defResume?.targetRole || "Candidate",
          city: candidate.city || "",
          noticePeriod: candidate.noticePeriod || "",
          currentCtc: candidate.currentCtc || "",
          expectedCtc: candidate.expectedCtc || "",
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
          hasResume: Boolean(defResume || candidate.resumeText),
          defaultResumeId: defResume?.id ?? null,
          defaultResumeTitle: defResume?.title ?? null,
          defaultResumeFileName: defResume?.fileName ?? null,
          createdAt: candidate.createdAt,
          updatedAt: candidate.updatedAt,
          resumes: candidate.resumes.map((r) => {
            const lower = (r.fileName || "").toLowerCase();
            const isPdf = lower.endsWith(".pdf");
            const needsOcr = meta.needsOcr === true || (isPdf && !r.extractedText.trim());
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

export default router;
