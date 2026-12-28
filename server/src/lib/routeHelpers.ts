import type { Response } from "express";
import { Prisma } from "@prisma/client";
import prisma from "./prisma";
import { UnsafeUrlError } from "./urlSafety";
import type { AuthUserPayload } from "../middleware/auth";

const DB_CONNECTION_ERROR_CODES = new Set([
  "P1000",
  "P1001",
  "P1002",
  "P1003",
  "P1008",
  "P1017",
  "P2024",
]);

export function isPrismaConnectionError(err: unknown): boolean {
  if (
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientRustPanicError
  ) {
    return true;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return DB_CONNECTION_ERROR_CODES.has(err.code);
  }

  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes("can't reach database server") ||
      msg.includes("econnrefused") ||
      msg.includes("connection terminated") ||
      (msg.includes("database") && msg.includes("unavailable"))
    );
  }

  return false;
}

export class OrganizationRequiredError extends Error {
  constructor(message = "Valid organization membership is required") {
    super(message);
    this.name = "OrganizationRequiredError";
  }
}

export class ForbiddenError extends Error {
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function handleRouteError(
  res: Response,
  err: unknown,
  context: string,
): void {
  if (err instanceof ForbiddenError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof OrganizationRequiredError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof UnsafeUrlError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (isPrismaConnectionError(err)) {
    res.status(503).json({
      error: "Database is currently offline. Please try again later.",
      code: "DB_UNAVAILABLE",
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2025") {
      res.status(404).json({ error: "Requested record was not found" });
      return;
    }
    if (err.code === "P2002") {
      res.status(409).json({ error: "A conflicting record already exists" });
      return;
    }
    if (err.code === "P2003") {
      res.status(409).json({ error: "Referenced record does not exist or is still in use" });
      return;
    }
    if (err.code === "P2000") {
      res.status(400).json({ error: "One or more fields exceed the maximum allowed length" });
      return;
    }
    if (err.code === "P2023") {
      res.status(400).json({ error: "Invalid identifier or data format" });
      return;
    }
  }

  if (
    err instanceof Error &&
    "statusCode" in err &&
    typeof (err as { statusCode?: unknown }).statusCode === "number"
  ) {
    const code = (err as { statusCode: number }).statusCode;
    if (code >= 400 && code < 500) {
      res.status(code).json({ error: err.message });
      return;
    }
  }

  console.error(`[${context}] Error:`, err);
  res.status(500).json({ error: `Unable to complete ${context}` });
}

export async function resolveActorId(
  user?: AuthUserPayload,
): Promise<string | null> {
  // requireAuth has already loaded this user, so no extra query is needed and
  // audit entries can no longer end up without an actor (#40).
  if (!user || !user.id || user.id.startsWith("demo-")) {
    return null;
  }
  return user.id;
}

export async function resolveOrganizationId(
  preferredOrgId?: string | null,
): Promise<string> {
  if (preferredOrgId && !preferredOrgId.startsWith("demo-")) {
    const org = await prisma.organization.findUnique({
      where: { id: preferredOrgId },
      select: { id: true },
    });
    if (org) return org.id;
  }

  throw new OrganizationRequiredError(
    "A valid organizationId is required for this operation.",
  );
}

export async function resolveCandidateProfileId(
  user: AuthUserPayload,
): Promise<string | null> {
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { candidateProfile: { select: { id: true } } },
  });
  // Reads must not create rows: a GET used to silently persist a profile with
  // a fabricated headline "Open to opportunities" (#19). Callers that need a
  // profile created do so explicitly (see ensureCandidateProfileId).
  return dbUser?.candidateProfile?.id ?? null;
}

/**
 * Explicit version used by write paths that genuinely need a profile row to
 * exist (applying to a job, uploading a resume).
 */
export async function ensureCandidateProfileId(
  user: AuthUserPayload,
): Promise<string | null> {
  const existing = await resolveCandidateProfileId(user);
  if (existing) return existing;

  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { id: true, fullName: true },
  });
  if (!dbUser) return null;

  const created = await prisma.candidateProfile.upsert({
    where: { userId: dbUser.id },
    update: {},
    create: {
      userId: dbUser.id,
      headline: "",
      skills: [],
      certifications: [],
    },
    select: { id: true },
  });
  return created.id;
}
