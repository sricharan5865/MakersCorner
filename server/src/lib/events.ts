import { EventEmitter } from "node:events";
import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "./prisma";
import { decryptSecret } from "./secrets";
import { assertSafeServiceUrlResolved, pinnedRequest } from "./urlSafety";
import { notifyOrgRoles, notifySuperAdmins, notifyUser } from "../services/notificationService";
import { runAutomationRulesForEvent } from "../services/automationRunner";

export type DomainEventMap = {
  "application.status_changed": {
    applicationId: string;
    fromStage: string | null;
    toStage: string;
    actorId?: string | null;
    note?: string;
    candidateUserId?: string | null;
    organizationId?: string | null;
    /** When true, caller already wrote ApplicationStatusHistory inside its transaction. */
    historyRecorded?: boolean;
  };
  "offer.accepted": {
    offerId: string;
    applicationId: string;
    candidateId: string;
    organizationId: string;
    roleTitle: string;
    candidateName: string;
  };
  "assessment.assigned": {
    submissionId: string;
    candidateUserId: string;
    organizationId: string;
    title: string;
  };
  "assessment.submitted": {
    submissionId: string;
    organizationId: string;
    candidateName: string;
    title: string;
  };
  "document.requested": {
    documentId: string;
    candidateUserId: string;
    organizationId: string;
    label: string;
  };
  "document.uploaded": {
    documentId: string;
    organizationId: string;
    candidateName: string;
    label: string;
  };
  "document.reviewed": {
    documentId: string;
    candidateUserId: string;
    organizationId: string;
    label: string;
    status: string;
  };
  "candidate.indexed": {
    candidateId: string;
    reason?: string;
  };
  "candidate.deleted": {
    candidateId: string;
  };
};

export type DomainEventName = keyof DomainEventMap;

export interface FailedDomainEventRecord {
  event: DomainEventName;
  idempotencyKey: string;
  attempts: number;
  error: string;
  failedAt: string;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  dedupeWindowMs?: number;
  recordDeadLetter?: boolean;
}

const MAX_DEAD_LETTER = 200;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 100;
const DEFAULT_DEDUPE_WINDOW_MS = 30_000;

const metrics = {
  emitted: 0,
  succeeded: 0,
  retried: 0,
  deduplicated: 0,
  failed: 0,
};

const deadLetterQueue: FailedDomainEventRecord[] = [];
const recentIdempotencyKeys = new Map<string, number>();

export function buildEventIdempotencyKey<K extends DomainEventName>(
  event: K,
  payload: DomainEventMap[K],
): string {
  switch (event) {
    case "application.status_changed": {
      const p = payload as DomainEventMap["application.status_changed"];
      return `${event}:${p.applicationId}:${p.fromStage ?? "none"}->${p.toStage}`;
    }
    case "offer.accepted": {
      const p = payload as DomainEventMap["offer.accepted"];
      return `${event}:${p.offerId}:${p.applicationId}`;
    }
    case "assessment.assigned":
    case "assessment.submitted": {
      const p = payload as DomainEventMap["assessment.assigned" | "assessment.submitted"];
      return `${event}:${p.submissionId}`;
    }
    case "document.requested": {
      const p = payload as DomainEventMap["document.requested"];
      return `${event}:${p.documentId}`;
    }
    case "document.uploaded": {
      const p = payload as DomainEventMap["document.uploaded"];
      return `${event}:${p.documentId}`;
    }
    case "document.reviewed": {
      const p = payload as DomainEventMap["document.reviewed"];
      return `${event}:${p.documentId}:${p.status}`;
    }
    case "candidate.indexed": {
      const p = payload as DomainEventMap["candidate.indexed"];
      return `${event}:${p.candidateId}:${p.reason ?? "update"}`;
    }
    case "candidate.deleted": {
      const p = payload as DomainEventMap["candidate.deleted"];
      return `${event}:${p.candidateId}`;
    }
    default:
      return `${event}:${Date.now()}`;
  }
}

function pruneIdempotencyKeys(now: number, windowMs: number): void {
  if (windowMs <= 0 || recentIdempotencyKeys.size < 500) return;
  for (const [key, ts] of recentIdempotencyKeys.entries()) {
    if (now - ts > windowMs) recentIdempotencyKeys.delete(key);
  }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runWithRetry(
  event: DomainEventName,
  idempotencyKey: string,
  task: () => Promise<void>,
  opts: RetryOptions = {},
): Promise<{ ok: boolean; attempts: number; deduplicated?: boolean; error?: string }> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const baseDelayMs = Math.max(0, opts.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);
  const dedupeWindowMs = Math.max(0, opts.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS);

  const now = Date.now();
  pruneIdempotencyKeys(now, dedupeWindowMs);
  if (dedupeWindowMs > 0) {
    const prev = recentIdempotencyKeys.get(idempotencyKey);
    if (prev !== undefined && now - prev < dedupeWindowMs) {
      metrics.deduplicated += 1;
      return { ok: true, attempts: 0, deduplicated: true };
    }
    recentIdempotencyKeys.set(idempotencyKey, now);
  }

  let lastError = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await task();
      metrics.succeeded += 1;
      return { ok: true, attempts: attempt };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < maxAttempts) {
        metrics.retried += 1;
        await sleep(baseDelayMs * Math.pow(2, attempt - 1));
      }
    }
  }

  // Allow future re-dispatch after failure by clearing the dedupe entry.
  recentIdempotencyKeys.delete(idempotencyKey);
  if (opts.recordDeadLetter !== false) {
    metrics.failed += 1;
    const record: FailedDomainEventRecord = {
      event,
      idempotencyKey,
      attempts: maxAttempts,
      error: lastError.slice(0, 500),
      failedAt: new Date().toISOString(),
    };
    deadLetterQueue.unshift(record);
    if (deadLetterQueue.length > MAX_DEAD_LETTER) {
      deadLetterQueue.length = MAX_DEAD_LETTER;
    }
    console.error(`[domain-events] failed ${event} (${idempotencyKey}) after ${maxAttempts} attempts: ${lastError}`);
  }
  return { ok: false, attempts: maxAttempts, error: lastError };
}

export function getDomainEventMetrics() {
  return {
    ...metrics,
    deadLetterCount: deadLetterQueue.length,
    recentFailures: deadLetterQueue.slice(0, 20),
  };
}

export function resetDomainEventStateForTests(): void {
  metrics.emitted = 0;
  metrics.succeeded = 0;
  metrics.retried = 0;
  metrics.deduplicated = 0;
  metrics.failed = 0;
  deadLetterQueue.length = 0;
  recentIdempotencyKeys.clear();
}

export async function dispatchOrgWebhooks(
  organizationId: string,
  event: string,
  payload: unknown,
): Promise<void> {
  try {
    const subs = await prisma.webhookSubscription.findMany({
      where: { organizationId, isActive: true },
      select: {
        id: true,
        url: true,
        events: true,
        secretEncrypted: true,
      },
    });
    const matching = subs.filter(
      (sub) => Array.isArray(sub.events) && (sub.events.includes(event) || sub.events.includes("*")),
    );
    if (matching.length === 0) return;

    const body = JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
      data: payload,
    });

    for (const sub of matching) {
      let responseCode: number | null = null;
      let delivered = false;
      let lastError = "";
      try {
        const secret = decryptSecret(sub.secretEncrypted);
        const signature = secret
          ? `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`
          : "";
        const target = await assertSafeServiceUrlResolved(sub.url, {
          label: "Webhook URL",
          env: "WEBHOOK_ALLOW_PRIVATE",
        });
        const res = await pinnedRequest(target, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-MakersCorner-Event": event,
            ...(signature ? { "X-MakersCorner-Signature": signature } : {}),
          },
          body,
          timeoutMs: 5_000,
        });
        responseCode = res.status;
        delivered = res.ok;
        if (!res.ok) {
          lastError = `HTTP ${res.status}`.slice(0, 500);
        }
      } catch (err) {
        lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      }

      const status = delivered ? "DELIVERED" : "FAILED";
      try {
        await prisma.$transaction([
          prisma.webhookDelivery.create({
            data: {
              subscriptionId: sub.id,
              event,
              payloadJson: payload as Prisma.InputJsonValue,
              status,
              attempts: 1,
              responseCode,
              lastError,
            },
          }),
          prisma.webhookSubscription.update({
            where: { id: sub.id },
            data: {
              lastStatus: status,
              ...(delivered ? { lastDeliveredAt: new Date() } : {}),
            },
          }),
        ]);
      } catch (recordErr) {
        console.warn(
          `[webhooks] Failed to record delivery for subscription ${sub.id}:`,
          recordErr instanceof Error ? recordErr.message : recordErr,
        );
      }
    }
  } catch (err) {
    console.warn(
      "[webhooks] dispatchOrgWebhooks failed:",
      err instanceof Error ? err.message : err,
    );
  }
}

export async function dispatchDomainEvent<K extends DomainEventName>(
  event: K,
  payload: DomainEventMap[K],
  opts: RetryOptions = {},
): Promise<{ ok: boolean; attempts: number; deduplicated?: boolean; error?: string }> {
  const key = buildEventIdempotencyKey(event, payload);
  const result = await runWithRetry(event, key, async () => {
    switch (event) {
      case "application.status_changed": {
        const p = payload as DomainEventMap["application.status_changed"];
        if (!p.historyRecorded) {
          await prisma.applicationStatusHistory.create({
            data: {
              applicationId: p.applicationId,
              fromStage: p.fromStage,
              toStage: p.toStage,
              actorId: p.actorId ?? null,
              note: (p.note ?? "").slice(0, 500),
            },
          });
        }
        if (p.organizationId) {
          void runAutomationRulesForEvent({
            organizationId: p.organizationId,
            event,
            targetId: p.applicationId,
            summary: `Application moved from ${p.fromStage ?? "New"} to ${p.toStage}${p.note ? ` — ${p.note}` : ""}`,
            dryRun: false,
          }).catch((err) => {
            console.warn(
              "[automationRunner] application.status_changed failed:",
              err instanceof Error ? err.message : err,
            );
          });
        }
        return;
      }
      case "offer.accepted": {
        const p = payload as DomainEventMap["offer.accepted"];
        const defaultTasks = [
          "Confirm joining date & reporting location",
          "Upload identity & address proof",
          "Upload education & relieving documents",
          "Review and acknowledge employment agreement",
        ];
        await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Application" WHERE id = ${p.applicationId} FOR UPDATE`;
          const existing = await tx.onboardingTask.count({
            where: { applicationId: p.applicationId },
          });
          if (existing === 0) {
            await tx.onboardingTask.createMany({
              data: defaultTasks.map((title) => ({
                applicationId: p.applicationId,
                candidateId: p.candidateId,
                organizationId: p.organizationId,
                title,
                ownerRole: "CANDIDATE",
                status: "PENDING",
              })),
            });
          }
        });
        await notifySuperAdmins(
          {
            category: "ONBOARDING",
            title: `Onboarding started: ${p.candidateName}`,
            detail: `Accepted offer for ${p.roleTitle}.`,
            to: "/admin/analytics",
          },
          { throwOnError: true },
        );
        void runAutomationRulesForEvent({
          organizationId: p.organizationId,
          event,
          targetId: p.offerId,
          summary: `Offer accepted by ${p.candidateName} for ${p.roleTitle}`,
          dryRun: false,
        }).catch((err) => {
          console.warn(
            "[automationRunner] offer.accepted failed:",
            err instanceof Error ? err.message : err,
          );
        });
        return;
      }
      case "assessment.assigned": {
        const p = payload as DomainEventMap["assessment.assigned"];
        await notifyUser(
          p.candidateUserId,
          {
            organizationId: p.organizationId,
            category: "ASSESSMENT",
            title: `New assessment assigned: ${p.title}`,
            detail: "Complete your assessment from the Assessments page.",
            to: "/candidate/assessments",
          },
          { throwOnError: true },
        );
        return;
      }
      case "assessment.submitted": {
        const p = payload as DomainEventMap["assessment.submitted"];
        await notifyOrgRoles(
          p.organizationId,
          ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"],
          {
            category: "ASSESSMENT",
            title: `Assessment submitted: ${p.candidateName}`,
            detail: `Submitted "${p.title}" — ready for review.`,
            to: "/employer/assessments",
          },
          { throwOnError: true },
        );
        return;
      }
      case "document.requested": {
        const p = payload as DomainEventMap["document.requested"];
        await notifyUser(
          p.candidateUserId,
          {
            organizationId: p.organizationId,
            category: "DOCUMENT",
            title: `Document requested: ${p.label}`,
            detail: "Please upload the requested document in your Onboarding portal.",
            to: "/candidate/onboarding",
          },
          { throwOnError: true },
        );
        return;
      }
      case "document.uploaded": {
        const p = payload as DomainEventMap["document.uploaded"];
        await notifyOrgRoles(
          p.organizationId,
          ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"],
          {
            category: "DOCUMENT",
            title: `Document uploaded: ${p.candidateName}`,
            detail: `Uploaded "${p.label}" — ready for verification.`,
            to: "/employer/onboarding",
          },
          { throwOnError: true },
        );
        return;
      }
      case "document.reviewed": {
        const p = payload as DomainEventMap["document.reviewed"];
        await notifyUser(
          p.candidateUserId,
          {
            organizationId: p.organizationId,
            category: "DOCUMENT",
            title: `Document ${p.status.toLowerCase()}: ${p.label}`,
            detail: "Check your Onboarding portal for details.",
            to: "/candidate/onboarding",
          },
          { throwOnError: true },
        );
        return;
      }
      case "candidate.indexed": {
        const p = payload as DomainEventMap["candidate.indexed"];
        const { syncCandidateToSearchBackends } = await import("../services/enterpriseSearch");
        await syncCandidateToSearchBackends(p.candidateId);
        return;
      }
      case "candidate.deleted": {
        const p = payload as DomainEventMap["candidate.deleted"];
        const { deleteCandidateFromSearchBackends } = await import("../services/enterpriseSearch");
        await deleteCandidateFromSearchBackends(p.candidateId);
        return;
      }
    }
  }, opts);

  const orgId =
    payload && typeof payload === "object" && "organizationId" in payload
      ? (payload as { organizationId?: unknown }).organizationId
      : undefined;
  if (result.ok && !result.deduplicated && typeof orgId === "string" && orgId.trim()) {
    void dispatchOrgWebhooks(orgId, event, payload);
  }
  return result;
}

class DomainEventBus extends EventEmitter {
  emitEvent<K extends DomainEventName>(event: K, payload: DomainEventMap[K]): void {
    metrics.emitted += 1;
    this.emit(event, payload);
  }
}

export const domainEvents = new DomainEventBus();

const ALL_EVENTS: DomainEventName[] = [
  "application.status_changed",
  "offer.accepted",
  "assessment.assigned",
  "assessment.submitted",
  "document.requested",
  "document.uploaded",
  "document.reviewed",
  "candidate.indexed",
  "candidate.deleted",
];

for (const eventName of ALL_EVENTS) {
  domainEvents.on(eventName, (payload: DomainEventMap[typeof eventName]) => {
    void dispatchDomainEvent(eventName, payload);
  });
}
