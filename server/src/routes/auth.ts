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
  requireAuth,
  revokeToken,
  setSessionCookie,
  signAuthToken,
  type AuthUserPayload,
} from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";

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
  message: "Too many failed login attempts from this IP. Please try again later.",
  keyGenerator: (req) => `auth:login:ip:${getClientIp(req)}`,
});

const loginAccountLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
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
  message: "Too many password attempts. Please try again later.",
  keyGenerator: (req) => `auth:password:${req.user?.id ?? getClientIp(req)}`,
});

function setNoStore(res: Response): void {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
}

function writeLoginAuditAsync(params: {
  actorId: string;
  action:
    | "USER_LOGIN_SUCCEEDED"
    | "USER_LOGIN_FAILED"
    | "USER_LOGOUT"
    | "USER_PASSWORD_CHANGED"
    | "EMPLOYER_SIGNUP_PENDING_APPROVAL";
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
    organizationName: z.string().trim().max(150).optional(),
    phone: z.string().trim().max(30).optional(),
    workStatus: z.string().trim().max(40).optional(),
    city: z.string().trim().max(80).optional(),
    headline: z.string().trim().max(160).optional(),
    noticePeriod: z.string().trim().max(40).optional(),
    skills: z.array(z.string().trim().max(60)).max(30).optional(),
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
  password: z.string().min(1, "Password is required").max(72, "Password cannot exceed 72 characters"),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required").max(72),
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

        return tx.user.create({
          data: {
            email: normalizedEmail,
            passwordHash,
            fullName: fullName.trim(),
            role: "COMPANY_ADMIN",
            organizationId: org.id,
          },
          include: { organization: true },
        });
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
    res.status(201).json({ token, user: userPayload });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    console.error("[auth/register] Error:", err);
    res.status(500).json({ error: "Unable to complete registration" });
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
    }

    const userPayload: AuthUserPayload = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      organizationId: user.organizationId,
      organizationName: user.organization?.name ?? null,
    };

    const token = signAuthToken({
      id: user.id,
      role: user.role,
      organizationId: user.organizationId,
      tokenVersion: user.tokenVersion,
    });

    writeLoginAuditAsync({
      actorId: user.id,
      action: "USER_LOGIN_SUCCEEDED",
      targetId: user.id,
      metadata: {
        email: normalizedEmail,
        role: user.role,
        organizationId: user.organizationId,
        ip: clientIp,
        userAgent,
      },
    });
    setSessionCookie(res, req, token);
    res.status(200).json({ token, user: userPayload });
  } catch (err) {
    console.error("[auth/login] Error:", err);
    res.status(500).json({ error: "Unable to sign in right now" });
  }
});

router.post("/logout", requireAuth, async (req: Request, res: Response) => {
  setNoStore(res);
  const current = req.user!;
  const allDevices = req.body?.allDevices === true;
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
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[auth/logout] Error:", err);
    res.status(500).json({ error: "Unable to revoke session" });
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
    res.status(200).json({ token: newToken });
  } catch (err) {
    console.error("[auth/change-password] Error:", err);
    res.status(500).json({ error: "Unable to update password" });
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

export default router;
