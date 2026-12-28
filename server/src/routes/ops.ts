import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { processDueDeletionRequests } from "../lib/deletionWorker";
import { requireAuth, requireRole } from "../middleware/auth";
import { handleRouteError } from "../lib/routeHelpers";
import { calculateBulkScoringCapacity } from "../services/aiProvider";
import {
  matchAutomationRules,
  normalizeAutomationRules,
  type NormalizedAutomationRule,
} from "../services/automationRunner";

const router = Router();

// All operations endpoints are restricted to SUPER_ADMIN.
router.use(requireAuth, requireRole("SUPER_ADMIN"));

function formatAgeLabel(ageMs: number): string {
  const totalMinutes = Math.max(0, Math.floor(ageMs / 60_000));
  if (totalMinutes < 1) return "<1m";
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

/**
 * GET /api/ops/outbox — Durable event outbox / dead-letter queue inspector (IMP-102).
 */
router.get("/outbox", async (req, res) => {
  try {
    const statusFilter = typeof req.query.status === "string" && req.query.status.trim()
      ? req.query.status.trim().toUpperCase()
      : undefined;

    const [counts, items, oldestPendingRow] = await Promise.all([
      prisma.domainEventOutbox.groupBy({
        by: ["status"],
        _count: { _all: true },
      }),
      prisma.domainEventOutbox.findMany({
        where: statusFilter ? { status: statusFilter } : undefined,
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          event: true,
          idempotencyKey: true,
          status: true,
          attempts: true,
          nextAttemptAt: true,
          lastError: true,
          processedAt: true,
          createdAt: true,
        },
      }),
      prisma.domainEventOutbox.findFirst({
        where: { status: "PENDING" },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          event: true,
          createdAt: true,
        },
      }),
    ]);

    const summary = counts.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = row._count._all;
      return acc;
    }, {});

    const oldestPending = oldestPendingRow
      ? (() => {
          const ageMs = Math.max(0, Date.now() - oldestPendingRow.createdAt.getTime());
          return {
            id: oldestPendingRow.id,
            event: oldestPendingRow.event,
            createdAt: oldestPendingRow.createdAt.toISOString(),
            ageMs,
            ageLabel: formatAgeLabel(ageMs),
          };
        })()
      : null;

    res.json({ summary, items, oldestPending });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/outbox");
  }
});

const SENSITIVE_PREVIEW_KEY = /token|secret|password|apikey|api_key|authorization|cookie/i;

function describeOutboxDownstreamAction(eventName: string): string {
  const normalized = eventName.trim().toLowerCase();
  if (normalized.includes("search") || normalized.includes("index") || normalized.includes("reindex")) {
    return "Syncs candidate/job documents to search & vector indices (OpenSearch / Qdrant).";
  }
  if (normalized.includes("email") || normalized.includes("notification")) {
    return "Dispatches downstream email or in-app notification delivery.";
  }
  if (normalized.includes("whatsapp") || normalized.includes("nvite")) {
    return "Dispatches WhatsApp or NVite outreach message via configured provider.";
  }
  if (normalized.includes("application") || normalized.includes("stage")) {
    return "Propagates application stage transition side-effects and audit updates.";
  }
  if (normalized.includes("candidate") || normalized.includes("profile")) {
    return "Recomputes candidate profile indexing and matching state.";
  }
  if (normalized.includes("webhook")) {
    return "Delivers signed webhook callback to configured external endpoint.";
  }
  return `Re-queues "${eventName}" for the domain event outbox worker to re-execute its registered handler.`;
}

function summarizeOutboxPayload(payload: unknown): Record<string, string | number | boolean | null> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { value: payload === null || payload === undefined ? null : String(payload).slice(0, 200) };
  }
  const summary: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>).slice(0, 20)) {
    if (SENSITIVE_PREVIEW_KEY.test(key)) {
      summary[key] = "[REDACTED]";
      continue;
    }
    if (value === null || value === undefined) {
      summary[key] = null;
    } else if (typeof value === "string") {
      summary[key] = value.length > 160 ? `${value.slice(0, 157)}...` : value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      summary[key] = value;
    } else if (Array.isArray(value)) {
      summary[key] = `[${value.length} item${value.length === 1 ? "" : "s"}]`;
    } else {
      summary[key] = "{object}";
    }
  }
  return summary;
}

/**
 * GET /api/ops/outbox/:id/preview — Preview downstream action, target payload summary,
 * and prior delivery error/receipt before retrying a failed/dead outbox event (MC-301).
 */
router.get("/outbox/:id/preview", async (req, res) => {
  try {
    const id = z.string().min(1).max(120).parse(req.params.id);
    const item = await prisma.domainEventOutbox.findUnique({
      where: { id },
    });
    if (!item) {
      res.status(404).json({ error: "Outbox event not found." });
      return;
    }

    res.json({
      preview: {
        id: item.id,
        event: item.event,
        status: item.status,
        idempotencyKey: item.idempotencyKey,
        attempts: item.attempts,
        nextAttemptAt: item.nextAttemptAt.toISOString(),
        processedAt: item.processedAt ? item.processedAt.toISOString() : null,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
        downstreamAction: describeOutboxDownstreamAction(item.event),
        payloadSummary: summarizeOutboxPayload(item.payload),
        lastError: item.lastError ?? null,
        canRetry: item.status === "FAILED" || item.status === "DEAD",
        deliveryReceipt: {
          status: item.status,
          attempts: item.attempts,
          idempotencyKey: item.idempotencyKey,
          processedAt: item.processedAt ? item.processedAt.toISOString() : null,
        },
      },
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/outbox/:id/preview");
  }
});

/**
 * POST /api/ops/outbox/:id/retry — Re-queue a failed/dead-letter outbox event (IMP-102, S-009).
 */
router.post("/outbox/:id/retry", async (req, res) => {
  try {
    const id = z.string().min(1).max(120).parse(req.params.id);
    const existing = await prisma.domainEventOutbox.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: "Outbox event not found." });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.domainEventOutbox.updateMany({
        where: { id, status: { in: ["FAILED", "DEAD"] } },
        data: {
          status: "PENDING",
          attempts: 0,
          nextAttemptAt: new Date(),
          lastError: null,
        },
      });

      if (result.count === 0) {
        return null;
      }

      const event = await tx.domainEventOutbox.findUnique({
        where: { id },
        select: { id: true, event: true, status: true, attempts: true, nextAttemptAt: true },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.user?.id ?? null,
          action: "OUTBOX_EVENT_RETRIED",
          targetType: "DomainEventOutbox",
          targetId: id,
          metadata: { event: existing.event, previousStatus: existing.status },
        },
      });

      return event;
    });

    if (!updated) {
      res.status(409).json({
        error: `Only FAILED or DEAD outbox events can be retried (current status: ${existing.status}).`,
      });
      return;
    }

    res.json({ event: updated });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/outbox/:id/retry");
  }
});

/**
 * POST /api/ops/outbox/retry-all-failed — Bulk re-queue FAILED/DEAD events (IMP-102).
 */
router.post("/outbox/retry-all-failed", async (req, res) => {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.domainEventOutbox.updateMany({
        where: { status: { in: ["FAILED", "DEAD"] } },
        data: {
          status: "PENDING",
          attempts: 0,
          nextAttemptAt: new Date(),
          lastError: null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: req.user?.id ?? null,
          action: "OUTBOX_BULK_RETRY",
          targetType: "DomainEventOutbox",
          targetId: "ALL_FAILED",
          metadata: { requeuedCount: updated.count },
        },
      });

      return updated;
    });

    res.json({ requeuedCount: result.count });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/outbox/retry-all-failed");
  }
});

/**
 * GET /api/ops/costs — Monthly platform cost & resource monitoring rollup (IMP-120, S-010).
 */
router.get("/costs", async (_req, res) => {
  try {
    const now = new Date();
    const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    const [aiAgg, recentAiRows, globalAiSettings, emailGroups, whatsappGroups, resumeCount, orgCount] = await Promise.all([
      prisma.aiUsageLog.aggregate({
        where: { monthKey },
        _sum: { promptTokens: true, completionTokens: true, estimatedCostUsd: true },
        _count: { _all: true },
      }),
      prisma.aiUsageLog.findMany({
        where: { monthKey, estimatedCostUsd: { gt: 0 } },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { estimatedCostUsd: true },
      }),
      prisma.aISettings.findFirst({
        where: { organizationId: null },
        select: { monthlySpendCapUsd: true },
      }),
      prisma.emailLog.groupBy({
        by: ["status"],
        where: { createdAt: { gte: monthStart } },
        _count: { _all: true },
      }),
      prisma.whatsAppMessage.groupBy({
        by: ["direction"],
        where: { createdAt: { gte: monthStart } },
        _count: { _all: true },
      }),
      prisma.resumeVersion.count(),
      prisma.organization.count({ where: { status: { in: ["ACTIVE", "TRIAL"] } } }),
    ]);

    const rawBatchSize = typeof _req.query.batchSize === "string" ? Number.parseInt(_req.query.batchSize, 10) : NaN;
    const bulkScoringCapacity = calculateBulkScoringCapacity({
      monthKey,
      monthlySpendCapUsd: globalAiSettings?.monthlySpendCapUsd ?? null,
      spentUsd: aiAgg._sum.estimatedCostUsd ?? 0,
      recentCostsUsd: recentAiRows.map((row) => row.estimatedCostUsd),
      requestedBatchSize: Number.isFinite(rawBatchSize) && rawBatchSize > 0 ? rawBatchSize : null,
    });

    const emailByStatus = emailGroups.reduce<Record<string, number>>((acc, row) => {
      acc[row.status.toUpperCase()] = row._count._all;
      return acc;
    }, {});
    const emailsTotal = emailGroups.reduce((sum, row) => sum + row._count._all, 0);

    const whatsappByDirection = whatsappGroups.reduce<Record<string, number>>((acc, row) => {
      acc[row.direction.toUpperCase()] = row._count._all;
      return acc;
    }, {});
    const whatsappTotal = whatsappGroups.reduce((sum, row) => sum + row._count._all, 0);

    res.json({
      monthKey,
      activeOrganizations: orgCount,
      ai: {
        calls: aiAgg._count._all,
        promptTokens: aiAgg._sum.promptTokens ?? 0,
        completionTokens: aiAgg._sum.completionTokens ?? 0,
        estimatedCostUsd: Number((aiAgg._sum.estimatedCostUsd ?? 0).toFixed(4)),
        bulkScoringCapacity,
      },
      messaging: {
        email: {
          total: emailsTotal,
          sent: emailByStatus.SENT ?? 0,
          failed: emailByStatus.FAILED ?? 0,
          queued: emailByStatus.QUEUED ?? 0,
          byStatus: emailByStatus,
        },
        whatsapp: {
          total: whatsappTotal,
          inbound: whatsappByDirection.INBOUND ?? 0,
          outbound: whatsappByDirection.OUTBOUND ?? 0,
          byDirection: whatsappByDirection,
        },
      },
      storage: {
        totalResumeVersions: resumeCount,
      },
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/costs");
  }
});

/**
 * GET /api/ops/ai-capacity — Estimate remaining bulk scoring capacity from recent AiUsageLog costs (MC-221).
 */
router.get("/ai-capacity", async (req, res) => {
  try {
    const now = new Date();
    const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const rawBatchSize = typeof req.query.batchSize === "string" ? Number.parseInt(req.query.batchSize, 10) : NaN;
    const requestedBatchSize = Number.isFinite(rawBatchSize) && rawBatchSize > 0 ? rawBatchSize : null;
    const orgId = typeof req.query.organizationId === "string" && req.query.organizationId.trim()
      ? req.query.organizationId.trim()
      : null;

    const [aiAgg, recentAiRows, globalAiSettings] = await Promise.all([
      prisma.aiUsageLog.aggregate({
        where: { monthKey, ...(orgId ? { organizationId: orgId } : {}) },
        _sum: { estimatedCostUsd: true },
      }),
      prisma.aiUsageLog.findMany({
        where: {
          monthKey,
          estimatedCostUsd: { gt: 0 },
          ...(orgId ? { organizationId: orgId } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { estimatedCostUsd: true },
      }),
      prisma.aISettings.findFirst({
        where: { organizationId: null },
        select: { monthlySpendCapUsd: true },
      }),
    ]);

    res.json(
      calculateBulkScoringCapacity({
        monthKey,
        monthlySpendCapUsd: globalAiSettings?.monthlySpendCapUsd ?? null,
        spentUsd: aiAgg._sum.estimatedCostUsd ?? 0,
        recentCostsUsd: recentAiRows.map((row) => row.estimatedCostUsd),
        requestedBatchSize,
      }),
    );
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/ai-capacity");
  }
});

/**
 * GET /api/ops/retention-preview — Dry-run retention schedule counts (IMP-055).
 */
router.get("/retention-preview", async (_req, res) => {
  try {
    const now = Date.now();
    const daysAgo = (d: number) => new Date(now - d * 86_400_000);

    const [
      expiredRevokedTokens,
      expiredSessions,
      oldEmailLogs180d,
      oldAuditLogs365d,
      oldAutomationRuns90d,
      scheduledDeletionsDue,
    ] = await Promise.all([
      prisma.revokedToken.count({ where: { expiresAt: { lt: new Date() } } }),
      prisma.userSession.count({ where: { expiresAt: { lt: daysAgo(30) } } }),
      prisma.emailLog.count({ where: { createdAt: { lt: daysAgo(180) } } }),
      prisma.auditLog.count({ where: { createdAt: { lt: daysAgo(365) } } }),
      prisma.automationRun.count({ where: { createdAt: { lt: daysAgo(90) } } }),
      prisma.deletionRequest.count({ where: { status: "SCHEDULED", scheduledFor: { lte: new Date() } } }),
    ]);

    res.json({
      dryRun: true,
      generatedAt: new Date().toISOString(),
      candidates: [
        { class: "revoked_tokens", retentionPolicy: "Until expiry", eligibleCount: expiredRevokedTokens },
        { class: "user_sessions", retentionPolicy: "30 days past expiry", eligibleCount: expiredSessions },
        { class: "email_logs", retentionPolicy: "180 days", eligibleCount: oldEmailLogs180d },
        { class: "automation_runs", retentionPolicy: "90 days", eligibleCount: oldAutomationRuns90d },
        { class: "audit_logs", retentionPolicy: "365 days (export before purge)", eligibleCount: oldAuditLogs365d },
        { class: "account_deletions_due", retentionPolicy: "30-day grace elapsed", eligibleCount: scheduledDeletionsDue },
      ],
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/retention-preview");
  }
});

/**
 * GET /api/ops/backup-status — Database health & row-count snapshot for backup verification (IMP-108, S-011, R16).
 */
router.get("/backup-status", async (_req, res) => {
  try {
    const start = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - start;

    const [users, orgs, jobs, candidates, applications, latestRestore] = await Promise.all([
      prisma.user.count(),
      prisma.organization.count(),
      prisma.job.count(),
      prisma.candidateProfile.count(),
      prisma.application.count(),
      prisma.auditLog.findFirst({
        where: { action: "BACKUP_RESTORE_VERIFIED" },
        orderBy: { createdAt: "desc" },
        select: { id: true, targetId: true, createdAt: true, metadata: true, actorId: true },
      }),
    ]);

    const backupVerified = Boolean(latestRestore);
    const lastRestoreTestAt = latestRestore ? latestRestore.createdAt.toISOString() : null;

    res.json({
      dbConnected: true,
      dbLatencyMs,
      checkedAt: new Date().toISOString(),
      configuredTargetRpoMinutes: 15,
      configuredTargetRtoMinutes: 60,
      backupVerified,
      lastRestoreTestAt,
      lastRestoreMetadata: latestRestore?.metadata ?? null,
      verifiedBackupAvailable: backupVerified,
      verificationNote: backupVerified
        ? `DB connectivity is checked live. Latest restore verification was recorded at ${lastRestoreTestAt}.`
        : "DB connectivity is live, but no backup restore verification test has been recorded yet (BACKUP_RESTORE_VERIFIED).",
      rowCounts: { users, organizations: orgs, jobs, candidates, applications },
      note: "Configure automated pg_dump/WAL archiving in your hosting platform to meet RPO/RTO targets.",
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/backup-status");
  }
});

/**
 * POST /api/ops/backup-status/verify — Record a completed backup restore verification drill (R16).
 */
router.post("/backup-status/verify", async (req, res) => {
  try {
    const body = z
      .object({
        snapshotId: z.string().trim().min(1).max(160).optional(),
        rpoAchievedMinutes: z.number().nonnegative().max(10080).optional(),
        rtoAchievedMinutes: z.number().nonnegative().max(10080).optional(),
        notes: z.string().trim().max(500).optional(),
      })
      .parse(req.body ?? {});

    const targetId = body.snapshotId || `restore-drill-${Date.now()}`;
    const record = await prisma.auditLog.create({
      data: {
        actorId: req.user?.id ?? null,
        action: "BACKUP_RESTORE_VERIFIED",
        targetType: "BackupVerification",
        targetId,
        metadata: {
          snapshotId: targetId,
          rpoAchievedMinutes: body.rpoAchievedMinutes ?? null,
          rtoAchievedMinutes: body.rtoAchievedMinutes ?? null,
          notes: body.notes ?? "",
          verifiedByEmail: req.user?.email ?? null,
        },
      },
    });

    res.status(201).json({
      backupVerified: true,
      lastRestoreTestAt: record.createdAt.toISOString(),
      record: {
        id: record.id,
        targetId: record.targetId,
        metadata: record.metadata,
        createdAt: record.createdAt.toISOString(),
      },
    });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/backup-status/verify");
  }
});

/**
 * POST /api/ops/deletions/run — Trigger processing of due scheduled deletion requests (S-007).
 */
router.post("/deletions/run", async (_req, res) => {
  try {
    const summary = await processDueDeletionRequests();
    res.json(summary);
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/deletions/run");
  }
});

// ---------------------------------------------------------------------------
// MC-310: Reconcile deletion requests across files, search indexes & derived AI
// ---------------------------------------------------------------------------

export type DeletionStoreName = "files" | "search_index" | "derived_ai";
export type DeletionStoreStatus = "DELETED" | "PENDING" | "FAILED";

export interface DeletionStoreState {
  store: DeletionStoreName;
  status: DeletionStoreStatus;
  error?: string | null;
}

export interface DeletionReconciliationResult {
  requestId: string;
  status: "COMPLETE" | "PARTIAL";
  completedStores: DeletionStoreName[];
  unresolvedStores: DeletionStoreState[];
  storesToRetry: DeletionStoreName[];
}

export function reconcileDeletionRequest(params: {
  requestId: string;
  stores: DeletionStoreState[];
}): DeletionReconciliationResult {
  const completedStores: DeletionStoreName[] = [];
  const unresolvedStores: DeletionStoreState[] = [];
  for (const entry of params.stores) {
    if (entry.status === "DELETED") {
      completedStores.push(entry.store);
    } else {
      unresolvedStores.push({ ...entry });
    }
  }
  return {
    requestId: params.requestId,
    status: unresolvedStores.length === 0 ? "COMPLETE" : "PARTIAL",
    completedStores,
    unresolvedStores,
    storesToRetry: unresolvedStores.map((s) => s.store),
  };
}

/**
 * POST /api/ops/deletions/reconcile — Evaluate cross-store deletion status and
 * identify only unresolved stores requiring retry (MC-310).
 */
router.post("/deletions/reconcile", async (req, res) => {
  try {
    const body = z
      .object({
        requestId: z.string().min(1).max(120),
        stores: z
          .array(
            z.object({
              store: z.enum(["files", "search_index", "derived_ai"]),
              status: z.enum(["DELETED", "PENDING", "FAILED"]),
              error: z.string().max(400).nullable().optional(),
            }),
          )
          .min(1),
      })
      .parse(req.body ?? {});

    res.json(reconcileDeletionRequest(body));
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/deletions/reconcile");
  }
});

// ---------------------------------------------------------------------------
// MC-302: Grouped review queue for repeatedly failing outbox events
// ---------------------------------------------------------------------------

function extractOrgIdFromPayload(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "global";
  const record = payload as Record<string, unknown>;
  const raw = record.organizationId ?? record.orgId ?? record.tenantId;
  return typeof raw === "string" && raw.trim() ? raw.trim() : "global";
}

function normalizeRootCause(lastError: string | null): string {
  if (!lastError || !lastError.trim()) return "Unspecified failure";
  const firstLine = lastError.trim().split(/\r?\n/)[0] ?? lastError.trim();
  const normalized = firstLine
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\bc[a-z0-9]{20,}\b/gi, "<id>")
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length > 120 ? `${normalized.slice(0, 117)}...` : normalized;
}

/**
 * GET /api/ops/outbox/review-queue — Group repeatedly failing outbox events by
 * normalized root cause and affected organization (MC-302).
 */
router.get("/outbox/review-queue", async (_req, res) => {
  try {
    const rows = await prisma.domainEventOutbox.findMany({
      where: { status: { in: ["FAILED", "DEAD"] } },
      orderBy: { updatedAt: "desc" },
      take: 200,
      select: {
        id: true,
        event: true,
        status: true,
        attempts: true,
        lastError: true,
        payload: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    type ReviewCaseAcc = {
      key: string;
      rootCause: string;
      organizationId: string;
      count: number;
      hasDead: boolean;
      statuses: Record<string, number>;
      events: Set<string>;
      latestFailureAt: string;
      sampleError: string | null;
      records: Array<{
        id: string;
        event: string;
        status: string;
        attempts: number;
        lastError: string | null;
        createdAt: string;
      }>;
    };

    const groups = new Map<string, ReviewCaseAcc>();
    for (const row of rows) {
      const rootCause = normalizeRootCause(row.lastError);
      const organizationId = extractOrgIdFromPayload(row.payload);
      const key = `${organizationId}::${rootCause.toLowerCase()}`;
      const existing = groups.get(key);
      const record = {
        id: row.id,
        event: row.event,
        status: row.status,
        attempts: row.attempts,
        lastError: row.lastError ?? null,
        createdAt: row.createdAt.toISOString(),
      };
      if (!existing) {
        groups.set(key, {
          key,
          rootCause,
          organizationId,
          count: 1,
          hasDead: row.status === "DEAD",
          statuses: { [row.status]: 1 },
          events: new Set([row.event]),
          latestFailureAt: row.updatedAt.toISOString(),
          sampleError: row.lastError ?? null,
          records: [record],
        });
      } else {
        existing.count += 1;
        existing.hasDead = existing.hasDead || row.status === "DEAD";
        existing.statuses[row.status] = (existing.statuses[row.status] ?? 0) + 1;
        existing.events.add(row.event);
        if (row.updatedAt.toISOString() > existing.latestFailureAt) {
          existing.latestFailureAt = row.updatedAt.toISOString();
        }
        existing.records.push(record);
      }
    }

    const cases = Array.from(groups.values())
      .map((item) => ({
        key: item.key,
        rootCause: item.rootCause,
        organizationId: item.organizationId,
        count: item.count,
        needsReview: item.count >= 3 || item.hasDead,
        statuses: item.statuses,
        events: Array.from(item.events),
        latestFailureAt: item.latestFailureAt,
        sampleError: item.sampleError,
        records: item.records,
      }))
      .sort((a, b) => {
        if (a.needsReview !== b.needsReview) return a.needsReview ? -1 : 1;
        return b.count - a.count;
      });

    res.json({
      totalCases: cases.length,
      reviewCases: cases.filter((c) => c.needsReview).length,
      totalEvents: rows.length,
      cases,
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/outbox/review-queue");
  }
});

// ---------------------------------------------------------------------------
// MC-305: Cooldown check helper & endpoint for repeated automation triggers
// ---------------------------------------------------------------------------

export async function checkAutomationCooldown(params: {
  organizationId: string;
  ruleId: string;
  targetId: string;
  windowSeconds?: number;
}) {
  const windowSeconds = Math.max(10, Math.min(86_400, params.windowSeconds ?? 300));
  const since = new Date(Date.now() - windowSeconds * 1000);
  const recentRuns = await prisma.automationRun.findMany({
    where: {
      organizationId: params.organizationId,
      ruleId: params.ruleId,
      targetId: params.targetId,
      status: "EXECUTED",
      dryRun: false,
      createdAt: { gte: since },
    },
    orderBy: { createdAt: "desc" },
    take: 25,
    select: { id: true, createdAt: true },
  });

  const latest = recentRuns[0] ?? null;
  const nextEligibleAt = latest
    ? new Date(latest.createdAt.getTime() + windowSeconds * 1000).toISOString()
    : null;

  return {
    suppressed: Boolean(latest),
    cooldownWindowSeconds: windowSeconds,
    recentCount: recentRuns.length,
    lastRunAt: latest ? latest.createdAt.toISOString() : null,
    nextEligibleAt,
    reason: latest
      ? `Cooldown active: rule ${params.ruleId} already executed for ${params.targetId} within the last ${windowSeconds}s.`
      : "Eligible to run: no recent execution inside cooldown window.",
  };
}

/**
 * POST /api/ops/automations/cooldown-check — Check whether a rule trigger on the
 * same application/target is suppressed by cooldown (MC-305).
 */
router.post("/automations/cooldown-check", async (req, res) => {
  try {
    const body = z
      .object({
        organizationId: z.string().min(1).max(120),
        ruleId: z.string().min(1).max(120),
        targetId: z.string().min(1).max(120),
        windowSeconds: z.number().int().min(10).max(86_400).optional(),
      })
      .parse(req.body ?? {});

    const result = await checkAutomationCooldown(body);
    res.json(result);
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/automations/cooldown-check");
  }
});

// ---------------------------------------------------------------------------
// MC-306: Side-by-side overlap preview for competing automation rules
// ---------------------------------------------------------------------------

const DEFAULT_SAMPLE_EVENTS: Array<{ event: string; summary: string }> = [
  { event: "application.status_changed", summary: "Application moved to interview shortlisted stage" },
  { event: "application.status_changed", summary: "Application moved to offer pending approval" },
  { event: "application.created", summary: "New senior engineer application submitted" },
  { event: "offer.accepted", summary: "Candidate accepted final offer" },
  { event: "offer.declined", summary: "Candidate declined offer due to compensation" },
  { event: "interview.scheduled", summary: "Technical panel interview scheduled" },
  { event: "interview.completed", summary: "Panel completed interview scorecard" },
  { event: "assessment.submitted", summary: "Candidate submitted coding assessment" },
];

/**
 * POST /api/ops/automations/overlap-preview — Preview events that match two
 * competing automation rules side-by-side (MC-306).
 */
router.post("/automations/overlap-preview", async (req, res) => {
  try {
    const body = z
      .object({
        organizationId: z.string().min(1).max(120),
        ruleAId: z.string().min(1).max(120).optional(),
        ruleBId: z.string().min(1).max(120).optional(),
        sampleEvents: z
          .array(
            z.object({
              event: z.string().min(1).max(120),
              summary: z.string().min(1).max(400),
            }),
          )
          .max(50)
          .optional(),
      })
      .parse(req.body ?? {});

    const org = await prisma.organization.findUnique({
      where: { id: body.organizationId },
      select: { id: true, name: true, automationRulesJson: true },
    });
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }

    const rules = normalizeAutomationRules(org.automationRulesJson);
    const ruleA: NormalizedAutomationRule | null =
      (body.ruleAId ? rules.find((r) => r.id === body.ruleAId) : rules[0]) ?? null;
    const ruleB: NormalizedAutomationRule | null =
      (body.ruleBId ? rules.find((r) => r.id === body.ruleBId) : rules[1]) ?? null;

    const samples = body.sampleEvents && body.sampleEvents.length > 0 ? body.sampleEvents : DEFAULT_SAMPLE_EVENTS;

    if (!ruleA || !ruleB) {
      res.json({
        organizationId: org.id,
        organizationName: org.name,
        availableRules: rules.map((r) => ({ id: r.id, name: r.name, trigger: r.trigger, condition: r.condition, action: r.action, active: r.active })),
        ruleA,
        ruleB,
        overlapping: [],
        onlyRuleA: [],
        onlyRuleB: [],
        neither: samples,
        note: "At least two automation rules are required to compute side-by-side overlap.",
      });
      return;
    }

    const overlapping: typeof samples = [];
    const onlyRuleA: typeof samples = [];
    const onlyRuleB: typeof samples = [];
    const neither: typeof samples = [];

    for (const sample of samples) {
      const aMatched = matchAutomationRules([ruleA], sample.event, sample.summary).length > 0;
      const bMatched = matchAutomationRules([ruleB], sample.event, sample.summary).length > 0;
      if (aMatched && bMatched) overlapping.push(sample);
      else if (aMatched) onlyRuleA.push(sample);
      else if (bMatched) onlyRuleB.push(sample);
      else neither.push(sample);
    }

    res.json({
      organizationId: org.id,
      organizationName: org.name,
      availableRules: rules.map((r) => ({ id: r.id, name: r.name, trigger: r.trigger, condition: r.condition, action: r.action, active: r.active })),
      ruleA,
      ruleB,
      overlapping,
      onlyRuleA,
      onlyRuleB,
      neither,
    });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/automations/overlap-preview");
  }
});

// ---------------------------------------------------------------------------
// MC-308: Per-tenant processing pause / resume
// ---------------------------------------------------------------------------

function parseSecurityPolicyObject(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? { ...(raw as Record<string, unknown>) }
    : {};
}

/**
 * GET /api/ops/tenants/processing-state — List per-tenant pause state and pending
 * outbox counts (MC-308).
 */
router.get("/tenants/processing-state", async (_req, res) => {
  try {
    const [orgs, pendingEvents] = await Promise.all([
      prisma.organization.findMany({
        orderBy: { name: "asc" },
        take: 100,
        select: { id: true, name: true, status: true, securityPolicyJson: true },
      }),
      prisma.domainEventOutbox.findMany({
        where: { status: "PENDING" },
        take: 500,
        select: { payload: true },
      }),
    ]);

    const pendingByOrg = new Map<string, number>();
    for (const evt of pendingEvents) {
      const orgId = extractOrgIdFromPayload(evt.payload);
      pendingByOrg.set(orgId, (pendingByOrg.get(orgId) ?? 0) + 1);
    }

    res.json({
      tenants: orgs.map((org) => {
        const policy = parseSecurityPolicyObject(org.securityPolicyJson);
        return {
          organizationId: org.id,
          name: org.name,
          status: org.status,
          processingPaused: Boolean(policy.processingPaused),
          processingPausedAt:
            typeof policy.processingPausedAt === "string" ? policy.processingPausedAt : null,
          processingPauseReason:
            typeof policy.processingPauseReason === "string" ? policy.processingPauseReason : null,
          pendingOutboxCount: pendingByOrg.get(org.id) ?? 0,
        };
      }),
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/tenants/processing-state");
  }
});

/**
 * POST /api/ops/tenants/:organizationId/pause — Hold processing for one tenant (MC-308).
 */
router.post("/tenants/:organizationId/pause", async (req, res) => {
  try {
    const organizationId = z.string().min(1).max(120).parse(req.params.organizationId);
    const body = z
      .object({ reason: z.string().trim().min(1).max(300).optional() })
      .parse(req.body ?? {});

    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, securityPolicyJson: true },
    });
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }

    const pausedAt = new Date().toISOString();
    const pauseReason = body.reason ?? "Paused by platform admin for recovery";
    const policy = parseSecurityPolicyObject(org.securityPolicyJson);
    policy.processingPaused = true;
    policy.processingPausedAt = pausedAt;
    policy.processingPauseReason = pauseReason;
    policy.processingPausedBy = req.user?.id ?? null;

    await prisma.$transaction([
      prisma.organization.update({
        where: { id: organizationId },
        data: { securityPolicyJson: JSON.parse(JSON.stringify(policy)) },
      }),
      prisma.auditLog.create({
        data: {
          actorId: req.user?.id ?? null,
          organizationId,
          action: "TENANT_PROCESSING_PAUSED",
          targetType: "Organization",
          targetId: organizationId,
          metadata: { reason: pauseReason, pausedAt },
        },
      }),
    ]);

    res.json({
      organizationId,
      name: org.name,
      processingPaused: true,
      processingPausedAt: pausedAt,
      processingPauseReason: policy.processingPauseReason,
    });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/tenants/:organizationId/pause");
  }
});

/**
 * POST /api/ops/tenants/:organizationId/resume — Resume processing for one tenant (MC-308).
 */
router.post("/tenants/:organizationId/resume", async (req, res) => {
  try {
    const organizationId = z.string().min(1).max(120).parse(req.params.organizationId);
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, securityPolicyJson: true },
    });
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }

    const policy = parseSecurityPolicyObject(org.securityPolicyJson);
    policy.processingPaused = false;
    policy.processingPausedAt = null;
    policy.processingPauseReason = null;
    policy.processingPausedBy = null;

    await prisma.$transaction([
      prisma.organization.update({
        where: { id: organizationId },
        data: { securityPolicyJson: JSON.parse(JSON.stringify(policy)) },
      }),
      prisma.auditLog.create({
        data: {
          actorId: req.user?.id ?? null,
          organizationId,
          action: "TENANT_PROCESSING_RESUMED",
          targetType: "Organization",
          targetId: organizationId,
          metadata: { resumedAt: new Date().toISOString() },
        },
      }),
    ]);

    res.json({
      organizationId,
      name: org.name,
      processingPaused: false,
      processingPausedAt: null,
      processingPauseReason: null,
    });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/tenants/:organizationId/resume");
  }
});

// ---------------------------------------------------------------------------
// MC-309: Last successful end-to-end test for connected HR systems
// ---------------------------------------------------------------------------

const HR_SYSTEMS = [
  { id: "int-1", name: "Darwinbox HRMS", authType: "OAuth 2.0 / MTLS" },
  { id: "int-2", name: "Keka HR", authType: "API Key + Webhook" },
  { id: "int-3", name: "RazorpayX Payroll", authType: "Razorpay Connect" },
] as const;

/**
 * GET /api/ops/hr-integrations/health — Distinguish simple connection checks from
 * verified end-to-end record transfers for connected HR systems (MC-309).
 */
router.get("/hr-integrations/health", async (_req, res) => {
  try {
    const logs = await prisma.auditLog.findMany({
      where: {
        action: {
          in: [
            "HR_CONNECTION_CHECK_PASSED",
            "HR_E2E_TRANSFER_VERIFIED",
            "INTEGRATION_CONNECTED",
            "INTEGRATION_DISCONNECTED",
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { targetId: true, action: true, createdAt: true, metadata: true },
    });

    const systems = HR_SYSTEMS.map((sys) => {
      const systemLogs = logs.filter((l) => l.targetId === sys.id);
      const lastConnCheck = systemLogs.find((l) => l.action === "HR_CONNECTION_CHECK_PASSED") ?? null;
      const lastE2e = systemLogs.find((l) => l.action === "HR_E2E_TRANSFER_VERIFIED") ?? null;
      const lastConnected = systemLogs.find((l) => l.action === "INTEGRATION_CONNECTED") ?? null;
      const lastDisconnected = systemLogs.find((l) => l.action === "INTEGRATION_DISCONNECTED") ?? null;
      const isConnected =
        Boolean(lastConnected) &&
        (!lastDisconnected || lastConnected!.createdAt > lastDisconnected.createdAt);

      return {
        id: sys.id,
        name: sys.name,
        authType: sys.authType,
        connected: isConnected,
        lastConnectionCheckAt: lastConnCheck ? lastConnCheck.createdAt.toISOString() : null,
        lastEndToEndTransferAt: lastE2e ? lastE2e.createdAt.toISOString() : null,
        // Connection checks alone NEVER mark a record transfer as verified.
        transferVerified: Boolean(lastE2e),
        verificationStatus: lastE2e
          ? "E2E transfer verified"
          : lastConnCheck
            ? "Connection only — transfer unverified"
            : "Not yet tested",
      };
    });

    res.json({
      systems,
      policyNote:
        "A successful connection check only confirms reachability/auth and does not mark a record transfer as verified.",
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/hr-integrations/health");
  }
});

// ---------------------------------------------------------------------------
// Admin R4, R5, R7: Growth & Acquisition Agents (AuditLog-backed leads + real signups)
// ---------------------------------------------------------------------------

type GrowthLeadStatus = "DISCOVERED" | "CONTACTED" | "REGISTERED";

interface GrowthLeadRecord {
  leadId: string;
  agentType: "employer_discovery" | "employer_acquisition";
  companyName: string;
  contactEmail: string;
  industry: string;
  source: string;
  notes: string;
  status: GrowthLeadStatus;
  createdAt: string;
  updatedAt: string;
}

function asMetaObject(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function rebuildGrowthLeads(
  logs: Array<{ targetId: string; action: string; createdAt: Date; metadata: unknown }>,
): GrowthLeadRecord[] {
  const byId = new Map<string, GrowthLeadRecord>();
  // Logs are ordered ascending so later updates overwrite earlier state.
  for (const row of logs) {
    const m = asMetaObject(row.metadata);
    const existing = byId.get(row.targetId);
    const rawStatus = String(m.status ?? existing?.status ?? "DISCOVERED").toUpperCase();
    const status: GrowthLeadStatus =
      rawStatus === "REGISTERED"
        ? "REGISTERED"
        : rawStatus === "CONTACTED"
          ? "CONTACTED"
          : "DISCOVERED";
    const agentType =
      m.agentType === "employer_acquisition"
        ? "employer_acquisition"
        : existing?.agentType ?? "employer_discovery";

    byId.set(row.targetId, {
      leadId: row.targetId,
      agentType,
      companyName: String(m.companyName ?? existing?.companyName ?? row.targetId),
      contactEmail: String(m.contactEmail ?? existing?.contactEmail ?? ""),
      industry: String(m.industry ?? existing?.industry ?? ""),
      source: String(m.source ?? existing?.source ?? "manual"),
      notes: String(m.notes ?? existing?.notes ?? ""),
      status,
      createdAt: existing?.createdAt ?? row.createdAt.toISOString(),
      updatedAt: row.createdAt.toISOString(),
    });
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * GET /api/ops/agents/growth — Employer discovery/acquisition pipeline & real
 * candidate acquisition/activation metrics (R4, R5, R7).
 */
router.get("/agents/growth", async (_req, res) => {
  try {
    const since30d = new Date(Date.now() - 30 * 86_400_000);
    const [leadLogs, totalCandidateUsers, recentCandidateUsers, totalProfiles, activeProfiles, recentSignups] =
      await Promise.all([
        prisma.auditLog.findMany({
          where: {
            targetType: "GrowthLead",
            action: { in: ["GROWTH_EMPLOYER_LEAD_CREATED", "GROWTH_EMPLOYER_LEAD_UPDATED"] },
          },
          orderBy: { createdAt: "asc" },
          take: 500,
          select: { targetId: true, action: true, createdAt: true, metadata: true },
        }),
        prisma.user.count({ where: { role: "CANDIDATE" } }),
        prisma.user.count({ where: { role: "CANDIDATE", createdAt: { gte: since30d } } }),
        prisma.candidateProfile.count(),
        prisma.candidateProfile.count({
          where: {
            OR: [
              { resumeText: { not: "" } },
              { resumes: { some: {} } },
              { skills: { isEmpty: false } },
            ],
          },
        }),
        prisma.user.findMany({
          where: { role: "CANDIDATE" },
          orderBy: { createdAt: "desc" },
          take: 8,
          select: {
            id: true,
            fullName: true,
            email: true,
            createdAt: true,
            candidateProfile: {
              select: {
                headline: true,
                resumeText: true,
                skills: true,
                summary: true,
                _count: { select: { resumes: true } },
              },
            },
          },
        }),
      ]);

    const leads = rebuildGrowthLeads(leadLogs);
    const byStatus = {
      DISCOVERED: leads.filter((l) => l.status === "DISCOVERED").length,
      CONTACTED: leads.filter((l) => l.status === "CONTACTED").length,
      REGISTERED: leads.filter((l) => l.status === "REGISTERED").length,
    };
    const activationDenominator = Math.max(totalProfiles, totalCandidateUsers);
    const activationRate =
      activationDenominator > 0 ? Math.round((activeProfiles / activationDenominator) * 1000) / 10 : 0;

    res.json({
      employer_discovery: {
        totalLeads: leads.length,
        discovered: byStatus.DISCOVERED,
        leads: leads.filter((l) => l.status === "DISCOVERED"),
      },
      employer_acquisition: {
        totalLeads: leads.length,
        byStatus,
        conversionRatePercent:
          leads.length > 0 ? Math.round((byStatus.REGISTERED / leads.length) * 1000) / 10 : 0,
        leads,
      },
      candidate_acquisition: {
        totalCandidateUsers,
        signupsLast30d: recentCandidateUsers,
        totalProfiles,
        activatedProfiles: activeProfiles,
        activationRatePercent: activationRate,
        recentSignups: recentSignups.map((u) => {
          const p = u.candidateProfile;
          const hasResume = Boolean(p && (p._count.resumes > 0 || p.resumeText.trim().length > 0));
          const checks = [
            Boolean(p?.headline?.trim()),
            Boolean(p?.summary?.trim()),
            Boolean(p && p.skills.length > 0),
            hasResume,
          ];
          const completeness = Math.round((checks.filter(Boolean).length / checks.length) * 100);
          return {
            id: u.id,
            fullName: u.fullName,
            email: u.email,
            createdAt: u.createdAt.toISOString(),
            profileCompleteness: completeness,
            hasResume,
            headline: p?.headline ?? "",
          };
        }),
      },
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/agents/growth");
  }
});

/**
 * POST /api/ops/agents/growth — Record a new discovered employer lead or advance
 * an existing lead through DISCOVERED -> CONTACTED -> REGISTERED (R4, R5, R7).
 */
router.post("/agents/growth", async (req, res) => {
  try {
    const body = z
      .object({
        leadId: z.string().trim().min(1).max(120).optional(),
        agentType: z.enum(["employer_discovery", "employer_acquisition", "candidate_acquisition"]).optional(),
        companyName: z.string().trim().min(1).max(200).optional(),
        contactEmail: z.string().trim().max(200).optional(),
        industry: z.string().trim().max(120).optional(),
        source: z.string().trim().max(120).optional(),
        notes: z.string().trim().max(500).optional(),
        status: z.enum(["DISCOVERED", "CONTACTED", "REGISTERED"]).optional(),
      })
      .parse(req.body ?? {});

    if (body.agentType === "candidate_acquisition") {
      const since30d = new Date(Date.now() - 30 * 86_400_000);
      const [totalProfiles, recentSignups] = await Promise.all([
        prisma.candidateProfile.count(),
        prisma.user.count({ where: { role: "CANDIDATE", createdAt: { gte: since30d } } }),
      ]);
      await prisma.auditLog.create({
        data: {
          actorId: req.user?.id ?? null,
          action: "GROWTH_CANDIDATE_SNAPSHOT",
          targetType: "GrowthAgent",
          targetId: "candidate_acquisition",
          metadata: { totalProfiles, recentSignups, notes: body.notes ?? "" },
        },
      });
      res.status(200).json({ ok: true, agentType: "candidate_acquisition", totalProfiles, recentSignups });
      return;
    }

    const isUpdate = Boolean(body.leadId);
    const leadId = body.leadId || `lead-${crypto.randomUUID().slice(0, 8)}`;
    if (!isUpdate && !body.companyName) {
      res.status(400).json({ error: "companyName is required to create a new employer lead." });
      return;
    }

    const action = isUpdate ? "GROWTH_EMPLOYER_LEAD_UPDATED" : "GROWTH_EMPLOYER_LEAD_CREATED";
    const status: GrowthLeadStatus = body.status ?? (body.agentType === "employer_acquisition" ? "CONTACTED" : "DISCOVERED");

    await prisma.auditLog.create({
      data: {
        actorId: req.user?.id ?? null,
        action,
        targetType: "GrowthLead",
        targetId: leadId,
        metadata: {
          agentType: body.agentType ?? (isUpdate ? "employer_acquisition" : "employer_discovery"),
          ...(body.companyName ? { companyName: body.companyName } : {}),
          ...(body.contactEmail !== undefined ? { contactEmail: body.contactEmail } : {}),
          ...(body.industry !== undefined ? { industry: body.industry } : {}),
          ...(body.source !== undefined ? { source: body.source } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          status,
        },
      },
    });

    const leadLogs = await prisma.auditLog.findMany({
      where: {
        targetType: "GrowthLead",
        targetId: leadId,
        action: { in: ["GROWTH_EMPLOYER_LEAD_CREATED", "GROWTH_EMPLOYER_LEAD_UPDATED"] },
      },
      orderBy: { createdAt: "asc" },
      select: { targetId: true, action: true, createdAt: true, metadata: true },
    });
    const lead = rebuildGrowthLeads(leadLogs)[0] ?? null;
    res.status(isUpdate ? 200 : 201).json({ lead });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/agents/growth");
  }
});

// ---------------------------------------------------------------------------
// Admin R17: Checkout intent & payment webhook ledger
// ---------------------------------------------------------------------------

function getPaymentGatewayStatus() {
  const razorpayConfigured = Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
  const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  return {
    razorpayConfigured,
    stripeConfigured,
    liveGatewayConfigured: razorpayConfigured || stripeConfigured,
  };
}

/**
 * POST /api/ops/billing/checkout-intent — Create a pending checkout intent and
 * record it explicitly in AuditLog (and CreditLedgerEntry when org/credits apply) (R17).
 */
router.post("/billing/checkout-intent", async (req, res) => {
  try {
    const body = z
      .object({
        organizationId: z.string().trim().min(1).max(120).optional(),
        plan: z.string().trim().max(80).optional(),
        amountInr: z.number().nonnegative().optional(),
        amountUsd: z.number().nonnegative().optional(),
        currency: z.enum(["INR", "USD"]).optional(),
        credits: z.number().int().nonnegative().optional(),
        gateway: z.enum(["razorpay", "stripe", "manual"]).optional(),
        notes: z.string().trim().max(500).optional(),
      })
      .parse(req.body ?? {});

    const gw = getPaymentGatewayStatus();
    const chosenGateway = body.gateway ?? (gw.razorpayConfigured ? "razorpay" : gw.stripeConfigured ? "stripe" : "manual");
    const gatewayConfigured =
      chosenGateway === "razorpay"
        ? gw.razorpayConfigured
        : chosenGateway === "stripe"
          ? gw.stripeConfigured
          : false;

    const intentId = `chk_${crypto.randomUUID().slice(0, 12)}`;
    const gatewayNote = gatewayConfigured
      ? `Gateway ${chosenGateway} credentials are configured; awaiting webhook confirmation.`
      : `Live gateway keys for ${chosenGateway === "manual" ? "Razorpay/Stripe" : chosenGateway} are not configured in this environment. Checkout intent recorded as PENDING_MANUAL_CONFIRMATION.`;

    const audit = await prisma.auditLog.create({
      data: {
        actorId: req.user?.id ?? null,
        organizationId: body.organizationId ?? req.user?.organizationId ?? null,
        action: "BILLING_CHECKOUT_INTENT",
        targetType: "BillingEvent",
        targetId: intentId,
        metadata: {
          intentId,
          status: gatewayConfigured ? "PENDING_GATEWAY" : "PENDING_MANUAL_CONFIRMATION",
          gateway: chosenGateway,
          gatewayConfigured,
          plan: body.plan ?? null,
          amountInr: body.amountInr ?? null,
          amountUsd: body.amountUsd ?? null,
          currency: body.currency ?? "INR",
          credits: body.credits ?? 0,
          notes: body.notes ?? "",
          gatewayNote,
        },
      },
    });

    let ledgerEntryId: string | null = null;
    const resolvedOrgId = body.organizationId ?? req.user?.organizationId ?? null;
    if (resolvedOrgId && (body.credits ?? 0) > 0) {
      const org = await prisma.organization.findUnique({
        where: { id: resolvedOrgId },
        select: { creditsCap: true, creditsUsed: true },
      });
      if (org) {
        const currentBalance = Math.max(0, org.creditsCap - org.creditsUsed);
        const ledger = await prisma.creditLedgerEntry.create({
          data: {
            organizationId: resolvedOrgId,
            type: "CHECKOUT_INTENT_PENDING",
            amount: 0,
            balanceAfter: currentBalance,
            reason: `Pending checkout intent ${intentId} for ${body.credits} credits (${chosenGateway})`,
            referenceId: intentId,
            actorId: req.user?.id ?? null,
          },
        });
        ledgerEntryId = ledger.id;
      }
    }

    res.status(201).json({
      intent: {
        id: intentId,
        auditId: audit.id,
        ledgerEntryId,
        status: gatewayConfigured ? "PENDING_GATEWAY" : "PENDING_MANUAL_CONFIRMATION",
        gateway: chosenGateway,
        gatewayConfigured,
        createdAt: audit.createdAt.toISOString(),
        credits: body.credits ?? 0,
        amountInr: body.amountInr ?? null,
        amountUsd: body.amountUsd ?? null,
        currency: body.currency ?? "INR",
      },
      gatewayStatus: gw,
      gatewayNote,
    });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/billing/checkout-intent");
  }
});

/**
 * GET /api/ops/billing/events — Return checkout intents, payment webhook events,
 * and recent CreditLedgerEntry rows along with gateway config honesty (R17).
 */
router.get("/billing/events", async (req, res) => {
  try {
    const orgId = typeof req.query.organizationId === "string" && req.query.organizationId.trim()
      ? req.query.organizationId.trim()
      : undefined;

    const [auditEvents, ledgerEntries] = await Promise.all([
      prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              "BILLING_CHECKOUT_INTENT",
              "BILLING_PAYMENT_CONFIRMED",
              "BILLING_WEBHOOK_RECEIVED",
            ],
          },
          ...(orgId ? { organizationId: orgId } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { id: true, action: true, organizationId: true, targetId: true, metadata: true, createdAt: true },
      }),
      prisma.creditLedgerEntry.findMany({
        where: orgId ? { organizationId: orgId } : undefined,
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    const gatewayStatus = getPaymentGatewayStatus();
    res.json({
      gatewayStatus,
      gatewayNote: gatewayStatus.liveGatewayConfigured
        ? "Live payment gateway keys detected."
        : "No live payment gateway keys (RAZORPAY_KEY_ID/SECRET or STRIPE_SECRET_KEY) configured; checkout intents are tracked in ledger as pending manual confirmation.",
      events: auditEvents.map((e) => ({
        id: e.id,
        eventId: e.targetId,
        action: e.action,
        organizationId: e.organizationId,
        metadata: e.metadata,
        createdAt: e.createdAt.toISOString(),
      })),
      ledgerEntries: ledgerEntries.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/billing/events");
  }
});

// ---------------------------------------------------------------------------
// Admin R18: Support & incident escalation cases (AuditLog-backed)
// ---------------------------------------------------------------------------

type SupportCaseStatus = "OPEN" | "ESCALATED" | "RESOLVED";
type SupportCaseSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

interface SupportCaseRecord {
  caseId: string;
  title: string;
  description: string;
  owner: string;
  severity: SupportCaseSeverity;
  status: SupportCaseStatus;
  slaDeadline: string;
  organizationId: string | null;
  resolutionNote: string;
  createdAt: string;
  updatedAt: string;
}

function defaultSlaDeadlineForSeverity(severity: SupportCaseSeverity): string {
  const hours = severity === "CRITICAL" ? 2 : severity === "HIGH" ? 8 : severity === "MEDIUM" ? 24 : 72;
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

function rebuildSupportCases(
  logs: Array<{ targetId: string; organizationId: string | null; createdAt: Date; metadata: unknown }>,
): SupportCaseRecord[] {
  const map = new Map<string, SupportCaseRecord>();
  for (const row of logs) {
    const m = asMetaObject(row.metadata);
    const existing = map.get(row.targetId);
    const rawSeverity = String(m.severity ?? existing?.severity ?? "MEDIUM").toUpperCase();
    const severity: SupportCaseSeverity =
      rawSeverity === "CRITICAL" || rawSeverity === "HIGH" || rawSeverity === "LOW"
        ? rawSeverity
        : "MEDIUM";
    const rawStatus = String(m.status ?? existing?.status ?? "OPEN").toUpperCase();
    const status: SupportCaseStatus =
      rawStatus === "ESCALATED" || rawStatus === "RESOLVED" ? rawStatus : "OPEN";

    map.set(row.targetId, {
      caseId: row.targetId,
      title: String(m.title ?? existing?.title ?? row.targetId),
      description: String(m.description ?? existing?.description ?? ""),
      owner: String(m.owner ?? existing?.owner ?? "Unassigned"),
      severity,
      status,
      slaDeadline:
        typeof m.slaDeadline === "string" && m.slaDeadline
          ? m.slaDeadline
          : existing?.slaDeadline ?? defaultSlaDeadlineForSeverity(severity),
      organizationId: row.organizationId ?? existing?.organizationId ?? null,
      resolutionNote: String(m.resolutionNote ?? existing?.resolutionNote ?? ""),
      createdAt: existing?.createdAt ?? row.createdAt.toISOString(),
      updatedAt: row.createdAt.toISOString(),
    });
  }
  return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * GET /api/ops/support-cases — List support & incident escalation cases (R18).
 */
router.get("/support-cases", async (req, res) => {
  try {
    const statusFilter =
      typeof req.query.status === "string" && req.query.status.trim()
        ? req.query.status.trim().toUpperCase()
        : undefined;

    const logs = await prisma.auditLog.findMany({
      where: {
        targetType: "SupportCase",
        action: { in: ["SUPPORT_CASE_CREATED", "SUPPORT_CASE_UPDATED"] },
      },
      orderBy: { createdAt: "asc" },
      take: 500,
      select: { targetId: true, organizationId: true, createdAt: true, metadata: true },
    });

    const allCases = rebuildSupportCases(logs);
    const cases = statusFilter ? allCases.filter((c) => c.status === statusFilter) : allCases;
    const summary = {
      total: allCases.length,
      open: allCases.filter((c) => c.status === "OPEN").length,
      escalated: allCases.filter((c) => c.status === "ESCALATED").length,
      resolved: allCases.filter((c) => c.status === "RESOLVED").length,
    };

    res.json({ summary, cases });
  } catch (err) {
    handleRouteError(res, err, "GET /api/ops/support-cases");
  }
});

/**
 * POST /api/ops/support-cases — Create a support/incident escalation case (R18).
 */
router.post("/support-cases", async (req, res) => {
  try {
    const body = z
      .object({
        caseId: z.string().trim().min(1).max(80).optional(),
        title: z.string().trim().min(1).max(200),
        description: z.string().trim().max(1000).optional(),
        owner: z.string().trim().min(1).max(120).optional(),
        severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
        status: z.enum(["OPEN", "ESCALATED", "RESOLVED"]).optional(),
        slaDeadline: z.string().trim().max(80).optional(),
        organizationId: z.string().trim().max(120).nullable().optional(),
      })
      .parse(req.body ?? {});

    const caseId = body.caseId || `CASE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const severity: SupportCaseSeverity = body.severity ?? "MEDIUM";
    const status: SupportCaseStatus = body.status ?? "OPEN";
    const slaDeadline = body.slaDeadline || defaultSlaDeadlineForSeverity(severity);

    const record = await prisma.auditLog.create({
      data: {
        actorId: req.user?.id ?? null,
        organizationId: body.organizationId ?? null,
        action: "SUPPORT_CASE_CREATED",
        targetType: "SupportCase",
        targetId: caseId,
        metadata: {
          caseId,
          title: body.title,
          description: body.description ?? "",
          owner: body.owner ?? req.user?.fullName ?? req.user?.email ?? "Platform Ops",
          severity,
          status,
          slaDeadline,
          resolutionNote: "",
        },
      },
    });

    const supportCase: SupportCaseRecord = {
      caseId,
      title: body.title,
      description: body.description ?? "",
      owner: body.owner ?? req.user?.fullName ?? req.user?.email ?? "Platform Ops",
      severity,
      status,
      slaDeadline,
      organizationId: body.organizationId ?? null,
      resolutionNote: "",
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.createdAt.toISOString(),
    };

    res.status(201).json({ supportCase });
  } catch (err) {
    handleRouteError(res, err, "POST /api/ops/support-cases");
  }
});

/**
 * PATCH /api/ops/support-cases/:caseId — Update status, owner, severity, or SLA deadline (R18).
 */
router.patch("/support-cases/:caseId", async (req, res) => {
  try {
    const caseId = z.string().trim().min(1).max(80).parse(req.params.caseId);
    const body = z
      .object({
        status: z.enum(["OPEN", "ESCALATED", "RESOLVED"]).optional(),
        owner: z.string().trim().min(1).max(120).optional(),
        severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
        slaDeadline: z.string().trim().max(80).optional(),
        resolutionNote: z.string().trim().max(500).optional(),
      })
      .parse(req.body ?? {});

    const existingLogs = await prisma.auditLog.findMany({
      where: {
        targetType: "SupportCase",
        targetId: caseId,
        action: { in: ["SUPPORT_CASE_CREATED", "SUPPORT_CASE_UPDATED"] },
      },
      orderBy: { createdAt: "asc" },
      select: { targetId: true, organizationId: true, createdAt: true, metadata: true },
    });

    if (existingLogs.length === 0) {
      res.status(404).json({ error: "Support case not found." });
      return;
    }

    const previous = rebuildSupportCases(existingLogs)[0];
    await prisma.auditLog.create({
      data: {
        actorId: req.user?.id ?? null,
        organizationId: previous.organizationId,
        action: "SUPPORT_CASE_UPDATED",
        targetType: "SupportCase",
        targetId: caseId,
        metadata: {
          caseId,
          title: previous.title,
          description: previous.description,
          owner: body.owner ?? previous.owner,
          severity: body.severity ?? previous.severity,
          status: body.status ?? previous.status,
          slaDeadline: body.slaDeadline ?? previous.slaDeadline,
          resolutionNote: body.resolutionNote ?? previous.resolutionNote,
        },
      },
    });

    const updatedLogs = await prisma.auditLog.findMany({
      where: {
        targetType: "SupportCase",
        targetId: caseId,
        action: { in: ["SUPPORT_CASE_CREATED", "SUPPORT_CASE_UPDATED"] },
      },
      orderBy: { createdAt: "asc" },
      select: { targetId: true, organizationId: true, createdAt: true, metadata: true },
    });

    res.json({ supportCase: rebuildSupportCases(updatedLogs)[0] });
  } catch (err) {
    handleRouteError(res, err, "PATCH /api/ops/support-cases/:caseId");
  }
});

export default router;
