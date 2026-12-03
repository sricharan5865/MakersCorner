import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import type { UserRole } from "@prisma/client";
import prisma from "../lib/prisma";

export interface AuthUserPayload {
  id: string;
  email: string;
  fullName: string;
  /** Narrowed to the Prisma enum so role checks are type-checked. */
  role: UserRole;
  organizationId?: string | null;
  organizationName?: string | null;
}

interface JwtTokenClaims {
  sub: string;
  role: UserRole;
  orgId?: string | null;
  ver: number;
  jti: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserPayload;
    }
  }
}

const FORBIDDEN_SECRETS = new Set([
  "dev-secret-change-me",
  "talent-network-dev-jwt-secret",
  "change-me",
  "secret",
]);

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret || secret.length < 16 || FORBIDDEN_SECRETS.has(secret)) {
    throw new Error("JWT_SECRET environment variable must be set to a strong secret (min 16 chars)");
  }
  return secret;
}

export function signAuthToken(user: {
  id: string;
  role: UserRole;
  organizationId?: string | null;
  tokenVersion?: number;
}): string {
  const claims: JwtTokenClaims = {
    sub: user.id,
    role: user.role,
    orgId: user.organizationId ?? null,
    ver: user.tokenVersion ?? 0,
    jti: crypto.randomUUID(),
  };
  return jwt.sign(claims, getJwtSecret(), {
    algorithm: "HS256",
    expiresIn: "7d",
  });
}

export function verifyAuthToken(token: string): JwtTokenClaims {
  return jwt.verify(token, getJwtSecret(), {
    algorithms: ["HS256"],
  }) as JwtTokenClaims;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or invalid authorization header" });
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token || token.startsWith("demo-local-")) {
    res.status(401).json({ error: "Missing or invalid bearer token" });
    return;
  }

  try {
    const decoded = verifyAuthToken(token);
    const userId = decoded?.sub;
    if (!userId || !decoded?.role || userId.startsWith("demo-")) {
      res.status(401).json({ error: "Invalid token claims" });
      return;
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        tokenVersion: true,
        organizationId: true,
        organization: { select: { name: true, status: true } },
      },
    });

    if (!dbUser) {
      res.status(401).json({ error: "Account no longer exists" });
      return;
    }

    if (!dbUser.isActive) {
      res.status(403).json({ error: "Your account has been suspended. Please contact an administrator." });
      return;
    }

    if (typeof decoded.ver !== "number" || decoded.ver !== dbUser.tokenVersion) {
      res.status(401).json({ error: "Session has been revoked. Please sign in again." });
      return;
    }

    if (dbUser.role !== "CANDIDATE" && dbUser.role !== "SUPER_ADMIN") {
      if (!dbUser.organizationId || !dbUser.organization) {
        res.status(403).json({
          error: "Your employer account is not linked to an active organization.",
        });
        return;
      }
      if (dbUser.organization.status !== "ACTIVE" && dbUser.organization.status !== "TRIAL") {
        res.status(403).json({
          error:
            dbUser.organization.status === "SUSPENDED"
              ? "Your organization access has been suspended. Please contact support."
              : "Your employer organization is pending admin approval.",
        });
        return;
      }
    }

    req.user = {
      id: dbUser.id,
      email: dbUser.email,
      fullName: dbUser.fullName,
      role: dbUser.role,
      organizationId: dbUser.organizationId ?? null,
      organizationName: dbUser.organization?.name ?? null,
    };
    next();
  } catch (err) {
    // A missing/weak JWT_SECRET is a server misconfiguration, not a bad token.
    // Reporting it as 401 hides the real problem from operators (#15).
    if (err instanceof jwt.JsonWebTokenError || err instanceof jwt.NotBeforeError) {
      res.status(401).json({ error: "Invalid or expired token" });
      return;
    }
    if (err instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: "Invalid or expired token" });
      return;
    }
    if (
      err instanceof Error &&
      err.message.includes("JWT_SECRET environment variable")
    ) {
      console.error("[auth] Configuration error:", err.message);
      res.status(500).json({ error: "Server authentication configuration error" });
      return;
    }
    console.error("[auth] Unexpected authentication failure:", err);
    res.status(500).json({ error: "Unable to verify session" });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: "Insufficient permissions for this action" });
      return;
    }

    next();
  };
}
