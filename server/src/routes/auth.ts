import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import {
  clearSessionCookie,
  extractRequestToken,
  getBearerClaims,
  getJwtSecret,
  getOrgSessionTimeoutMins,
  requireAuth,
  revokeAllUserSessions,
  revokeToken,
  setSessionCookie,
  signAuthToken,
  verifyAuthToken,
  type AuthUserPayload,
} from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { getEffectiveAISettings } from "../services/aiProvider";
import { sendDirectEmail } from "../services/emailAutomation";
import { enqueueOutboxEvent } from "../lib/outboxWorker";
import { decryptSecret, encryptSecret } from "../lib/secrets";
import {
  buildOtpAuthUri,
  generateBase32Secret,
  generateRecoveryCodes,
  verifyRecoveryCode,
  verifyTotpCode,
  verifyTotpStep,
} from "../lib/totp";
import { closeUserNotificationStreams } from "./notifications";
import { attributeRegistration } from "../lib/networkPrograms";

const router = Router();

// Valid bcrypt hash used to equalize timing when the email is unknown (#1).
// Hashing is async and memoized: the old hashSync call blocked the event loop
// during module load (#14).
let dummyPasswordHashPromise: Promise<string> | null = null;
function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = bcrypt.hash("DummyTimingEqualizer!2026", 10);
  }
  return dummyPasswordHashPromise;
}

const PASSWORD_MIN_LENGTH = 8;

/** bcrypt silently truncates input after 72 BYTES, not characters (#13). */
function bcryptByteLength(pw: string): number {
  return Buffer.byteLength(pw, "utf8");
}

const passwordField = (label: string) =>
  z
    .string()
    .min(PASSWORD_MIN_LENGTH, `${label} must be at least ${PASSWORD_MIN_LENGTH} characters`)
    .refine((pw) => bcryptByteLength(pw) <= 72, {
      message: "Password is too long (max 72 bytes; non-ASCII characters count as multiple bytes)",
    })
    .refine((pw) => !COMMON_WEAK_PASSWORDS.has(pw.toLowerCase()), {
      message: "Please choose a stronger, less common password",
    });

const COMMON_WEAK_PASSWORDS = new Set([
  "123456",
  "12345678",
  "123456789",
  "password",
  "password123",
  "qwerty",
  "qwerty123",
  "abc123",
  "admin123",
  "letmein",
  "welcome",
]);

const registerRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many registration attempts. Please try again later.",
  keyGenerator: (req) => `auth:register:${getClientIp(req)}`,
});

const loginIpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  skipSuccessfulRequests: true,
  protectUnexpired: true,
  message: "Too many failed login attempts from this IP. Please try again later.",
  keyGenerator: (req) => `auth:login:ip:${getClientIp(req)}`,
});

const loginAccountLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  protectUnexpired: true,
  message: "Too many failed login attempts for this account. Please try again later.",
  // Keyed by IP + account: keying on the email alone let anyone lock a known
  // user out with ten bad attempts from anywhere (account-lockout DoS).
  keyGenerator: (req) => {
    const rawEmail =
      typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim() : "unknown";
    return `auth:login:acct:${getClientIp(req)}:${rawEmail || "unknown"}`;
  },
});

const changePasswordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  protectUnexpired: true,
  message: "Too many password attempts. Please try again later.",
  keyGenerator: (req) => `auth:password:${req.user?.id ?? getClientIp(req)}`,
});

const otpRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  protectUnexpired: true,
  message: "Too many OTP requests. Please wait a few minutes before trying again.",
  keyGenerator: (req) => {
    const rawEmail =
      typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim() : "unknown";
    return `auth:otp:req:${getClientIp(req)}:${rawEmail || "unknown"}`;
  },
});

const otpEmailCooldownLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  protectUnexpired: true,
  message: "Too many OTP requests for this email. Please wait a few minutes before trying again.",
  keyGenerator: (req) => {
    const rawEmail =
      typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim() : "unknown";
    return `auth:otp:email:${rawEmail || "unknown"}`;
  },
});

const otpVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  protectUnexpired: true,
  message: "Too many OTP verification attempts. Please request a new code.",
  keyGenerator: (req) => {
    const rawEmail =
      typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim() : "unknown";
    return `auth:otp:ver:${getClientIp(req)}:${rawEmail || "unknown"}`;
  },
});

function hashOtpCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

function setNoStore(res: Response): void {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
}

async function recordUserSession(userId: string, token: string, req: Request): Promise<void> {
  try {
    const claims = verifyAuthToken(token);
    if (!claims?.jti) return;
    const expiresAt = claims.exp
      ? new Date(claims.exp * 1000)
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const userAgent = (req.get("user-agent") ?? "").slice(0, 300);
    const ipAddress = (getClientIp(req) ?? "").slice(0, 120);
    await prisma.userSession.create({
      data: {
        userId,
        jti: claims.jti,
        userAgent,
        ipAddress,
        expiresAt,
      },
    });
  } catch (err) {
    console.warn("[auth] Failed to record user session:", err instanceof Error ? err.message : err);
  }
}

function findMatchingRecoveryCodeIndex(hashedCodes: string[], rawCode: string): number {
  let matchIndex = -1;
  for (let i = 0; i < hashedCodes.length; i += 1) {
    const storedHash = hashedCodes[i];
    if (typeof storedHash !== "string") continue;
    if (verifyRecoveryCode(rawCode, storedHash)) {
      if (matchIndex === -1) matchIndex = i;
    }
  }
  return matchIndex;
}

function writeLoginAuditAsync(params: {
  actorId: string;
  action:
    | "USER_LOGIN_SUCCEEDED"
    | "USER_LOGIN_FAILED"
    | "USER_LOGOUT"
    | "USER_PASSWORD_CHANGED"
    | "EMPLOYER_SIGNUP_PENDING_APPROVAL"
    | "MFA_ENABLED"
    | "MFA_DISABLED";
  targetId: string;
  metadata: Prisma.InputJsonValue;
}): void {
  void prisma.auditLog
    .create({
      data: {
        actorId: params.actorId,
        action: params.action,
        targetType: "User",
        targetId: params.targetId,
        metadata: params.metadata,
      },
    })
    .catch((auditErr) => {
      console.error("[auth] Audit log write failed:", auditErr);
    });
}

const registerSchema = z
  .object({
    email: z.string().trim().email("Enter a valid email address").max(254),
    password: passwordField("Password"),
    fullName: z.string().trim().min(1, "Full name is required").max(120),
    portal: z.enum(["candidate", "employer"]).default("candidate"),
    partnerCode: z.string().uuid().optional(),
    organizationName: z.string().trim().max(150).optional(),
    phone: z.string().trim().max(30).optional(),
    workStatus: z.string().trim().max(40).optional(),
    city: z.string().trim().max(80).optional(),
    headline: z.string().trim().max(160).optional(),
    noticePeriod: z.string().trim().max(40).optional(),
    skills: z.array(z.string().trim().min(1, "Skill cannot be blank").max(60)).max(30).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.portal === "employer") {
      if (!data.organizationName?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Organization name is required for employer signup" });
      }
    }
    if (data.portal === "candidate") {
      if (!data.phone?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Phone number is required for candidate signup" });
      }
      if (!data.city?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "City is required for candidate signup" });
      }
      if (!data.skills || data.skills.length === 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "At least one skill is required" });
      }
    }
  });

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(254),
  password: z
    .string()
    .min(1, "Password is required")
    .refine((v) => Buffer.byteLength(v, "utf8") <= 72, "Password cannot exceed 72 UTF-8 bytes"),
  mfaCode: z.string().trim().max(32).optional(),
  recoveryCode: z.string().trim().max(64).optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z
    .string()
    .min(1, "Current password is required")
    .refine((v) => Buffer.byteLength(v, "utf8") <= 72, "Password cannot exceed 72 UTF-8 bytes"),
  newPassword: passwordField("New password"),
});

router.post("/register", registerRateLimiter, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid registration payload",
    });
    return;
  }

  // Validate JWT secret before committing a user row (#12)
  try {
    getJwtSecret();
  } catch (err) {
    console.error("[auth/register] Configuration error:", err);
    res.status(500).json({ error: "Server authentication configuration error" });
    return;
  }

  const {
    email,
    password,
    fullName,
    portal,
    organizationName,
    phone,
    workStatus,
    city,
    headline,
    noticePeriod,
    skills,
  } = parsed.data;
  const normalizedEmail = email.toLowerCase().trim();

  try {
    if (portal === "employer") {
      // Employer self-registration creates a PENDING_APPROVAL organization and
      // a COMPANY_ADMIN, but no session: an admin must approve first (#11).
      const orgName = organizationName!.trim();
      const existingUser = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });
      if (existingUser) {
        res.status(409).json({ error: "An account with this email already exists" });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const createdUser = await prisma.$transaction(async (tx) => {
        const org = await tx.organization.create({
          data: {
            name: orgName,
            status: "PENDING_APPROVAL",
            seatsUsed: 1,
          },
          select: { id: true, name: true },
        });

        const owner = await tx.user.create({
          data: {
            email: normalizedEmail,
            passwordHash,
            fullName: fullName.trim(),
            role: "COMPANY_ADMIN",
            organizationId: org.id,
          },
          include: { organization: true },
        });
        await attributeRegistration(tx, parsed.data.partnerCode, owner, "employer");
        return owner;
      });

      writeLoginAuditAsync({
        actorId: createdUser.id,
        action: "EMPLOYER_SIGNUP_PENDING_APPROVAL",
        targetId: createdUser.id,
        metadata: {
          email: normalizedEmail,
          organizationId: createdUser.organizationId,
          ip: getClientIp(req),
        },
      });

      res.status(202).json({
        pendingApproval: true,
        message:
          "Your organization has been created and is awaiting platform approval. We will notify you once it is reviewed.",
        user: {
          id: createdUser.id,
          email: createdUser.email,
          fullName: createdUser.fullName,
          role: createdUser.role,
          organizationId: createdUser.organizationId,
          organizationName: createdUser.organization?.name ?? null,
        },
      });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const createdUser = await prisma.$transaction(async (tx) => {

      const user = await tx.user.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          fullName: fullName.trim(),
          role: "CANDIDATE",
          candidateProfile: {
            create: {
              headline: headline?.trim() || "",
              phone: phone?.trim() || "",
              workStatus: workStatus?.trim() || "",
              city: city?.trim() || "",
              noticePeriod: noticePeriod?.trim() || "",
              summary: "",
              skills: skills ?? [],
              certifications: [],
            },
          },
        },
        include: { organization: true },
      });

      await attributeRegistration(tx, parsed.data.partnerCode, user, "candidate");
      return user;
    });

    const userPayload: AuthUserPayload = {
      id: createdUser.id,
      email: createdUser.email,
      fullName: createdUser.fullName,
      role: createdUser.role,
      organizationId: createdUser.organizationId,
      organizationName: createdUser.organization?.name ?? null,
    };

    const token = signAuthToken({
      id: createdUser.id,
      role: createdUser.role,
      organizationId: createdUser.organizationId,
      tokenVersion: createdUser.tokenVersion,
    });
    setSessionCookie(res, req, token);

    // Send welcome email asynchronously without blocking registration.
    void sendDirectEmail({
      organizationId: null,
      toEmail: createdUser.email,
      subject: "Welcome to MakersCorner",
      body: `Hi ${createdUser.fullName},\n\nYour MakersCorner candidate account is ready.\n\nComplete your career record and upload your resume so hiring teams can discover your profile in Open Talent Search.\n\nBest,\nMakersCorner Team`,
      templateKey: "candidate_welcome",
    }).catch((err) => {
      console.warn("[auth/register] Failed to send welcome email:", err);
    });

    res.status(201).json({ token, user: userPayload });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    handleRouteError(res, err, "auth/register");
  }
});

router.post("/login", loginIpLimiter, loginAccountLimiter, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid login credentials",
    });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase().trim();
  const clientIp = getClientIp(req);
  const userAgent = req.get("user-agent") ?? null;

  try {
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { organization: true },
    });

    // Always run bcrypt.compare to prevent email enumeration by timing (#1)
    const dummyHash = await getDummyPasswordHash();
    const passwordMatches = await bcrypt.compare(
      parsed.data.password,
      user ? user.passwordHash : dummyHash,
    );

    if (!user || !passwordMatches) {
      if (user) {
        writeLoginAuditAsync({
          actorId: user.id,
          action: "USER_LOGIN_FAILED",
          targetId: user.id,
          metadata: {
            email: normalizedEmail,
            reason: "INVALID_PASSWORD",
            role: user.role,
            organizationId: user.organizationId,
            ip: clientIp,
            userAgent,
          },
        });
      }
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    if (!user.isActive) {
      writeLoginAuditAsync({
        actorId: user.id,
        action: "USER_LOGIN_FAILED",
        targetId: user.id,
        metadata: {
          email: normalizedEmail,
          reason: "USER_SUSPENDED",
          role: user.role,
          ip: clientIp,
          userAgent,
        },
      });
      res.status(403).json({
        error: "Your account has been suspended. Please contact an administrator.",
      });
      return;
    }

    if (user.role !== "CANDIDATE" && user.role !== "SUPER_ADMIN") {
      if (!user.organizationId || !user.organization) {
        res.status(403).json({
          error: "Your employer account is not linked to an active organization.",
        });
        return;
      }
      if (user.organization.status === "PENDING_APPROVAL") {
        writeLoginAuditAsync({
          actorId: user.id,
          action: "USER_LOGIN_FAILED",
          targetId: user.id,
          metadata: {
            email: normalizedEmail,
            reason: "ORG_PENDING_APPROVAL",
            role: user.role,
            organizationId: user.organizationId,
            ip: clientIp,
            userAgent,
          },
        });
        res.status(403).json({
          error:
            "Your employer account is pending admin approval. Our team will get back to you once approved.",
        });
        return;
      }
      if (user.organization.status === "SUSPENDED") {
        writeLoginAuditAsync({
          actorId: user.id,
          action: "USER_LOGIN_FAILED",
          targetId: user.id,
          metadata: {
            email: normalizedEmail,
            reason: "ORG_SUSPENDED",
            role: user.role,
            organizationId: user.organizationId,
            ip: clientIp,
            userAgent,
          },
        });
        res.status(403).json({
          error: "Your organization access has been suspended. Please contact support.",
        });
        return;
      }
      if (user.organization.status === "REJECTED") {
        writeLoginAuditAsync({
          actorId: user.id,
          action: "USER_LOGIN_FAILED",
          targetId: user.id,
          metadata: {
            email: normalizedEmail,
            reason: "ORG_REJECTED",
            role: user.role,
            organizationId: user.organizationId,
            ip: clientIp,
            userAgent,
          },
        });
        res.status(403).json({
          error: "Your organization registration was rejected. Please contact support.",
        });
        return;
      }
    }

    let mfaMethod: "TOTP" | "RECOVERY_CODE" | undefined;
    if (user.mfaEnabled) {
      const mfaCode = parsed.data.mfaCode?.trim();
      const recoveryCode = parsed.data.recoveryCode?.trim();
      let verified = false;

      if (mfaCode && user.mfaSecretEncrypted) {
        const secret = decryptSecret(user.mfaSecretEncrypted);
        if (secret) {
          const totpResult = verifyTotpStep(secret, mfaCode, 1, user.lastTotpStep);
          if (totpResult.valid && totpResult.step !== null) {
            const stepUpdated = await prisma.user.updateMany({
              where: {
                id: user.id,
                OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: totpResult.step } }],
              },
              data: { lastTotpStep: totpResult.step },
            });
            if (stepUpdated.count === 1) {
              verified = true;
              mfaMethod = "TOTP";
            }
          }
        }
      }

      if (!verified && recoveryCode) {
        const consumed = await prisma.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<Array<{ id: string; mfaRecoveryCodes: string[] }>>`
            SELECT id, "mfaRecoveryCodes"
            FROM "User"
            WHERE id = ${user.id}
            FOR UPDATE
          `;
          const row = rows[0];
          if (!row || !Array.isArray(row.mfaRecoveryCodes)) return false;
          const idx = findMatchingRecoveryCodeIndex(row.mfaRecoveryCodes, recoveryCode);
          if (idx === -1) return false;
          const nextCodes = [
            ...row.mfaRecoveryCodes.slice(0, idx),
            ...row.mfaRecoveryCodes.slice(idx + 1),
          ];
          await tx.user.update({
            where: { id: user.id },
            data: { mfaRecoveryCodes: nextCodes },
          });
          return true;
        });
        if (consumed) {
          verified = true;
          mfaMethod = "RECOVERY_CODE";
        }
      }

      if (!verified) {
        res.status(401).json({
          error: "MFA verification required",
          mfaRequired: true,
        });
        return;
      }
    }

    const userPayload: AuthUserPayload = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      organizationId: user.organizationId,
      organizationName: user.organization?.name ?? null,
    };

    const sessionTimeoutMins = await getOrgSessionTimeoutMins(user.organizationId);
    const expiresInSeconds = sessionTimeoutMins * 60;
    const token = signAuthToken(
      {
        id: user.id,
        role: user.role,
        organizationId: user.organizationId,
        tokenVersion: user.tokenVersion,
      },
      expiresInSeconds,
    );

    const securityPolicy =
      user.organization?.securityPolicyJson &&
      typeof user.organization.securityPolicyJson === "object" &&
      !Array.isArray(user.organization.securityPolicyJson)
        ? (user.organization.securityPolicyJson as Record<string, unknown>)
        : null;
    const mfaSetupRequired = Boolean(securityPolicy?.requireMfa) && !user.mfaEnabled;

    await recordUserSession(user.id, token, req);

    writeLoginAuditAsync({
      actorId: user.id,
      action: "USER_LOGIN_SUCCEEDED",
      targetId: user.id,
      metadata: {
        email: normalizedEmail,
        role: user.role,
        organizationId: user.organizationId,
        ...(mfaMethod ? { mfaMethod } : {}),
        ...(mfaSetupRequired ? { mfaSetupRequired: true } : {}),
        ip: clientIp,
        userAgent,
      },
    });
    setSessionCookie(res, req, token, expiresInSeconds);
    res.status(200).json({
      token,
      user: userPayload,
      ...(mfaSetupRequired ? { mfaSetupRequired: true } : {}),
    });
  } catch (err) {
    handleRouteError(res, err, "auth/login");
  }
});

const logoutSchema = z.object({
  allDevices: z.boolean().optional(),
});

router.post("/logout", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = logoutSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid logout payload" });
    return;
  }
  const current = req.user!;
  const allDevices = parsed.data.allDevices === true;
  try {
    if (allDevices) {
      await prisma.user.update({
        where: { id: current.id },
        data: { tokenVersion: { increment: 1 } },
      });
    } else {
      // Revoke only this session so other devices stay signed in.
      const claims = getBearerClaims(req);
      revokeToken(claims?.jti, claims?.exp);
    }
    writeLoginAuditAsync({
      actorId: current.id,
      action: "USER_LOGOUT",
      targetId: current.id,
      metadata: { email: current.email, ip: getClientIp(req) },
    });
    clearSessionCookie(res, req);
    closeUserNotificationStreams(current.id);
    res.status(200).json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, "auth/logout");
  }
});

router.post(
  "/change-password",
  requireAuth,
  changePasswordLimiter,
  async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid password update payload",
    });
    return;
  }

  const current = req.user!;
  try {
    const dbUser = await prisma.user.findUnique({
      where: { id: current.id },
      include: { organization: true },
    });
    if (!dbUser) {
      res.status(401).json({ error: "User account not found" });
      return;
    }

    const validCurrent = await bcrypt.compare(parsed.data.currentPassword, dbUser.passwordHash);
    if (!validCurrent) {
      res.status(401).json({ error: "Current password is incorrect" });
      return;
    }

    const nextHash = await bcrypt.hash(parsed.data.newPassword, 10);
    const updated = await prisma.user.update({
      where: { id: dbUser.id },
      data: {
        passwordHash: nextHash,
        tokenVersion: { increment: 1 },
      },
    });

    const newToken = signAuthToken({
      id: updated.id,
      role: updated.role,
      organizationId: updated.organizationId,
      tokenVersion: updated.tokenVersion,
    });

    writeLoginAuditAsync({
      actorId: updated.id,
      action: "USER_PASSWORD_CHANGED",
      targetId: updated.id,
      metadata: { email: updated.email, ip: getClientIp(req) },
    });
    setSessionCookie(res, req, newToken);
    closeUserNotificationStreams(updated.id);
    res.status(200).json({ token: newToken });
  } catch (err) {
    handleRouteError(res, err, "auth/change-password");
  }
});

router.get("/me", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  try {
    const current = req.user!;
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : undefined;
    res.status(200).json({
      token: bearerToken && !bearerToken.startsWith("demo-local-") ? bearerToken : undefined,
      user: {
        id: current.id,
        email: current.email,
        fullName: current.fullName,
        role: current.role,
        organizationId: current.organizationId ?? null,
        organizationName: current.organizationName ?? null,
      },
    });
  } catch (err) {
    // Express 4 does not catch rejected async handlers: without this the
    // request would hang instead of returning an error.
    handleRouteError(res, err, "auth/me");
  }
});

const otpRequestSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(254),
});

const otpVerifySchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(254),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit login code"),
});

router.post("/otp/request", otpRequestLimiter, otpEmailCooldownLimiter, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = otpRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Valid email is required" });
    return;
  }

  try {
    const mailCfg = await getEffectiveAISettings(null);
    const hasGlobalSmtp =
      Boolean(mailCfg.smtpHost && mailCfg.smtpUser && mailCfg.smtpPass) ||
      Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());

    if (!hasGlobalSmtp) {
      res.status(503).json({
        error: "Email delivery is not configured yet. Ask an administrator to connect Google or Outlook in Admin Settings, or sign in with your password.",
      });
      return;
    }

    const normalizedEmail = parsed.data.email.toLowerCase().trim();
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, fullName: true, role: true, isActive: true },
    });

    const genericMessage = "If a candidate account exists for this email, a 6-digit login code has been sent.";
    if (!user || user.role !== "CANDIDATE" || !user.isActive) {
      res.status(200).json({ message: genericMessage });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = hashOtpCode(`login:${code}`);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    const createdOtp = await prisma.$transaction(async (tx) => {
      await tx.loginOtp.updateMany({
        where: { userId: user.id, purpose: "LOGIN", consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return tx.loginOtp.create({
        data: {
          userId: user.id,
          purpose: "LOGIN",
          codeHash,
          expiresAt,
        },
        select: { id: true },
      });
    });

    // Send email asynchronously to avoid timing side-channel revealing account existence.
    void sendDirectEmail({
      organizationId: null,
      toEmail: user.email,
      subject: `Your MakersCorner login code: ${code}`,
      body: `Hi ${user.fullName},\n\nUse this 6-digit code to sign in to MakersCorner:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request this, you can safely ignore this email.`,
      templateKey: "candidate_login_otp",
    })
      .then(async (sendResult) => {
        if (!sendResult.ok) {
          await prisma.loginOtp.update({
            where: { id: createdOtp.id },
            data: { consumedAt: new Date() },
          }).catch((err) => {
            console.warn("[auth/otp/request] Failed to consume OTP after email failure:", err);
          });
          console.error("[auth/otp/request] Email delivery failed for user:", user.id);
        }
      })
      .catch(async (err) => {
        await prisma.loginOtp.update({
          where: { id: createdOtp.id },
          data: { consumedAt: new Date() },
        }).catch((updateErr) => {
          console.warn("[auth/otp/request] Failed to consume OTP after error:", updateErr);
        });
        console.error("[auth/otp/request] Unexpected email delivery error:", err);
      });

    res.status(200).json({ message: genericMessage });
  } catch (err) {
    handleRouteError(res, err, "auth/otp/request");
  }
});

router.post("/otp/verify", otpVerifyLimiter, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = otpVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid verification payload" });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase().trim();
  const clientIp = getClientIp(req);
  const userAgent = req.get("user-agent") ?? null;

  try {
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { organization: true },
    });

    if (!user || !user.isActive || user.role !== "CANDIDATE") {
      res.status(401).json({ error: "Invalid or expired login code" });
      return;
    }

    const otpOutcome = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; codeHash: string; attempts: number }>>`
        SELECT id, "codeHash", attempts
        FROM "LoginOtp"
        WHERE "userId" = ${user.id} AND "purpose" = 'LOGIN' AND "consumedAt" IS NULL AND "expiresAt" > NOW()
        ORDER BY "createdAt" DESC
        LIMIT 1
        FOR UPDATE
      `;
      const otpRecord = rows[0];

      if (!otpRecord || otpRecord.attempts >= 5) {
        return "invalid" as const;
      }

      const providedHash = Buffer.from(hashOtpCode(`login:${parsed.data.code}`), "hex");
      const expectedHash = Buffer.from(otpRecord.codeHash, "hex");
      const matches =
        providedHash.length === expectedHash.length &&
        crypto.timingSafeEqual(providedHash, expectedHash);

      if (!matches) {
        const incremented = await tx.loginOtp.updateMany({
          where: { id: otpRecord.id, consumedAt: null, attempts: { lt: 5 } },
          data: { attempts: { increment: 1 } },
        });
        if (incremented.count === 1) {
          await tx.loginOtp.updateMany({
            where: { id: otpRecord.id, attempts: { gte: 5 }, consumedAt: null },
            data: { consumedAt: new Date() },
          });
        }
        return "invalid" as const;
      }

      const consumed = await tx.loginOtp.updateMany({
        where: { id: otpRecord.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return consumed.count === 1 ? ("ok" as const) : ("invalid" as const);
    });

    if (otpOutcome !== "ok") {
      writeLoginAuditAsync({
        actorId: user.id,
        action: "USER_LOGIN_FAILED",
        targetId: user.id,
        metadata: {
          email: normalizedEmail,
          reason: "INVALID_OTP",
          role: user.role,
          ip: clientIp,
          userAgent,
        },
      });
      res.status(401).json({ error: "Invalid or expired login code" });
      return;
    }

    const userPayload: AuthUserPayload = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      organizationId: user.organizationId,
      organizationName: user.organization?.name ?? null,
    };

    const sessionTimeoutMins = await getOrgSessionTimeoutMins(user.organizationId);
    const expiresInSeconds = sessionTimeoutMins * 60;
    const token = signAuthToken(
      {
        id: user.id,
        role: user.role,
        organizationId: user.organizationId,
        tokenVersion: user.tokenVersion,
      },
      expiresInSeconds,
    );

    await recordUserSession(user.id, token, req);

    writeLoginAuditAsync({
      actorId: user.id,
      action: "USER_LOGIN_SUCCEEDED",
      targetId: user.id,
      metadata: {
        email: normalizedEmail,
        method: "EMAIL_OTP",
        role: user.role,
        ip: clientIp,
        userAgent,
      },
    });

    setSessionCookie(res, req, token, expiresInSeconds);
    res.status(200).json({ token, user: userPayload });
  } catch (err) {
    handleRouteError(res, err, "auth/otp/verify");
  }
});

const googleLoginSchema = z.object({
  idToken: z.string().trim().min(1, "Google idToken is required").max(4096),
});

// POST /api/auth/google — verifies Google ID token when GOOGLE_CLIENT_ID is configured
router.post("/google", registerRateLimiter, async (req: Request, res: Response) => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    res.status(501).json({
      error: "Google OAuth is not configured on this server (set GOOGLE_CLIENT_ID in server/.env). Use Email OTP or Password login.",
    });
    return;
  }
  const parsed = googleLoginSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "Google idToken is required" });
    return;
  }
  const { idToken } = parsed.data;
  try {
    const verifyRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      { signal: AbortSignal.timeout(8_000) },
    );
    if (!verifyRes.ok) {
      res.status(401).json({ error: "Invalid Google ID token" });
      return;
    }
    const info = (await verifyRes.json()) as {
      aud?: string;
      iss?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
    };
    const validIssuer = info.iss === "https://accounts.google.com" || info.iss === "accounts.google.com";
    if (!validIssuer || info.aud !== clientId || !info.email || (info.email_verified !== true && info.email_verified !== "true")) {
      res.status(401).json({ error: "Google account verification failed" });
      return;
    }
    const email = info.email.toLowerCase().trim();
    let user = await prisma.user.findUnique({
      where: { email },
      include: { organization: { select: { name: true, status: true } } },
    });
    if (!user) {
      const randomPasswordHash = await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10);
      try {
        user = await prisma.user.create({
          data: {
            email,
            passwordHash: randomPasswordHash,
            fullName: info.name?.trim() || email.split("@")[0],
            role: "CANDIDATE",
            candidateProfile: {
              create: { headline: "Open to opportunities", city: "", noticePeriod: "", skills: [] },
            },
          },
          include: { organization: { select: { name: true, status: true } } },
        });
      } catch (createErr) {
        const code = (createErr as { code?: string })?.code;
        if (code !== "P2002") throw createErr;
        user = await prisma.user.findUnique({
          where: { email },
          include: { organization: { select: { name: true, status: true } } },
        });
        if (!user) throw createErr;
      }
    }
    if (!user.isActive) {
      res.status(403).json({ error: "Account is deactivated" });
      return;
    }
    if (user.role !== "CANDIDATE" && user.role !== "SUPER_ADMIN") {
      if (!user.organizationId || !user.organization) {
        res.status(403).json({ error: "Your account is not linked to an active organization." });
        return;
      }
      if (user.organization.status !== "ACTIVE" && user.organization.status !== "TRIAL") {
        res.status(403).json({ error: "Your organization account is pending approval or suspended." });
        return;
      }
    }
    const sessionTimeoutMins = await getOrgSessionTimeoutMins(user.organizationId);
    const expiresInSeconds = sessionTimeoutMins * 60;
    const token = signAuthToken(
      {
        id: user.id,
        role: user.role,
        organizationId: user.organizationId,
        tokenVersion: user.tokenVersion,
      },
      expiresInSeconds,
    );
    await recordUserSession(user.id, token, req);
    writeLoginAuditAsync({
      actorId: user.id,
      action: "USER_LOGIN_SUCCEEDED",
      targetId: user.id,
      metadata: {
        email: user.email,
        method: "GOOGLE_OAUTH",
        role: user.role,
        organizationId: user.organizationId,
        ip: getClientIp(req),
        userAgent: req.get("user-agent") ?? null,
      },
    });
    setSessionCookie(res, req, token, expiresInSeconds);
    res.status(200).json({
      token,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        organizationId: user.organizationId,
        organizationName: user.organization?.name ?? null,
      },
    });
  } catch (err) {
    handleRouteError(res, err, "auth/google");
  }
});

// DELETE /api/auth/me — Candidate/user account & data deletion (DPDP right to erasure)
router.delete("/me", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  try {
    const userId = req.user!.id;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, email: true } });
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    if (user.role === "SUPER_ADMIN") {
      res.status(403).json({ error: "Super Admin accounts cannot be self-deleted" });
      return;
    }

    const emailHash = crypto
      .createHash("sha256")
      .update(user.email.trim().toLowerCase())
      .digest("hex")
      .slice(0, 16);

    if (user.role === "CANDIDATE") {
      const [candidateProfile, resumeFiles, documentFiles] = await Promise.all([
        prisma.candidateProfile.findUnique({
          where: { userId },
          select: { id: true },
        }),
        prisma.resumeVersion.findMany({
          where: { candidate: { userId } },
          select: { fileUrl: true },
          take: 100,
        }),
        prisma.documentRequest.findMany({
          where: { candidate: { userId }, fileUrl: { not: "" } },
          select: { fileUrl: true },
          take: 200,
        }),
      ]);
      await prisma.user.delete({ where: { id: userId } });
      if (candidateProfile?.id) {
        await enqueueOutboxEvent(prisma, "candidate.deleted", {
          candidateId: candidateProfile.id,
        }).catch((err) => {
          console.error("[auth/delete-me] Failed to enqueue candidate.deleted:", err);
        });
      }
      await prisma.auditLog.create({
        data: {
          actorId: null,
          action: "ACCOUNT_DELETED",
          targetType: "User",
          targetId: userId,
          metadata: { emailHash, role: user.role, erased: true },
        },
      }).catch((err) => {
        console.warn("[auth/delete-me] Failed to write ACCOUNT_DELETED audit log:", err);
      });
      // Best-effort DPDP disk cleanup for uploaded resumes and verification documents
      const fs = await import("fs");
      const path = await import("path");
      const uploadsDir = path.resolve(__dirname, "../../uploads");
      const allUrls = [
        ...resumeFiles.map((r) => r.fileUrl),
        ...documentFiles.map((d) => d.fileUrl),
      ];
      for (const fileUrl of allUrls) {
        if (fileUrl && fileUrl.startsWith("/uploads/")) {
          const filePath = path.resolve(uploadsDir, path.basename(fileUrl));
          if (filePath.startsWith(uploadsDir + path.sep)) {
            await fs.promises.unlink(filePath).catch((err) => {
              console.warn("[auth/delete-me] Failed to unlink file during erasure:", err);
            });
          }
        }
      }
    } else {
      const existingOrg = await prisma.user.findUnique({
        where: { id: userId },
        select: { organizationId: true },
      });
      await prisma.$transaction(async (tx) => {
        if (existingOrg?.organizationId) {
          await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${existingOrg.organizationId} FOR UPDATE`;
          if (user.role === "COMPANY_ADMIN") {
            const activeAdmins = await tx.user.count({
              where: {
                organizationId: existingOrg.organizationId,
                role: "COMPANY_ADMIN",
                isActive: true,
              },
            });
            if (activeAdmins <= 1) {
              throw Object.assign(
                new Error("Cannot deactivate your account because you are the last active Company Admin in your organization."),
                { statusCode: 400 },
              );
            }
          }
        }
        await tx.user.update({
          where: { id: userId },
          data: { isActive: false, tokenVersion: { increment: 1 } },
        });
        if (existingOrg?.organizationId) {
          const activeCount = await tx.user.count({
            where: { organizationId: existingOrg.organizationId, isActive: true },
          });
          await tx.organization.update({
            where: { id: existingOrg.organizationId },
            data: { seatsUsed: activeCount },
          });
        }
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "ACCOUNT_DELETED",
            targetType: "User",
            targetId: userId,
            metadata: { emailHash, role: user.role, erased: false },
          },
        });
      });
    }

    clearSessionCookie(res, req);
    closeUserNotificationStreams(userId);
    res.status(200).json({ ok: true, deleted: true });
  } catch (err) {
    handleRouteError(res, err, "auth/delete-me");
  }
});

// POST /api/auth/forgot-password — Send 6-digit password reset code (non-enumerating, #5)
router.post("/forgot-password", otpRequestLimiter, otpEmailCooldownLimiter, async (req: Request, res: Response) => {
  setNoStore(res);
  const emailParsed = z.string().trim().email("Please enter a valid email address").max(254).safeParse(req.body?.email);
  if (!emailParsed.success) {
    res.status(400).json({ error: "Please enter a valid email address" });
    return;
  }
  const email = emailParsed.data.toLowerCase();
  const genericMsg = "If an active account exists for this email, a 6-digit reset code has been sent.";
  try {
    const mailCfg = await getEffectiveAISettings(null);
    const hasGlobalSmtp =
      Boolean(mailCfg.smtpHost && mailCfg.smtpUser && mailCfg.smtpPass) ||
      Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
    if (!hasGlobalSmtp) {
      res.status(503).json({
        error: "Email delivery is not configured yet. Please contact an administrator.",
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, fullName: true, isActive: true },
    });
    if (!user || !user.isActive) {
      res.status(200).json({ message: genericMsg });
      return;
    }
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = hashOtpCode(`reset:${code}`);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const createdOtp = await prisma.$transaction(async (tx) => {
      await tx.loginOtp.updateMany({
        where: { userId: user.id, purpose: "PASSWORD_RESET", consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return tx.loginOtp.create({
        data: { userId: user.id, purpose: "PASSWORD_RESET", codeHash, expiresAt },
        select: { id: true },
      });
    });
    // Send email asynchronously to avoid timing side-channel revealing account existence.
    void sendDirectEmail({
      organizationId: null,
      toEmail: user.email,
      subject: `MakersCorner password reset code: ${code}`,
      body: `Hi ${user.fullName},\n\nUse this 6-digit code to reset your MakersCorner password:\n\n${code}\n\nThis code expires in 15 minutes. If you did not request this, ignore this email.`,
      templateKey: "password_reset_otp",
    })
      .then(async (sendResult) => {
        if (!sendResult.ok) {
          await prisma.loginOtp.update({ where: { id: createdOtp.id }, data: { consumedAt: new Date() } }).catch((err) => {
            console.warn("[auth/forgot-password] Failed to consume OTP after email failure:", err);
          });
          console.error("[auth/forgot-password] Email delivery failed for user:", user.id);
        }
      })
      .catch(async (err) => {
        await prisma.loginOtp.update({ where: { id: createdOtp.id }, data: { consumedAt: new Date() } }).catch((updateErr) => {
          console.warn("[auth/forgot-password] Failed to consume OTP after error:", updateErr);
        });
        console.error("[auth/forgot-password] Unexpected email delivery error:", err);
      });
    res.status(200).json({ message: genericMsg });
  } catch (err) {
    handleRouteError(res, err, "auth/forgot-password");
  }
});

// POST /api/auth/reset-password — Verify reset code & set new password atomically (#5)
router.post("/reset-password", otpVerifyLimiter, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = z.object({
    email: z.string().trim().email().max(254),
    code: z.string().trim().regex(/^\d{6}$/, "Reset code must be 6 digits"),
    newPassword: passwordField("New password"),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid reset payload" });
    return;
  }
  try {
    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email.toLowerCase() },
      select: { id: true, isActive: true },
    });
    if (!user || !user.isActive) {
      res.status(400).json({ error: "Invalid or expired reset code" });
      return;
    }
    // Compute bcrypt hash before the transaction so OTP consume, password update,
    // and audit logging execute atomically inside one transaction (#8).
    const newHash = await bcrypt.hash(parsed.data.newPassword, 10);
    const resetOk = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; codeHash: string; attempts: number }>>`
        SELECT id, "codeHash", attempts
        FROM "LoginOtp"
        WHERE "userId" = ${user.id} AND "purpose" = 'PASSWORD_RESET' AND "consumedAt" IS NULL AND "expiresAt" > NOW()
        ORDER BY "createdAt" DESC
        LIMIT 1
        FOR UPDATE
      `;
      const otp = rows[0];
      if (!otp || otp.attempts >= 5) return false;
      const provided = Buffer.from(hashOtpCode(`reset:${parsed.data.code}`), "hex");
      const expected = Buffer.from(otp.codeHash, "hex");
      if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
        const incremented = await tx.loginOtp.updateMany({
          where: { id: otp.id, consumedAt: null, attempts: { lt: 5 } },
          data: { attempts: { increment: 1 } },
        });
        if (incremented.count === 1) {
          await tx.loginOtp.updateMany({
            where: { id: otp.id, attempts: { gte: 5 }, consumedAt: null },
            data: { consumedAt: new Date() },
          });
        }
        return false;
      }
      const consumed = await tx.loginOtp.updateMany({
        where: { id: otp.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (consumed.count !== 1) return false;
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash, tokenVersion: { increment: 1 } },
      });
      await tx.auditLog.create({
        data: { actorId: user.id, action: "PASSWORD_RESET", targetType: "User", targetId: user.id, metadata: { via: "EMAIL_OTP" } },
      });
      return true;
    });
    if (!resetOk) {
      res.status(400).json({ error: "Invalid or expired reset code" });
      return;
    }
    clearSessionCookie(res, req);
    closeUserNotificationStreams(user.id);
    res.status(200).json({ ok: true, message: "Password reset successfully. You can now sign in." });
  } catch (err) {
    handleRouteError(res, err, "auth/reset-password");
  }
});

const mfaSetupSchema = z.object({
  currentPassword: z
    .string()
    .min(1, "Current password is required")
    .refine((v) => Buffer.byteLength(v, "utf8") <= 72, "Password cannot exceed 72 UTF-8 bytes"),
  currentMfaCode: z.string().trim().max(64).optional(),
});

const mfaEnableSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit authenticator code"),
  currentPassword: z
    .string()
    .min(1, "Current password is required")
    .refine((v) => Buffer.byteLength(v, "utf8") <= 72, "Password cannot exceed 72 UTF-8 bytes"),
  currentMfaCode: z.string().trim().max(64).optional(),
});

const mfaDisableSchema = z.object({
  password: z
    .string()
    .min(1, "Password is required")
    .refine((v) => Buffer.byteLength(v, "utf8") <= 72, "Password cannot exceed 72 UTF-8 bytes"),
  code: z.string().trim().min(1, "Authenticator or recovery code is required").max(64),
});

router.get("/mfa/status", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { mfaEnabled: true, mfaRecoveryCodes: true },
    });
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    res.status(200).json({
      mfaEnabled: user.mfaEnabled,
      recoveryCodesRemaining: user.mfaRecoveryCodes.length,
    });
  } catch (err) {
    handleRouteError(res, err, "auth/mfa/status");
  }
});

router.post("/mfa/setup", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = mfaSetupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Current password is required",
    });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        mfaEnabled: true,
        mfaSecretEncrypted: true,
        mfaRecoveryCodes: true,
        lastTotpStep: true,
      },
    });
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const passwordValid = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!passwordValid) {
      res.status(401).json({ error: "Current password is incorrect" });
      return;
    }

    if (user.mfaEnabled) {
      const currentMfaCode = parsed.data.currentMfaCode?.trim() ?? "";
      let currentMfaValid = false;
      if (currentMfaCode && user.mfaSecretEncrypted && /^\d{6}$/.test(currentMfaCode)) {
        const existingSecret = decryptSecret(user.mfaSecretEncrypted);
        if (existingSecret) {
          const check = verifyTotpStep(existingSecret, currentMfaCode, 1, user.lastTotpStep);
          if (check.valid) currentMfaValid = true;
        }
      }
      if (!currentMfaValid && currentMfaCode) {
        if (findMatchingRecoveryCodeIndex(user.mfaRecoveryCodes, currentMfaCode) !== -1) {
          currentMfaValid = true;
        }
      }
      if (!currentMfaValid) {
        res.status(401).json({ error: "Valid current MFA code is required to reconfigure MFA" });
        return;
      }
    }

    const secret = generateBase32Secret(20);
    const mfaSecretEncrypted = encryptSecret(secret);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        mfaSecretEncrypted,
        mfaEnabled: false,
      },
    });

    const otpauthUri = buildOtpAuthUri({
      issuer: "MakersCorner",
      accountName: user.email,
      secretBase32: secret,
    });

    res.status(200).json({ secret, otpauthUri });
  } catch (err) {
    handleRouteError(res, err, "auth/mfa/setup");
  }
});

router.post("/mfa/enable", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = mfaEnableSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid authenticator code",
    });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        role: true,
        organizationId: true,
        passwordHash: true,
        mfaEnabled: true,
        mfaSecretEncrypted: true,
        mfaRecoveryCodes: true,
        lastTotpStep: true,
      },
    });
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const passwordValid = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!passwordValid) {
      res.status(401).json({ error: "Current password is incorrect" });
      return;
    }

    if (user.mfaEnabled) {
      const currentMfaCode = parsed.data.currentMfaCode?.trim() ?? "";
      let currentMfaValid = false;
      if (currentMfaCode && user.mfaSecretEncrypted && /^\d{6}$/.test(currentMfaCode)) {
        const existingSecret = decryptSecret(user.mfaSecretEncrypted);
        if (existingSecret) {
          const check = verifyTotpStep(existingSecret, currentMfaCode, 1, user.lastTotpStep);
          if (check.valid) currentMfaValid = true;
        }
      }
      if (!currentMfaValid && currentMfaCode) {
        if (findMatchingRecoveryCodeIndex(user.mfaRecoveryCodes, currentMfaCode) !== -1) {
          currentMfaValid = true;
        }
      }
      if (!currentMfaValid) {
        res.status(401).json({ error: "Valid current MFA code is required to replace enabled MFA" });
        return;
      }
    }

    if (!user.mfaSecretEncrypted) {
      res.status(400).json({ error: "MFA setup has not been started" });
      return;
    }

    const secret = decryptSecret(user.mfaSecretEncrypted);
    if (!secret) {
      res.status(500).json({ error: "Stored MFA secret could not be decrypted" });
      return;
    }
    const totpResult = verifyTotpStep(secret, parsed.data.code, 1, user.lastTotpStep);
    if (!totpResult.valid || totpResult.step === null) {
      res.status(401).json({ error: "Invalid authenticator code" });
      return;
    }

    const { plain, hashed } = generateRecoveryCodes(8);
    const updatedUser = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: user.id },
        data: {
          mfaEnabled: true,
          mfaRecoveryCodes: hashed,
          lastTotpStep: totpResult.step,
          tokenVersion: { increment: 1 },
        },
        select: { tokenVersion: true },
      });
      await tx.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return updated;
    });

    revokeAllUserSessions(user.id);

    const sessionTimeoutMins = await getOrgSessionTimeoutMins(user.organizationId);
    const expiresInSeconds = sessionTimeoutMins * 60;
    const freshToken = signAuthToken(
      {
        id: user.id,
        role: user.role,
        organizationId: user.organizationId,
        tokenVersion: updatedUser.tokenVersion,
      },
      expiresInSeconds,
    );
    await recordUserSession(user.id, freshToken, req);
    setSessionCookie(res, req, freshToken, expiresInSeconds);
    closeUserNotificationStreams(user.id);

    writeLoginAuditAsync({
      actorId: user.id,
      action: "MFA_ENABLED",
      targetId: user.id,
      metadata: {
        email: user.email,
        ip: getClientIp(req),
        userAgent: req.get("user-agent") ?? null,
      },
    });

    res.status(200).json({ enabled: true, recoveryCodes: plain, token: freshToken });
  } catch (err) {
    handleRouteError(res, err, "auth/mfa/enable");
  }
});

router.post("/mfa/disable", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = mfaDisableSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid MFA disable request",
    });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        mfaEnabled: true,
        mfaSecretEncrypted: true,
        mfaRecoveryCodes: true,
      },
    });
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const passwordValid = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!passwordValid) {
      res.status(401).json({ error: "Current password is incorrect" });
      return;
    }
    if (!user.mfaEnabled) {
      res.status(400).json({ error: "MFA is not enabled on this account" });
      return;
    }

    let codeValid = false;
    let method: "TOTP" | "RECOVERY_CODE" = "TOTP";
    if (user.mfaSecretEncrypted && /^\d{6}$/.test(parsed.data.code)) {
      const secret = decryptSecret(user.mfaSecretEncrypted);
      if (secret && verifyTotpCode(secret, parsed.data.code)) {
        codeValid = true;
      }
    }
    if (!codeValid && findMatchingRecoveryCodeIndex(user.mfaRecoveryCodes, parsed.data.code) !== -1) {
      codeValid = true;
      method = "RECOVERY_CODE";
    }
    if (!codeValid) {
      res.status(401).json({ error: "Invalid authenticator or recovery code" });
      return;
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaRecoveryCodes: [],
        tokenVersion: { increment: 1 },
      },
    });

    writeLoginAuditAsync({
      actorId: user.id,
      action: "MFA_DISABLED",
      targetId: user.id,
      metadata: {
        email: user.email,
        method,
        ip: getClientIp(req),
        userAgent: req.get("user-agent") ?? null,
      },
    });

    closeUserNotificationStreams(user.id);
    res.status(200).json({ disabled: true, mfaEnabled: false });
  } catch (err) {
    handleRouteError(res, err, "auth/mfa/disable");
  }
});

// GET /api/auth/sessions — List caller's active/recent non-expired sessions
router.get("/sessions", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  try {
    const currentJti = getBearerClaims(req)?.jti ?? null;
    const rows = await prisma.userSession.findMany({
      where: {
        userId: req.user!.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastSeenAt: "desc" },
      take: 50,
      select: {
        id: true,
        jti: true,
        userAgent: true,
        ipAddress: true,
        lastSeenAt: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    const sessions = rows.map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      ipAddress: s.ipAddress,
      lastSeenAt: s.lastSeenAt,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      isCurrent: Boolean(currentJti && s.jti === currentJti),
    }));

    res.status(200).json({ sessions });
  } catch (err) {
    handleRouteError(res, err, "auth/sessions:get");
  }
});

// POST /api/auth/sessions/revoke-all — Revoke all sessions across all devices
router.post("/sessions/revoke-all", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const userId = req.user!.id;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
      });
      await tx.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    clearSessionCookie(res, req);
    closeUserNotificationStreams(userId);
    res.status(200).json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, "auth/sessions/revoke-all");
  }
});

// DELETE /api/auth/sessions/:id — Revoke a specific session
router.delete("/sessions/:id", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const sessionId = String(req.params.id ?? "").trim();
  if (!sessionId) {
    res.status(400).json({ error: "Session ID is required" });
    return;
  }
  try {
    const session = await prisma.userSession.findFirst({
      where: { id: sessionId, userId: req.user!.id },
      select: { id: true, jti: true, expiresAt: true, revokedAt: true },
    });
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }

    if (!session.revokedAt) {
      await prisma.userSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      revokeToken(session.jti, Math.floor(session.expiresAt.getTime() / 1000));
    }

    res.status(200).json({ ok: true, revokedId: session.id });
  } catch (err) {
    handleRouteError(res, err, "auth/sessions:delete");
  }
});

// GET /api/auth/me/export — Self-serve JSON export of caller's personal data
router.get("/me/export", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const userId = req.user!.id;
  try {
    const [user, candidateProfile, consentEvents, notifications] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          isActive: true,
          mfaEnabled: true,
          organizationId: true,
          createdAt: true,
          updatedAt: true,
          organization: { select: { id: true, name: true, industry: true } },
        },
      }),
      prisma.candidateProfile.findUnique({
        where: { userId },
        select: {
          id: true,
          headline: true,
          phone: true,
          workStatus: true,
          city: true,
          noticePeriod: true,
          currentCtc: true,
          expectedCtc: true,
          summary: true,
          skills: true,
          experienceJson: true,
          certifications: true,
          savedJobIds: true,
          todosJson: true,
          followedCompanies: true,
          privacyJson: true,
          createdAt: true,
          updatedAt: true,
          resumes: {
            select: {
              id: true,
              title: true,
              fileName: true,
              fileSize: true,
              targetRole: true,
              atsScore: true,
              isDefault: true,
              primarySkills: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          applications: {
            select: {
              id: true,
              stage: true,
              matchScore: true,
              coverNote: true,
              createdAt: true,
              updatedAt: true,
              job: { select: { id: true, title: true, location: true, department: true } },
            },
          },
        },
      }),
      prisma.consentEvent.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          id: true,
          channel: true,
          granted: true,
          policyVersion: true,
          source: true,
          createdAt: true,
        },
      }),
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          id: true,
          category: true,
          title: true,
          detail: true,
          isRead: true,
          createdAt: true,
        },
      }),
    ]);

    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    res.setHeader("Content-Disposition", `attachment; filename="makerscorner_career_data.json"`);
    res.status(200).json({
      exportedAt: new Date().toISOString(),
      user,
      candidateProfile,
      consentEvents,
      notifications,
    });
  } catch (err) {
    handleRouteError(res, err, "auth/me/export");
  }
});

const deletionRequestSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

// GET /api/auth/me/deletion-request — Check caller's scheduled deletion request
router.get("/me/deletion-request", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  try {
    const deletionRequest = await prisma.deletionRequest.findUnique({
      where: { userId: req.user!.id },
      select: {
        id: true,
        status: true,
        reason: true,
        scheduledFor: true,
        cancelledAt: true,
        completedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    res.status(200).json({ deletionRequest: deletionRequest ?? null });
  } catch (err) {
    handleRouteError(res, err, "auth/me/deletion-request:get");
  }
});

// POST /api/auth/me/deletion-request — Schedule account deletion with 30-day grace period
router.post("/me/deletion-request", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const parsed = deletionRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid deletion request" });
    return;
  }

  try {
    const current = req.user!;
    if (current.role === "SUPER_ADMIN") {
      res.status(403).json({ error: "Super Admin accounts cannot schedule self-deletion" });
      return;
    }

    const emailHash = crypto
      .createHash("sha256")
      .update(current.email.trim().toLowerCase())
      .digest("hex");
    const scheduledFor = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const reason = parsed.data.reason ?? "";

    const deletionRequest = await prisma.deletionRequest.upsert({
      where: { userId: current.id },
      create: {
        userId: current.id,
        emailHash,
        reason,
        status: "SCHEDULED",
        scheduledFor,
      },
      update: {
        emailHash,
        reason,
        status: "SCHEDULED",
        scheduledFor,
        cancelledAt: null,
        completedAt: null,
      },
      select: {
        id: true,
        status: true,
        reason: true,
        scheduledFor: true,
        cancelledAt: true,
        completedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    await prisma.auditLog
      .create({
        data: {
          actorId: current.id,
          action: "ACCOUNT_DELETION_SCHEDULED",
          targetType: "User",
          targetId: current.id,
          metadata: {
            emailHash,
            scheduledFor: scheduledFor.toISOString(),
            ip: getClientIp(req),
          },
        },
      })
      .catch((auditErr) => {
        console.warn("[auth/me/deletion-request] Failed to write audit log:", auditErr);
      });

    res.status(200).json({ deletionRequest });
  } catch (err) {
    handleRouteError(res, err, "auth/me/deletion-request:post");
  }
});

// DELETE /api/auth/me/deletion-request — Cancel a scheduled account deletion
router.delete("/me/deletion-request", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  try {
    const existing = await prisma.deletionRequest.findUnique({
      where: { userId: req.user!.id },
      select: { id: true, status: true },
    });
    if (!existing) {
      res.status(404).json({ error: "No deletion request found" });
      return;
    }

    const deletionRequest = await prisma.deletionRequest.update({
      where: { userId: req.user!.id },
      data: { status: "CANCELLED", cancelledAt: new Date() },
      select: {
        id: true,
        status: true,
        reason: true,
        scheduledFor: true,
        cancelledAt: true,
        completedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    await prisma.auditLog
      .create({
        data: {
          actorId: req.user!.id,
          action: "ACCOUNT_DELETION_CANCELLED",
          targetType: "User",
          targetId: req.user!.id,
          metadata: { ip: getClientIp(req) },
        },
      })
      .catch((auditErr) => {
        console.warn("[auth/me/deletion-request:delete] Failed to write audit log:", auditErr);
      });

    res.status(200).json({ deletionRequest });
  } catch (err) {
    handleRouteError(res, err, "auth/me/deletion-request:delete");
  }
});

export default router;
