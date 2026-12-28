import { Router, type Request } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { getEffectiveAISettings } from "../services/aiProvider";
import { embedText } from "../services/embeddingService";
import {
  normalizeSkill,
  scoreCandidateForJob,
} from "../services/intelligenceEngine";
import { ragAnswer } from "../services/ragSearch";

const router = Router();

const EMPLOYER_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
] as const;

const DEFAULT_CONFIG = {
  skillWeight: 40,
  semanticWeight: 25,
  experienceWeight: 15,
  locationWeight: 10,
  salaryWeight: 10,
  autoShortlistThreshold: 80,
  interviewThreshold: 65,
  autoRejectThreshold: 35,
};

router.use(requireAuth, requireRole(...EMPLOYER_ROLES));

function resolveOrgId(req: Express.Request): string | null {
  return req.user?.organizationId ?? null;
}

async function getOrgConfig(organizationId: string | null) {
  const existing = organizationId
    ? await prisma.algorithmConfig.findFirst({ where: { organizationId } })
    : await prisma.algorithmConfig.findFirst({ where: { organizationId: null } });
  return existing ?? { id: null, organizationId, ...DEFAULT_CONFIG };
}

async function getOrgHistoryCount(organizationId: string | null): Promise<number> {
  return prisma.application.count({
    where: {
      stage: { in: ["Hired", "Joined"] },
      ...(organizationId ? { job: { organizationId } } : {}),
    },
  });
}

function resolveRequestedOrgId(req: Request): string | null {
  if (req.user!.role === "SUPER_ADMIN") {
    const queryOrg =
      typeof req.query.organizationId === "string" && req.query.organizationId.trim()
        ? req.query.organizationId.trim()
        : null;
    const bodyOrg =
      typeof (req.body as { organizationId?: unknown } | undefined)?.organizationId === "string" &&
      (req.body as { organizationId: string }).organizationId.trim()
        ? (req.body as { organizationId: string }).organizationId.trim()
        : null;
    return queryOrg || bodyOrg || null;
  }
  return resolveOrgId(req);
}

// GET /api/intelligence/config
router.get("/config", async (req, res) => {
  try {
    const orgId = resolveRequestedOrgId(req);
    const config = await getOrgConfig(orgId);
    res.json({ config });
  } catch (err) {
    console.error("[intelligence] GET /config error:", err);
    res.status(500).json({ error: "Failed to load algorithm configuration" });
  }
});

// PUT /api/intelligence/config
const updateConfigSchema = z
  .object({
    skillWeight: z.number().int().min(0).max(100),
    semanticWeight: z.number().int().min(0).max(100),
    experienceWeight: z.number().int().min(0).max(100),
    locationWeight: z.number().int().min(0).max(100),
    salaryWeight: z.number().int().min(0).max(100),
    autoShortlistThreshold: z.number().int().min(1).max(100),
    interviewThreshold: z.number().int().min(1).max(99),
    autoRejectThreshold: z.number().int().min(0).max(98),
  })
  .refine(
    (d) =>
      d.skillWeight +
        d.semanticWeight +
        d.experienceWeight +
        d.locationWeight +
        d.salaryWeight ===
      100,
    { message: "Weights must sum to exactly 100" },
  )
  .refine(
    (d) =>
      d.autoRejectThreshold < d.interviewThreshold &&
      d.interviewThreshold < d.autoShortlistThreshold,
    {
      message:
        "Thresholds must satisfy autoRejectThreshold < interviewThreshold < autoShortlistThreshold",
    },
  );

router.put("/config", requireRole("COMPANY_ADMIN", "SUPER_ADMIN"), async (req, res) => {
  const parsed = updateConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid configuration payload",
      issues: parsed.error.issues,
    });
    return;
  }

  try {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = resolveRequestedOrgId(req);
    if (!isSuperAdmin && !orgId) {
      res.status(403).json({ error: "Organization membership is required to update algorithm configuration." });
      return;
    }
    const saved = await prisma.$transaction(async (tx) => {
      const existing = orgId
        ? await tx.algorithmConfig.findFirst({ where: { organizationId: orgId } })
        : await tx.algorithmConfig.findFirst({ where: { organizationId: null } });

      const config = existing
        ? await tx.algorithmConfig.update({
            where: { id: existing.id },
            data: parsed.data,
          })
        : await tx.algorithmConfig.create({
            data: {
              organizationId: orgId,
              ...parsed.data,
            },
          });

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "ALGORITHM_CONFIG_UPDATED",
          targetType: "AlgorithmConfig",
          targetId: config.id,
          metadata: {
            organizationId: orgId,
            ...parsed.data,
          },
        },
      });

      return config;
    });

    res.json({ config: saved });
  } catch (err) {
    console.error("[intelligence] PUT /config error:", err);
    res.status(500).json({ error: "Failed to save algorithm configuration" });
  }
});

// POST /api/intelligence/score-preview
const scorePreviewSchema = z.object({
  candidateId: z.string().min(1).max(120),
  jobId: z.string().min(1).max(120),
});

router.post("/score-preview", async (req, res) => {
  const parsed = scorePreviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "candidateId and jobId are required" });
    return;
  }

  try {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = resolveOrgId(req);

    const job = await prisma.job.findFirst({
      where: {
        id: parsed.data.jobId,
        ...(isSuperAdmin ? {} : orgId ? { organizationId: orgId } : { id: "__none__" }),
      },
    });

    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const candidate = await prisma.candidateProfile.findFirst({
      where: {
        id: parsed.data.candidateId,
        ...(isSuperAdmin
          ? {}
          : orgId
            ? { applications: { some: { job: { organizationId: orgId } } } }
            : { id: "__none__" }),
      },
      include: {
        user: { select: { fullName: true, email: true } },
        resumeChunks: { select: { section: true, text: true, embedding: true } },
      },
    });

    if (!candidate) {
      res.status(404).json({ error: "Candidate not found" });
      return;
    }

    const [config, feedbacks, orgHistoryCount] = await Promise.all([
      getOrgConfig(job.organizationId),
      prisma.interviewFeedback.findMany({
        where: {
          interview: {
            candidateId: candidate.id,
            application: { jobId: job.id },
          },
        },
        select: {
          technicalScore: true,
          problemSolvingScore: true,
          communicationScore: true,
          cultureScore: true,
          recommendation: true,
        },
        take: 200,
      }),
      getOrgHistoryCount(job.organizationId),
    ]);

    const result = scoreCandidateForJob(
      candidate,
      job,
      config,
      feedbacks,
      orgHistoryCount,
    );

    res.json({
      candidateId: candidate.id,
      jobId: job.id,
      ...result,
    });
  } catch (err) {
    console.error("[intelligence] POST /score-preview error:", err);
    res.status(500).json({ error: "Failed to compute score preview" });
  }
});

// GET /api/intelligence/rank-candidates/:jobId
router.get("/rank-candidates/:jobId", async (req, res) => {
  try {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = resolveOrgId(req);
    const rawPage = req.query.page !== undefined && req.query.page !== "" ? Number(req.query.page) : 1;
    const rawLimit = req.query.limit !== undefined && req.query.limit !== "" ? Number(req.query.limit) : 20;
    if (!Number.isFinite(rawPage) || rawPage < 1 || !Number.isFinite(rawLimit) || rawLimit < 1) {
      res.status(400).json({ error: "page and limit must be positive numbers" });
      return;
    }
    const page = Math.floor(rawPage);
    const limit = Math.min(50, Math.floor(rawLimit));

    const job = await prisma.job.findFirst({
      where: {
        id: req.params.jobId,
        ...(isSuperAdmin ? {} : orgId ? { organizationId: orgId } : { id: "__none__" }),
      },
    });

    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    // Embed job once if jobEmbedding is not yet populated
    let jobEmbedding = Array.isArray(job.jobEmbedding) ? (job.jobEmbedding as number[]) : [];
    if (jobEmbedding.length === 0) {
      const settings = await getEffectiveAISettings(job.organizationId);
      const jobText = `${job.title} ${job.skills.join(" ")} ${job.description}`.trim();
      jobEmbedding = await embedText(jobText, settings);
      if (jobEmbedding.length > 0) {
        void prisma.job
          .update({
            where: { id: job.id },
            data: { jobEmbedding },
          })
          .catch((persistErr) => {
            console.warn("[intelligence] Failed to persist jobEmbedding:", persistErr);
          });
      }
    }
    const jobWithVec = { ...job, jobEmbedding };

    const [config, orgHistoryCount, applications] = await Promise.all([
      getOrgConfig(job.organizationId),
      getOrgHistoryCount(job.organizationId),
      prisma.application.findMany({
        where: { jobId: job.id },
        orderBy: { createdAt: "desc" },
        // Ranking loads resumes and embeddings per candidate in memory.
        // Unbounded, one popular job is enough to exhaust the process.
        take: 500,
        include: {
          candidate: {
            include: {
              user: { select: { fullName: true, email: true } },
              resumeChunks: { select: { section: true, text: true, embedding: true } },
            },
          },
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
      }),
    ]);

    const ranked = applications
      .map((app) => {
        const feedbacks = app.interviews.flatMap((iv) => iv.feedbacks);
        const breakdown = scoreCandidateForJob(
          app.candidate,
          jobWithVec,
          config,
          feedbacks,
          orgHistoryCount,
        );
        return {
          applicationId: app.id,
          candidateId: app.candidateId,
          fullName: app.candidate.user.fullName,
          email: app.candidate.user.email,
          headline: app.candidate.headline,
          city: app.candidate.city,
          stage: app.stage,
          noticePeriod: app.candidate.noticePeriod,
          expectedCtc: app.candidate.expectedCtc,
          ...breakdown,
        };
      })
      .sort((a, b) => b.score - a.score);

    const total = ranked.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    res.json({
      jobId: job.id,
      jobTitle: job.title,
      total,
      page,
      limit,
      totalPages,
      candidates: ranked.slice(offset, offset + limit),
    });
  } catch (err) {
    console.error("[intelligence] GET /rank-candidates error:", err);
    res.status(500).json({ error: "Failed to rank candidates" });
  }
});

// GET /api/intelligence/predictions
router.get("/predictions", async (req, res) => {
  try {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = resolveRequestedOrgId(req);

    const [config, orgHistoryCount, applications] = await Promise.all([
      getOrgConfig(orgId),
      getOrgHistoryCount(orgId),
      prisma.application.findMany({
        where: {
          stage: { notIn: ["Rejected", "Withdrawn", "Hired", "Joined"] },
          ...(orgId ? { job: { organizationId: orgId } } : isSuperAdmin ? {} : { id: "__none__" }),
        },
        include: {
          job: true,
          candidate: {
            include: {
              user: { select: { fullName: true, email: true } },
              resumeChunks: { select: { section: true, text: true, embedding: true } },
            },
          },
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
        take: 100,
        orderBy: { updatedAt: "desc" },
      }),
    ]);

    const items = applications.map((app) => {
      const feedbacks = app.interviews.flatMap((iv) => iv.feedbacks);
      const result = scoreCandidateForJob(
        app.candidate,
        app.job,
        config,
        feedbacks,
        orgHistoryCount,
      );
      return {
        applicationId: app.id,
        candidateId: app.candidateId,
        candidateName: app.candidate.user.fullName,
        jobId: app.jobId,
        jobTitle: app.job.title,
        stage: app.stage,
        score: result.score,
        ...result.predictions,
      };
    });

    const count = items.length;
    const avgOfferAcceptanceProb =
      count > 0
        ? Math.round(items.reduce((s, i) => s + i.offerAcceptanceProb, 0) / count)
        : 0;
    const avgPredictedTthDays =
      count > 0
        ? Math.round(items.reduce((s, i) => s + i.estimatedTthDays, 0) / count)
        : 0;
    const highDropoutRiskCount = items.filter(
      (i) => i.dropoutRisk.level === "High",
    ).length;

    const predictionBasis =
      orgHistoryCount >= 10
        ? "Org Calibrated"
        : `Heuristic Baseline (${orgHistoryCount}/10 org records)`;

    res.json({
      orgHistoryCount,
      predictionBasis,
      summary: {
        activePipelineCount: count,
        avgOfferAcceptanceProb,
        avgPredictedTthDays,
        highDropoutRiskCount,
      },
      predictions: items,
    });
  } catch (err) {
    console.error("[intelligence] GET /predictions error:", err);
    res.status(500).json({ error: "Failed to compute hiring predictions" });
  }
});

// POST /api/intelligence/rag-ask
const ragAskSchema = z.object({
  query: z.string().trim().min(2, "Query must be at least 2 characters").max(2000),
});

router.post("/rag-ask", async (req, res) => {
  const parsed = ragAskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid query" });
    return;
  }

  try {
    const result = await ragAnswer(
      parsed.data.query,
      resolveRequestedOrgId(req),
      req.user!.role === "SUPER_ADMIN",
    );
    res.json(result);
  } catch (err) {
    console.error("[intelligence] POST /rag-ask error:", err);
    res.status(500).json({ error: "Failed to answer RAG query" });
  }
});

// GET /api/intelligence/tags
router.get("/tags", async (req, res) => {
  try {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = resolveRequestedOrgId(req);

    const profiles = await prisma.candidateProfile.findMany({
      where: orgId
        ? { applications: { some: { job: { organizationId: orgId } } } }
        : isSuperAdmin
          ? undefined
          : { id: "__none__" },
      select: { skills: true },
      orderBy: { updatedAt: "desc" },
      take: 1000,
    });

    const counts = new Map<string, number>();
    for (const p of profiles) {
      const seenInProfile = new Set<string>();
      for (const rawSkill of p.skills) {
        const norm = normalizeSkill(rawSkill);
        if (norm && !seenInProfile.has(norm)) {
          seenInProfile.add(norm);
          counts.set(norm, (counts.get(norm) ?? 0) + 1);
        }
      }
    }

    const tags = Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

    res.json({ totalCandidates: profiles.length, tags });
  } catch (err) {
    console.error("[intelligence] GET /tags error:", err);
    res.status(500).json({ error: "Failed to aggregate skill tags" });
  }
});

export default router;
