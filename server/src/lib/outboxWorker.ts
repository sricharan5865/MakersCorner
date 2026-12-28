import type { Prisma } from "@prisma/client";
import prisma from "./prisma";
import {
  buildEventIdempotencyKey,
  dispatchDomainEvent,
  type DomainEventMap,
  type DomainEventName,
} from "./events";

const MAX_OUTBOX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 5_000;
const POLL_INTERVAL_MS = 10_000;
const PROCESSING_LEASE_MS = 120_000;

let workerTimer: NodeJS.Timeout | null = null;
let draining = false;

type OutboxClient = Pick<Prisma.TransactionClient, "domainEventOutbox">;

const REPEATABLE_OUTBOX_EVENTS = new Set<DomainEventName>([
  "candidate.indexed",
  "candidate.deleted",
  "application.status_changed",
]);

/**
 * Enqueue a domain event inside the caller's database transaction (or via prisma).
 * Unique idempotencyKey guarantees duplicate enqueues are safely ignored, while
 * repeatable events (re-index, delete, status transitions) are reset to PENDING
 * once a previous delivery has finished so updates are never permanently dropped.
 */
export async function enqueueOutboxEvent<K extends DomainEventName>(
  client: OutboxClient,
  event: K,
  payload: DomainEventMap[K],
): Promise<{ enqueued: boolean; idempotencyKey: string }> {
  const idempotencyKey = buildEventIdempotencyKey(event, payload);
  try {
    await client.domainEventOutbox.create({
      data: {
        event,
        idempotencyKey,
        payload: payload as unknown as Prisma.InputJsonValue,
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: new Date(),
      },
    });
    return { enqueued: true, idempotencyKey };
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      if (REPEATABLE_OUTBOX_EVENTS.has(event)) {
        const reset = await client.domainEventOutbox.updateMany({
          where: { idempotencyKey, status: { in: ["SENT", "FAILED"] } },
          data: {
            payload: payload as unknown as Prisma.InputJsonValue,
            status: "PENDING",
            attempts: 0,
            nextAttemptAt: new Date(),
            lastError: null,
            processedAt: null,
          },
        });
        if (reset.count > 0) {
          return { enqueued: true, idempotencyKey };
        }
        // S-025: When a row is already PENDING or PROCESSING, update its payload
        // so newer data is not silently dropped.
        const refreshed = await client.domainEventOutbox.updateMany({
          where: { idempotencyKey, status: { in: ["PENDING", "PROCESSING"] } },
          data: {
            payload: payload as unknown as Prisma.InputJsonValue,
          },
        });
        return { enqueued: refreshed.count > 0, idempotencyKey };
      }
      return { enqueued: false, idempotencyKey };
    }
    throw err;
  }
}

export async function processPendingOutboxBatch(limit = 20): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
}> {
  if (draining) return { processed: 0, succeeded: 0, failed: 0 };
  draining = true;
  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  try {
    const now = new Date();
    const staleLeaseCutoff = new Date(now.getTime() - PROCESSING_LEASE_MS);
    // Reclaim abandoned PROCESSING leases left behind by crashed workers (F08),
    // but mark rows that have already hit MAX_OUTBOX_ATTEMPTS as FAILED to stop poison loops.
    await prisma.domainEventOutbox.updateMany({
      where: {
        status: "PROCESSING",
        updatedAt: { lte: staleLeaseCutoff },
        attempts: { gte: MAX_OUTBOX_ATTEMPTS },
      },
      data: {
        status: "FAILED",
        lastError: "Exceeded max attempts while processing lease expired",
      },
    });
    await prisma.domainEventOutbox.updateMany({
      where: {
        status: "PROCESSING",
        updatedAt: { lte: staleLeaseCutoff },
        attempts: { lt: MAX_OUTBOX_ATTEMPTS },
      },
      data: { status: "PENDING" },
    });
    const rows = await prisma.domainEventOutbox.findMany({
      where: {
        status: "PENDING",
        nextAttemptAt: { lte: now },
      },
      orderBy: [{ nextAttemptAt: "asc" }, { createdAt: "asc" }],
      take: limit,
    });

    for (const row of rows) {
      const claim = await prisma.domainEventOutbox.updateMany({
        where: { id: row.id, status: "PENDING" },
        data: { status: "PROCESSING", attempts: { increment: 1 } },
      });
      if (claim.count === 0) continue;

      processed += 1;
      const attempts = row.attempts + 1;
      const result = await dispatchDomainEvent(
        row.event as DomainEventName,
        row.payload as DomainEventMap[DomainEventName],
        {
          maxAttempts: 1,
          baseDelayMs: 0,
          dedupeWindowMs: 0,
          recordDeadLetter: row.attempts + 1 >= MAX_OUTBOX_ATTEMPTS,
        },
      );

      if (result.ok) {
        await prisma.domainEventOutbox.update({
          where: { id: row.id },
          data: { status: "SENT", processedAt: new Date(), lastError: null },
        });
        succeeded += 1;
      } else {
        const isTerminal = attempts >= MAX_OUTBOX_ATTEMPTS;
        const backoffMs = BASE_BACKOFF_MS * Math.pow(2, attempts - 1);
        await prisma.domainEventOutbox.update({
          where: { id: row.id },
          data: {
            status: isTerminal ? "FAILED" : "PENDING",
            nextAttemptAt: new Date(Date.now() + backoffMs),
            lastError: (result.error ?? "Unknown error").slice(0, 500),
          },
        });
        failed += 1;
      }
    }
  } finally {
    draining = false;
  }

  return { processed, succeeded, failed };
}

export async function getOutboxStats() {
  const [pending, processing, sent, failed, recentFailed] = await Promise.all([
    prisma.domainEventOutbox.count({ where: { status: "PENDING" } }),
    prisma.domainEventOutbox.count({ where: { status: "PROCESSING" } }),
    prisma.domainEventOutbox.count({ where: { status: "SENT" } }),
    prisma.domainEventOutbox.count({ where: { status: "FAILED" } }),
    prisma.domainEventOutbox.findMany({
      where: { status: "FAILED" },
      orderBy: { updatedAt: "desc" },
      take: 20,
      select: {
        id: true,
        event: true,
        idempotencyKey: true,
        attempts: true,
        lastError: true,
        updatedAt: true,
      },
    }),
  ]);
  return { pending, processing, sent, failed, recentFailed };
}

export function startOutboxWorker(): void {
  if (workerTimer) return;
  workerTimer = setInterval(() => {
    void processPendingOutboxBatch(20).catch((err) => {
      console.error("[outbox-worker] batch error:", err instanceof Error ? err.message : err);
    });
  }, POLL_INTERVAL_MS);
  workerTimer.unref?.();
}

export function stopOutboxWorker(): void {
  if (!workerTimer) return;
  clearInterval(workerTimer);
  workerTimer = null;
}
