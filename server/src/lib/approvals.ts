import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

export interface ApprovalRequestInput {
  organizationId: string;
  agentName: string;
  actionType: string;
  targetType: string;
  targetId: string;
  summary: string;
  payloadJson?: Record<string, unknown>;
  requestedById?: string | null;
}

const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeJson((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

function hashPayload(payload: unknown): string {
  const normalized = canonicalizeJson(payload ?? {});
  return crypto.createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

export interface ApprovalDigestInput {
  draft: unknown;
  audience: unknown;
  promptRevision: string;
}

/**
 * Computes a deterministic SHA-256 digest binding an AI approval decision to
 * the exact draft content, target audience, and prompt revision (MC-223).
 */
export function computeApprovalDigest(input: ApprovalDigestInput): string {
  return hashPayload({
    draft: input.draft ?? null,
    audience: input.audience ?? null,
    promptRevision: String(input.promptRevision ?? "").trim(),
  });
}

export function isApprovalDigestValid(
  approvedDigest: string | null | undefined,
  current: ApprovalDigestInput,
): boolean {
  if (!approvedDigest || typeof approvedDigest !== "string") return false;
  return approvedDigest === computeApprovalDigest(current);
}

/**
 * Checks if an action already has a recent APPROVED record in AgentApproval whose
 * payload hash matches the requested payload (S-013); otherwise creates a PENDING
 * record under an advisory transaction lock to prevent duplicate pending rows (S-014).
 */
export async function ensureAgentApproval(input: ApprovalRequestInput): Promise<{
  approved: boolean;
  approvalId: string;
  status: string;
}> {
  const requestedPayloadHash = hashPayload(input.payloadJson ?? {});
  const freshSince = new Date(Date.now() - APPROVAL_TTL_MS);

  const recentApproved = await prisma.agentApproval.findMany({
    where: {
      organizationId: input.organizationId,
      actionType: input.actionType,
      targetType: input.targetType,
      targetId: input.targetId,
      status: "APPROVED",
      reviewedAt: { gte: freshSince },
    },
    orderBy: { reviewedAt: "desc" },
    select: { id: true, status: true, payloadJson: true },
  });

  const matchingApproved = recentApproved.find(
    (row) => hashPayload(row.payloadJson) === requestedPayloadHash
  );

  if (matchingApproved) {
    return { approved: true, approvalId: matchingApproved.id, status: matchingApproved.status };
  }

  const lockKey = `approval_${input.organizationId}_${input.targetId}`;

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const pending = await tx.agentApproval.findFirst({
      where: {
        organizationId: input.organizationId,
        actionType: input.actionType,
        targetType: input.targetType,
        targetId: input.targetId,
        status: "PENDING",
      },
      select: { id: true, status: true },
    });

    if (pending) {
      return { approved: false, approvalId: pending.id, status: pending.status };
    }

    const created = await tx.agentApproval.create({
      data: {
        organizationId: input.organizationId,
        agentName: input.agentName,
        actionType: input.actionType,
        targetType: input.targetType,
        targetId: input.targetId,
        summary: input.summary.slice(0, 500),
        payloadJson: (input.payloadJson ?? {}) as Prisma.InputJsonValue,
        status: "PENDING",
        requestedById: input.requestedById ?? null,
      },
      select: { id: true, status: true },
    });

    return { approved: false, approvalId: created.id, status: created.status };
  });
}
