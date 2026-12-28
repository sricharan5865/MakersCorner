import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { Request, RequestHandler, Response } from "express";
import { z } from "zod";
import prisma from "./prisma";
import type { AuthUserPayload } from "../middleware/auth";
import { handleRouteError } from "./routeHelpers";
import { UnsafeUrlError } from "./urlSafety";

export interface EcosystemScope {
  orgId: string | null;
  actorId: string | null;
  scopeWhere: Prisma.AuditLogWhereInput;
}

export function getScope(user: AuthUserPayload): EcosystemScope {
  const orgId =
    user.organizationId && !user.organizationId.startsWith("demo-")
      ? user.organizationId
      : null;
  const actorId = user.id && !user.id.startsWith("demo-") ? user.id : null;
  const scopeWhere: Prisma.AuditLogWhereInput = orgId
    ? { organizationId: orgId }
    : { actorId: actorId ?? "__none__", organizationId: null };
  return { orgId, actorId, scopeWhere };
}

/**
 * Strictly user-scoped isolation for personal records (e.g. candidate
 * credentials, career goals, seeking preferences). Never shares across users
 * even when they belong to the same organization.
 */
export function getActorScope(user: AuthUserPayload): EcosystemScope {
  const actorId = user.id && !user.id.startsWith("demo-") ? user.id : null;
  return {
    orgId: null,
    actorId,
    scopeWhere: { actorId: actorId ?? "__none__", organizationId: null },
  };
}

export function asObj(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function toJson(value: Record<string, unknown>): Prisma.InputJsonValue {
  return value as unknown as Prisma.InputJsonValue;
}

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

export function wrapHandler(
  fn: (req: Request, res: Response, user: AuthUserPayload) => Promise<void>,
  context: string,
): RequestHandler {
  return async (req, res) => {
    try {
      await fn(req, res, req.user!);
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({
          error: err.issues[0]?.message || "Invalid request payload",
          issues: err.issues,
        });
        return;
      }
      if (err instanceof UnsafeUrlError) {
        res.status(400).json({ error: err.message });
        return;
      }
      handleRouteError(res, err, context);
    }
  };
}

export interface StoredRecord {
  id: string;
  auditId: string;
  createdAt: Date;
  [key: string]: unknown;
}

export async function listRecords(
  scopeWhere: Prisma.AuditLogWhereInput,
  targetType: string,
  take = 200,
): Promise<StoredRecord[]> {
  const rows = await prisma.auditLog.findMany({
    where: { ...scopeWhere, targetType },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(take, 1), 500),
  });
  return rows.map((row) => ({
    id: row.targetId,
    auditId: row.id,
    ...asObj(row.metadata),
    createdAt: row.createdAt,
  }));
}

export async function listGlobalRecords(
  targetType: string,
  take = 200,
): Promise<StoredRecord[]> {
  const rows = await prisma.auditLog.findMany({
    where: { targetType },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(take, 1), 500),
  });
  return rows.map((row) => ({
    id: row.targetId,
    auditId: row.id,
    ...asObj(row.metadata),
    createdAt: row.createdAt,
  }));
}

export async function findLatestRecord(
  scopeWhere: Prisma.AuditLogWhereInput,
  targetType: string,
  targetId?: string,
): Promise<StoredRecord | null> {
  const row = await prisma.auditLog.findFirst({
    where: {
      ...scopeWhere,
      targetType,
      ...(targetId ? { targetId } : {}),
    },
    orderBy: { createdAt: "desc" },
  });
  if (!row) return null;
  return {
    id: row.targetId,
    auditId: row.id,
    ...asObj(row.metadata),
    createdAt: row.createdAt,
  };
}

export async function createRecord(
  scope: EcosystemScope,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown>,
): Promise<StoredRecord> {
  const row = await prisma.auditLog.create({
    data: {
      actorId: scope.actorId,
      organizationId: scope.orgId,
      action,
      targetType,
      targetId,
      metadata: toJson(metadata),
    },
  });
  return {
    id: targetId,
    auditId: row.id,
    ...metadata,
    createdAt: row.createdAt,
  };
}

export async function patchRecord(
  scopeWhere: Prisma.AuditLogWhereInput,
  targetType: string,
  targetId: string,
  patch: Record<string, unknown>,
): Promise<StoredRecord | null> {
  const existing = await prisma.auditLog.findFirst({
    where: { ...scopeWhere, targetType, targetId },
    orderBy: { createdAt: "desc" },
  });
  if (!existing) return null;
  const nextMeta = {
    ...asObj(existing.metadata),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  const updated = await prisma.auditLog.update({
    where: { id: existing.id },
    data: { metadata: toJson(nextMeta) },
  });
  return {
    id: updated.targetId,
    auditId: updated.id,
    ...nextMeta,
    createdAt: updated.createdAt,
  };
}

export function safeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replaceAll('"', '""')}"`;
}

export function hashAuditDigest(payload: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
}
