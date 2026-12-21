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
  requireAuth,
  revokeToken,
  setSessionCookie,
  signAuthToken,
  type AuthUserPayload,
} from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { getEffectiveAISettings } from "../services/aiProvider";
import { sendDirectEmail } from "../services/emailAutomation";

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

const otpRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: "Too many OTP requests. Please wait a few minutes before trying again.",
  keyGenerator: (req) => {
    const rawEmail =
      typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim() : "unknown";
    return `auth:otp:req:${getClientIp(req)}:${rawEmail || "unknown"}`;
  },
});

const otpVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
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

    // Send welcome email asynchronously without blocking registration.
    void sendDirectEmail({
      organizationId: null,
      toEmail: createdUser.email,
      subject: "Welcome to MakersCorner",
      body: `Hi ${createdUser.fullName},\n\nYour MakersCorner candidate account is ready.\n\nComplete your career record and upload your resume so hiring teams can discover your profile in Open Talent Search.\n\nBest,\nMakersCorner Team`,
      templateKey: "candidate_welcome",
    }).catch(() => undefined);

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

const otpRequestSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(254),
});

const otpVerifySchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(254),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit login code"),
});

router.post("/otp/request", otpRequestLimiter, async (req: Request, res: Response) => {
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
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return tx.loginOtp.create({
        data: {
          userId: user.id,
          codeHash,
          expiresAt,
        },
        select: { id: true },
      });
    });

    const sendResult = await sendDirectEmail({
      organizationId: null,
      toEmail: user.email,
      subject: `Your MakersCorner login code: ${code}`,
      body: `Hi ${user.fullName},\n\nUse this 6-digit code to sign in to MakersCorner:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request this, you can safely ignore this email.`,
      templateKey: "candidate_login_otp",
    });

    if (!sendResult.ok) {
      await prisma.loginOtp.update({
        where: { id: createdOtp.id },
        data: { consumedAt: new Date() },
      }).catch(() => undefined);
      console.error("[auth/otp/request] Email delivery failed for user:", user.id);
      res.status(200).json({ message: genericMessage });
      return;
    }

    res.status(200).json({ message: genericMessage });
  } catch (err) {
    console.error("[auth/otp/request] Error:", err);
    res.status(500).json({ error: "Unable to send login code right now" });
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
      const otpRecord = await tx.loginOtp.findFirst({
        where: {
          userId: user.id,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: "desc" },
      });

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
        method: "EMAIL_OTP",
        role: user.role,
        ip: clientIp,
        userAgent,
      },
    });

    setSessionCookie(res, req, token);
    res.status(200).json({ token, user: userPayload });
  } catch (err) {
    console.error("[auth/otp/verify] Error:", err);
    res.status(500).json({ error: "Unable to verify login code right now" });
  }
});

// POST /api/auth/google — verifies Google ID token when GOOGLE_CLIENT_ID is configured
router.post("/google", otpVerifyLimiter, async (req: Request, res: Response) => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    res.status(501).json({
      error: "Google OAuth is not configured on this server (set GOOGLE_CLIENT_ID in server/.env). Use Email OTP or Password login.",
    });
    return;
  }
  const idToken = typeof req.body?.idToken === "string" ? req.body.idToken.trim() : "";
  if (!idToken) {
    res.status(400).json({ error: "Google idToken is required" });
    return;
  }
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
      email?: string;
      email_verified?: string | boolean;
      name?: string;
    };
    if (info.aud !== clientId || !info.email || (info.email_verified !== true && info.email_verified !== "true")) {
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
    const token = signAuthToken({
      id: user.id,
      role: user.role,
      organizationId: user.organizationId,
      tokenVersion: user.tokenVersion,
    });
    setSessionCookie(res, req, token);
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

    await prisma.auditLog.create({
      data: {
        actorId: userId,
        action: "ACCOUNT_DELETED",
        targetType: "User",
        targetId: userId,
        metadata: { email: user.email, role: user.role },
      },
    }).catch(() => undefined);

    if (user.role === "CANDIDATE") {
      const resumeFiles = await prisma.resumeVersion.findMany({
        where: { candidate: { userId } },
        select: { fileUrl: true },
      });
      await prisma.user.delete({ where: { id: userId } });
      // Best-effort DPDP disk cleanup for uploaded resumes
      const fs = await import("fs");
      const path = await import("path");
      const uploadsDir = path.resolve(__dirname, "../../uploads");
      for (const r of resumeFiles) {
        if (r.fileUrl && r.fileUrl.startsWith("/uploads/")) {
          const filePath = path.resolve(uploadsDir, path.basename(r.fileUrl));
          if (filePath.startsWith(uploadsDir + path.sep)) {
            await fs.promises.unlink(filePath).catch(() => undefined);
          }
        }
      }
    } else {
      const existingOrg = await prisma.user.findUnique({
        where: { id: userId },
        select: { organizationId: true },
      });
      await prisma.$transaction(async (tx) => {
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
      });
    }

    clearSessionCookie(res, req);
    res.status(200).json({ ok: true, deleted: true });
  } catch (err) {
    handleRouteError(res, err, "auth/delete-me");
  }
});

// POST /api/auth/forgot-password — Send 6-digit password reset code (non-enumerating, #5)
router.post("/forgot-password", otpRequestLimiter, async (req: Request, res: Response) => {
  setNoStore(res);
  const emailParsed = z.string().trim().email("Please enter a valid email address").max(254).safeParse(req.body?.email);
  if (!emailParsed.success) {
    res.status(400).json({ error: "Please enter a valid email address" });
    return;
  }
  const email = emailParsed.data.toLowerCase();
  const genericMsg = "If an active account exists for this email, a 6-digit reset code has been sent.";
  try {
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
      await tx.loginOtp.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: new Date() } });
      return tx.loginOtp.create({ data: { userId: user.id, codeHash, expiresAt }, select: { id: true } });
    });
    const sendResult = await sendDirectEmail({
      organizationId: null,
      toEmail: user.email,
      subject: `MakersCorner password reset code: ${code}`,
      body: `Hi ${user.fullName},\n\nUse this 6-digit code to reset your MakersCorner password:\n\n${code}\n\nThis code expires in 15 minutes. If you did not request this, ignore this email.`,
      templateKey: "password_reset_otp",
    });
    if (!sendResult.ok) {
      await prisma.loginOtp.update({ where: { id: createdOtp.id }, data: { consumedAt: new Date() } }).catch(() => undefined);
      console.error("[auth/forgot-password] Email delivery failed for user:", user.id);
      res.status(200).json({ message: genericMsg });
      return;
    }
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
    const verifiedOtpId = await prisma.$transaction(async (tx) => {
      const otp = await tx.loginOtp.findFirst({
        where: { userId: user.id, consumedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
      });
      if (!otp || otp.attempts >= 5) return null;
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
        return null;
      }
      const consumed = await tx.loginOtp.updateMany({ where: { id: otp.id, consumedAt: null }, data: { consumedAt: new Date() } });
      return consumed.count === 1 ? otp.id : null;
    });
    if (!verifiedOtpId) {
      res.status(400).json({ error: "Invalid or expired reset code" });
      return;
    }
    const newHash = await bcrypt.hash(parsed.data.newPassword, 10);
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash: newHash, tokenVersion: { increment: 1 } } }),
      prisma.auditLog.create({
        data: { actorId: user.id, action: "PASSWORD_RESET", targetType: "User", targetId: user.id, metadata: { via: "EMAIL_OTP" } },
      }),
    ]);
    clearSessionCookie(res, req);
    res.status(200).json({ ok: true, message: "Password reset successfully. You can now sign in." });
  } catch (err) {
    handleRouteError(res, err, "auth/reset-password");
  }
});

export default router;
