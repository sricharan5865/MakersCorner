import type { Response } from "express";
import { Prisma } from "@prisma/client";
import prisma from "./prisma";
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
      msg.includes("database") && msg.includes("unavailable")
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

export function handleRouteError(
  res: Response,
  err: unknown,
  context: string,
): void {
  if (err instanceof OrganizationRequiredError) {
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
  }

  console.error(`[${context}] Error:`, err);
  res.status(500).json({ error: `Unable to complete ${context}` });
}

export async function resolveActorId(
  user?: AuthUserPayload,
): Promise<string | null> {
  if (!user || user.id.startsWith("demo-")) {
    return null;
  }
  const existing = await prisma.user.findUnique({
    where: { id: user.id },
    select: { id: true },
  });
  return existing?.id ?? null;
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
  const dbUser = user.id.startsWith("demo-")
    ? await prisma.user.findUnique({
        where: { email: user.email },
        include: { candidateProfile: true },
      })
    : await prisma.user.findUnique({
        where: { id: user.id },
        include: { candidateProfile: true },
      });

  if (!dbUser) return null;
  if (dbUser.candidateProfile) return dbUser.candidateProfile.id;

  const createdProfile = await prisma.candidateProfile.create({
    data: {
      userId: dbUser.id,
      headline: "Open to opportunities",
      skills: [],
      certifications: [],
    },
    select: { id: true },
  });
  return createdProfile.id;
}
