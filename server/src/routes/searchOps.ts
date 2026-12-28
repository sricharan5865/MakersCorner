import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { getOutboxStats } from "../lib/outboxWorker";
import { handleRouteError } from "../lib/routeHelpers";
import {
  backfillEnterpriseSearchIndexes,
  getEnterpriseSearchStatus,
  runHybridEnterpriseSearch,
} from "../services/enterpriseSearch";
import { searchCandidatesRAG } from "../services/ragSearch";

const router = Router();

const hybridSearchSchema = z.object({
  query: z.string().trim().min(1).max(400),
  city: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(50).optional(),
  booleanMode: z.boolean().optional(),
  mandatory: z.boolean().optional(),
});

const hybridSearchLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  message: "Too many search requests. Please slow down.",
  keyGenerator: (req) => `search-ops:hybrid:${req.user?.id ?? getClientIp(req)}`,
});

const quickSuggestLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  message: "Too many suggestion requests. Please slow down.",
  keyGenerator: (req) => `search-ops:quick-suggest:${req.user?.id ?? getClientIp(req)}`,
});

const quickSuggestQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  limit: z.coerce.number().int().min(1).max(20).optional().default(8),
});

const reindexSchema = z.object({
  batchSize: z.number().int().min(10).max(500).optional(),
});

const REINDEX_ADVISORY_LOCK_KEY = 928471023;

router.get(
  "/status",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
      const searchStatus = await getEnterpriseSearchStatus();
      if (!isSuperAdmin) {
        // Do not leak global corpus counts, raw backend errors, or cross-tenant
        // outbox metrics to individual company admins.
        res.status(200).json({
          activeMode: searchStatus.activeMode,
          readReplica: { configured: searchStatus.readReplica.configured },
          opensearch: {
            configured: searchStatus.opensearch.configured,
            healthy: searchStatus.opensearch.healthy,
          },
          qdrant: {
            configured: searchStatus.qdrant.configured,
            healthy: searchStatus.qdrant.healthy,
          },
        });
        return;
      }
      const outbox = await getOutboxStats();
      res.status(200).json({ ...searchStatus, outbox });
    } catch (err) {
      handleRouteError(res, err, "search-ops/status");
    }
  },
);

router.post(
  "/reindex",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = reindexSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid reindex payload", issues: parsed.error.issues });
      return;
    }
    const batchSize = parsed.data.batchSize ?? 100;

    try {
      const outcome = await prisma.$transaction(
        async (tx) => {
          const lockRows = await tx.$queryRaw<Array<{ locked: boolean }>>`
            SELECT pg_try_advisory_xact_lock(${REINDEX_ADVISORY_LOCK_KEY}) AS locked
          `;
          if (!lockRows[0]?.locked) {
            return { locked: false as const };
          }
          const result = await backfillEnterpriseSearchIndexes(batchSize);
          await tx.auditLog.create({
            data: {
              actorId: req.user!.id,
              action: "SEARCH_REINDEX_TRIGGERED",
              targetType: "SearchIndex",
              targetId: "global",
              metadata: { batchSize, ok: result.ok },
            },
          });
          return { locked: true as const, result };
        },
        { maxWait: 5_000, timeout: 300_000 },
      );

      if (!outcome.locked) {
        res.status(409).json({ error: "A search reindex is already in progress." });
        return;
      }
      res.status(outcome.result.ok ? 200 : 207).json(outcome.result);
    } catch (err) {
      handleRouteError(res, err, "search-ops/reindex");
    }
  },
);

router.post(
  "/hybrid",
  requireAuth,
  requireRole(
    "RECRUITER",
    "HIRING_MANAGER",
    "COMPANY_ADMIN",
    "SUPER_ADMIN",
  ),
  hybridSearchLimiter,
  async (req: Request, res: Response) => {
    try {
      const parsed = hybridSearchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid hybrid search request", issues: parsed.error.issues });
        return;
      }
      const { query, city, limit, booleanMode, mandatory } = parsed.data;
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
      const organizationId = req.user!.organizationId ?? null;

      const enterprise = await runHybridEnterpriseSearch({
        query,
        city,
        limit,
        organizationId,
        isSuperAdmin,
        searchParams: { booleanMode, mandatory },
      });

      if (enterprise.engine !== "unavailable") {
        res.status(200).json({
          engine: enterprise.engine,
          tookMs: enterprise.tookMs,
          total: enterprise.results.length,
          results: enterprise.results,
        });
        return;
      }

      // Graceful fallback to existing PostgreSQL BM25 + embedding RAG search.
      const start = Date.now();
      const fallback = await searchCandidatesRAG({
        query,
        organizationId,
        isSuperAdmin,
        limit: limit ?? 20,
      });
      res.status(200).json({
        engine: "postgres-rag-fallback",
        degradedFilters: Boolean(city || booleanMode || mandatory),
        tookMs: Date.now() - start,
        total: fallback.length,
        results: fallback,
      });
    } catch (err) {
      handleRouteError(res, err, "search-ops/hybrid");
    }
  },
);

router.get(
  "/quick-suggest",
  requireAuth,
  quickSuggestLimiter,
  async (req: Request, res: Response) => {
    const parsed = quickSuggestQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid quick-suggest query parameters" });
      return;
    }

    const { q, limit } = parsed.data;
    const user = req.user!;
    const isSuperAdmin = user.role === "SUPER_ADMIN";
    const isCandidate = user.role === "CANDIDATE";
    const isEmployer = !isSuperAdmin && !isCandidate;

    if (isEmployer && (!user.organizationId || user.organizationId.startsWith("demo-"))) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const jobTake = isCandidate ? limit : Math.ceil(limit / 2);
    const candidateTake = isCandidate ? 0 : Math.max(0, limit - jobTake) || Math.ceil(limit / 2);

    try {
      const jobWhere: Prisma.JobWhereInput = {
        ...(isCandidate
          ? { status: "ACTIVE", organization: { status: { in: ["ACTIVE", "TRIAL"] } } }
          : isEmployer
            ? { organizationId: user.organizationId! }
            : {}),
        ...(q
          ? {
              OR: [
                { title: { contains: q, mode: "insensitive" } },
                { department: { contains: q, mode: "insensitive" } },
                { location: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      };

      const candidateOrgScope: Prisma.CandidateProfileWhereInput = isEmployer
        ? {
            OR: [
              { applications: { some: { job: { organizationId: user.organizationId! } } } },
              { messageThreads: { some: { organizationId: user.organizationId! } } },
            ],
          }
        : {};

      const candidateWhere: Prisma.CandidateProfileWhereInput = q
        ? {
            AND: [
              candidateOrgScope,
              {
                OR: [
                  { user: { fullName: { contains: q, mode: "insensitive" } } },
                  { headline: { contains: q, mode: "insensitive" } },
                  { city: { contains: q, mode: "insensitive" } },
                ],
              },
            ],
          }
        : candidateOrgScope;

      const [jobs, candidates] = await Promise.all([
        prisma.job.findMany({
          where: jobWhere,
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: jobTake,
          select: {
            id: true,
            title: true,
            department: true,
            location: true,
            salaryDisplay: true,
            status: true,
          },
        }),
        candidateTake > 0
          ? prisma.candidateProfile.findMany({
              where: candidateWhere,
              orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
              take: candidateTake,
              select: {
                id: true,
                headline: true,
                city: true,
                user: { select: { fullName: true } },
              },
            })
          : Promise.resolve([]),
      ]);

      const suggestions = [
        ...candidates.map((c) => ({
          id: c.id,
          title: c.user.fullName || "Candidate",
          subtitle: [c.headline || "Candidate", c.city].filter(Boolean).join(" · "),
          type: "candidate" as const,
          href: `/employer/candidates/${encodeURIComponent(c.id)}`,
        })),
        ...jobs.map((j) => ({
          id: j.id,
          title: j.title,
          subtitle: [j.department, j.location, j.salaryDisplay].filter(Boolean).join(" · "),
          type: "job" as const,
          href: isCandidate
            ? `/candidate/jobs?jobId=${encodeURIComponent(j.id)}`
            : `/employer/jobs?jobId=${encodeURIComponent(j.id)}`,
        })),
      ].slice(0, limit);

      res.status(200).json({ suggestions });
    } catch (err) {
      handleRouteError(res, err, "search-ops/quick-suggest");
    }
  },
);

export default router;
