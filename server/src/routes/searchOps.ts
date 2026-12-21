import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/auth";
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

const reindexSchema = z.object({
  batchSize: z.number().int().min(10).max(500).optional(),
});

router.get(
  "/status",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (_req: Request, res: Response) => {
    try {
      const [searchStatus, outbox] = await Promise.all([
        getEnterpriseSearchStatus(),
        getOutboxStats(),
      ]);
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
    try {
      const parsed = reindexSchema.safeParse(req.body ?? {});
      const batchSize = parsed.success ? (parsed.data.batchSize ?? 100) : 100;
      const result = await backfillEnterpriseSearchIndexes(batchSize);
      res.status(result.ok ? 200 : 207).json(result);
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
    "INTERVIEWER",
    "COMPANY_ADMIN",
    "SUPER_ADMIN",
  ),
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
        tookMs: Date.now() - start,
        total: fallback.length,
        results: fallback,
      });
    } catch (err) {
      handleRouteError(res, err, "search-ops/hybrid");
    }
  },
);

export default router;
