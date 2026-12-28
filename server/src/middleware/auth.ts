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
  iat?: number;
  exp?: number;
}

/**
 * Per-session revocation. `tokenVersion` can only invalidate every device at
 * once, so signing out on one device used to sign the user out everywhere.
 * A revoked jti is dropped from memory once its own token expires.
 */
const revokedSessions = new Map<string, number>();
const MAX_REVOKED_SESSIONS = 10_000;
const REVOKED_PRUNE_INTERVAL_MS = 10 * 60 * 1000;
let lastRevokedPruneAt = 0;

export function revokeToken(jti: string | undefined, expSeconds?: number): void {
  if (!jti) return;
  const now = Date.now();
  if (revokedSessions.size >= MAX_REVOKED_SESSIONS) {
    for (const [k, exp] of revokedSessions.entries()) {
      if (exp <= now) revokedSessions.delete(k);
    }
    if (revokedSessions.size >= MAX_REVOKED_SESSIONS) {
      const oldestKey = revokedSessions.keys().next().value;
      if (oldestKey !== undefined) revokedSessions.delete(oldestKey);
    }
  }
  const expiresAt = expSeconds ? expSeconds * 1000 : now + 7 * 24 * 60 * 60 * 1000;
  revokedSessions.set(jti, expiresAt);

  // Persist revoked JTI so revocations survive restarts and span instances.
  const expiresAtDate = new Date(expiresAt);
  void prisma.revokedToken
    .upsert({
      where: { jti },
      create: { jti, expiresAt: expiresAtDate },
      update: { expiresAt: expiresAtDate },
    })
    .catch((err) => {
      console.error("[auth] Failed to persist revoked token:", err);
    });

  if (now - lastRevokedPruneAt >= REVOKED_PRUNE_INTERVAL_MS) {
    lastRevokedPruneAt = now;
    void prisma.revokedToken
      .deleteMany({ where: { expiresAt: { lte: new Date(now) } } })
      .catch((err) => {
        console.warn("[auth] Failed to prune expired revoked tokens:", err);
      });
  }
}

export function isTokenRevoked(jti: string | undefined): boolean {
  if (!jti) return true;
  const expiresAt = revokedSessions.get(jti);
  if (expiresAt === undefined) return false;
  if (expiresAt <= Date.now()) {
    revokedSessions.delete(jti);
    return false;
  }
  return true;
}

export async function isTokenRevokedPersistent(jti: string | undefined): Promise<boolean> {
  if (!jti) return true;
  if (isTokenRevoked(jti)) return true;

  const row = await prisma.revokedToken.findUnique({
    where: { jti },
    select: { expiresAt: true },
  });
  if (!row) return false;

  const expiresAtMs = row.expiresAt.getTime();
  if (expiresAtMs <= Date.now()) {
    void prisma.revokedToken
      .deleteMany({ where: { jti } })
      .catch((err) => {
        console.warn("[auth] Failed to delete expired revoked token:", err);
      });
    return false;
  }

  revokedSessions.set(jti, expiresAtMs);
  return true;
}

export function revokeAllUserSessions(userId: string): void {
  if (!userId) return;
  void prisma.userSession
    .findMany({
      where: { userId, revokedAt: null },
      select: { jti: true, expiresAt: true },
    })
    .then(async (sessions) => {
      if (sessions.length === 0) return;
      await prisma.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      for (const s of sessions) {
        revokeToken(s.jti, Math.floor(s.expiresAt.getTime() / 1000));
      }
    })
    .catch((err) => {
      console.warn("[auth] Failed to revoke all user sessions:", err);
    });
}

export const SESSION_COOKIE_NAME = "tn_session";

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return null;
}

/** Extracts the JWT from the Authorization header first (matching CSRF check), then the httpOnly session cookie. */
export function extractRequestToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    const token = header.slice("Bearer ".length).trim();
    if (token && !token.startsWith("demo-local-")) return token;
  }
  const cookieToken = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
  if (cookieToken && !cookieToken.startsWith("demo-local-")) {
    return cookieToken;
  }
  return null;
}

export const DEFAULT_SESSION_TIMEOUT_MINS = 7 * 24 * 60;
const MIN_SESSION_TIMEOUT_MINS = 15;
const MAX_SESSION_TIMEOUT_MINS = 1440;
const ORG_POLICY_CACHE_TTL_MS = 30_000;

interface CachedOrgPolicy {
  requireMfa: boolean;
  sessionTimeoutMins: number;
  expiresAt: number;
}

const orgPolicyCache = new Map<string, CachedOrgPolicy>();

function parseOrgSecurityPolicy(raw: unknown): { requireMfa: boolean; sessionTimeoutMins: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { requireMfa: false, sessionTimeoutMins: DEFAULT_SESSION_TIMEOUT_MINS };
  }
  const obj = raw as Record<string, unknown>;
  const requireMfa = Boolean(obj.requireMfa);
  const rawTimeout = obj.sessionTimeoutMins;
  let sessionTimeoutMins = DEFAULT_SESSION_TIMEOUT_MINS;
  if (typeof rawTimeout === "number" && Number.isFinite(rawTimeout)) {
    sessionTimeoutMins = Math.min(
      MAX_SESSION_TIMEOUT_MINS,
      Math.max(MIN_SESSION_TIMEOUT_MINS, Math.round(rawTimeout)),
    );
  }
  return { requireMfa, sessionTimeoutMins };
}

export function invalidateOrgSecurityPolicyCache(orgId?: string): void {
  if (orgId) {
    orgPolicyCache.delete(orgId);
  } else {
    orgPolicyCache.clear();
  }
}

export async function getOrgSecurityPolicy(
  orgId: string | null | undefined,
): Promise<{ requireMfa: boolean; sessionTimeoutMins: number }> {
  if (!orgId) {
    return { requireMfa: false, sessionTimeoutMins: DEFAULT_SESSION_TIMEOUT_MINS };
  }
  const now = Date.now();
  const cached = orgPolicyCache.get(orgId);
  if (cached && cached.expiresAt > now) {
    return { requireMfa: cached.requireMfa, sessionTimeoutMins: cached.sessionTimeoutMins };
  }
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { securityPolicyJson: true },
  });
  const parsed = parseOrgSecurityPolicy(org?.securityPolicyJson);
  orgPolicyCache.set(orgId, {
    ...parsed,
    expiresAt: now + ORG_POLICY_CACHE_TTL_MS,
  });
  return parsed;
}

export async function getOrgSessionTimeoutMins(
  orgId: string | null | undefined,
): Promise<number> {
  const policy = await getOrgSecurityPolicy(orgId);
  return policy.sessionTimeoutMins;
}

function isMfaSafeAuthPath(req: Request): boolean {
  const rawUrl = req.originalUrl || req.url || req.path || "";
  const pathname = rawUrl.split("?")[0].replace(/\/+$/, "") || "/";
  return (
    pathname === "/api/auth/me" ||
    pathname === "/api/auth/logout" ||
    pathname === "/api/auth/mfa" ||
    pathname.startsWith("/api/auth/mfa/") ||
    pathname === "/api/auth/sessions" ||
    pathname.startsWith("/api/auth/sessions/")
  );
}

export function setSessionCookie(
  res: Response,
  req: Request,
  token: string,
  expiresInSeconds?: number,
): void {
  const isHttps = process.env.NODE_ENV === "production" || req.secure;
  const maxAgeMs =
    typeof expiresInSeconds === "number" && Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
      ? Math.round(expiresInSeconds * 1000)
      : 7 * 24 * 3600 * 1000;
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: "strict",
    maxAge: maxAgeMs,
    path: "/",
  });
}

export function clearSessionCookie(res: Response, req: Request): void {
  const isHttps = process.env.NODE_ENV === "production" || req.secure;
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: "strict",
    path: "/",
  });
}

/** Reads the claims of the session token on a request, or null when unusable. */
export function getBearerClaims(req: Request): JwtTokenClaims | null {
  const token = extractRequestToken(req);
  if (!token) return null;
  try {
    return verifyAuthToken(token);
  } catch {
    return null;
  }
}

export interface ApiKeyAuthContext {
  id: string;
  organizationId: string;
  name: string;
  scopes: string[];
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserPayload;
      apiKey?: ApiKeyAuthContext;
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

export function signAuthToken(
  user: {
    id: string;
    role: UserRole;
    organizationId?: string | null;
    tokenVersion?: number;
  },
  expiresInSeconds?: number,
): string {
  const claims: JwtTokenClaims = {
    sub: user.id,
    role: user.role,
    orgId: user.organizationId ?? null,
    ver: user.tokenVersion ?? 0,
    jti: crypto.randomUUID(),
  };
  const expiresIn =
    typeof expiresInSeconds === "number" && Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
      ? Math.round(expiresInSeconds)
      : "7d";
  return jwt.sign(claims, getJwtSecret(), {
    algorithm: "HS256",
    expiresIn,
  });
}

export function verifyAuthToken(token: string): JwtTokenClaims {
  return jwt.verify(token, getJwtSecret(), {
    algorithms: ["HS256"],
  }) as JwtTokenClaims;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = extractRequestToken(req);
  if (!token) {
    res.status(401).json({ error: "Missing or invalid authorization token" });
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
        mfaEnabled: true,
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

    if (await isTokenRevokedPersistent(decoded.jti)) {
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

    if (dbUser.organizationId && !dbUser.mfaEnabled && !isMfaSafeAuthPath(req)) {
      const policy = await getOrgSecurityPolicy(dbUser.organizationId);
      if (policy.requireMfa) {
        res.status(403).json({
          error: "MFA setup is required by your organization policy.",
          code: "MFA_SETUP_REQUIRED",
        });
        return;
      }
    }

    next();
  } catch (err) {
    // A missing/weak JWT_SECRET is a server misconfiguration, not a bad token.
    // Reporting it as 401 hides the real problem from operators (#15).
    if (err instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: "Token has expired" });
      return;
    }
    if (err instanceof jwt.JsonWebTokenError || err instanceof jwt.NotBeforeError) {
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

/**
 * Authenticates a request using the `x-api-key` header (keys prefixed with `mc_live_`).
 * Looks up the SHA-256 hash in `prisma.apiKey`, verifies it is not revoked,
 * asynchronously updates `lastUsedAt`, and attaches `req.apiKey`.
 */
export async function authenticateApiKey(req: Request): Promise<boolean> {
  const rawHeader = req.headers["x-api-key"];
  const rawKey = typeof rawHeader === "string" ? rawHeader.trim() : "";
  if (!rawKey || !rawKey.startsWith("mc_live_")) {
    return false;
  }

  const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");
  const apiKey = await prisma.apiKey.findUnique({
    where: { keyHash },
    select: {
      id: true,
      organizationId: true,
      name: true,
      scopes: true,
      revokedAt: true,
    },
  });

  if (!apiKey || apiKey.revokedAt !== null) {
    return false;
  }

  void prisma.apiKey
    .update({
      where: { id: apiKey.id },
      data: { lastUsedAt: new Date() },
    })
    .catch((err) => {
      console.warn("[auth] Failed to update API key lastUsedAt:", err);
    });

  req.apiKey = {
    id: apiKey.id,
    organizationId: apiKey.organizationId,
    name: apiKey.name,
    scopes: apiKey.scopes,
  };
  return true;
}

/**
 * Opt-in middleware that accepts either a valid `x-api-key` (`mc_live_...`)
 * or standard JWT/cookie session authentication.
 */
export async function requireAuthOrApiKey(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const hasApiKeyHeader = typeof req.headers["x-api-key"] === "string" && req.headers["x-api-key"].trim().length > 0;
  if (hasApiKeyHeader) {
    try {
      const ok = await authenticateApiKey(req);
      if (!ok) {
        res.status(401).json({ error: "Invalid or revoked API key" });
        return;
      }
      next();
      return;
    } catch (err) {
      console.error("[auth] API key authentication failed:", err);
      res.status(500).json({ error: "Unable to verify API key" });
      return;
    }
  }

  await requireAuth(req, res, next);
}
