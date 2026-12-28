import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { UserRole } from "@prisma/client";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { handleRouteError } from "../lib/routeHelpers";
import { decryptSecret, encryptSecret } from "../lib/secrets";
import {
  assertSafeHostnameResolved,
  assertSafeServiceUrlResolved,
  pinnedRequest,
  UnsafeUrlError,
} from "../lib/urlSafety";
import { requireAuth, requireRole } from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import {
  callAIProvider,
  getEffectiveAISettings,
  invalidateAISettingsCache,
} from "../services/aiProvider";
import { syncImapInbox } from "../services/emailSourcing";
import { sendDirectEmail, testSmtpConnection } from "../services/emailAutomation";
import { runAutomationRulesForEvent } from "../services/automationRunner";

const router = Router();

const updateSettingsSchema = z.object({
  activeProvider: z.enum(["ollama", "gemini", "openai", "claude"]).optional(),
  ollamaUrl: z.string().max(300).optional(),
  organizationId: z.string().max(100).optional(),
  ollamaModel: z.string().max(120).optional(),
  ollamaEmbeddingModel: z.string().max(120).optional(),
  geminiApiKey: z.string().max(300).optional(),
  openaiApiKey: z.string().max(300).optional(),
  claudeApiKey: z.string().max(300).optional(),
  imapHost: z.string().max(200).optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  imapUser: z.string().max(200).optional(),
  imapPass: z.string().max(300).optional(),
  smtpHost: z.string().max(200).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  smtpUser: z.string().max(200).optional(),
  smtpPass: z.string().max(300).optional(),
  smtpFrom: z.string().max(200).optional(),
  // Explicit revocation: an empty secret field now means "leave unchanged", so
  // clearing a credential has to be an intentional, named action.
  clearSecrets: z
    .array(z.enum(["geminiApiKey", "openaiApiKey", "claudeApiKey", "imapPass", "smtpPass"]))
    .max(5)
    .optional(),
});

function resolveSettingsOrgId(
  user: { role: string; organizationId?: string | null },
  requestedOrgId?: string,
): string | null {
  // Only a platform admin may read/write the global (unscoped) defaults.
  if (user.role === "SUPER_ADMIN") return requestedOrgId ?? null;
  return user.organizationId ?? null;
}

router.get(
  "/ai",
  requireAuth,
  // IMAP/API-key settings are admin-only; recruiters and hiring managers used
  // to receive mailbox credentials from this endpoint (#6).
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const orgId = resolveSettingsOrgId(
        req.user!,
        typeof req.query.organizationId === "string" ? req.query.organizationId : undefined,
      );
      if (req.user!.role !== "SUPER_ADMIN" && !orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const effective = await getEffectiveAISettings(orgId);
      res.status(200).json({
        settings: {
          activeProvider: effective.activeProvider,
          ollamaUrl: effective.ollamaUrl,
          ollamaModel: effective.ollamaModel,
          ollamaEmbeddingModel: effective.ollamaEmbeddingModel,
          hasGeminiKey: Boolean(effective.geminiApiKey),
          hasOpenaiKey: Boolean(effective.openaiApiKey),
          hasClaudeKey: Boolean(effective.claudeApiKey),
          imapHost: effective.imapHost,
          imapPort: effective.imapPort,
          imapUser: effective.imapUser,
          hasImapPass: Boolean(effective.imapPass),
          smtpHost: effective.smtpHost,
          smtpPort: effective.smtpPort,
          smtpSecure: effective.smtpSecure,
          smtpUser: effective.smtpUser,
          smtpFrom: effective.smtpFrom,
          hasSmtpPass: Boolean(effective.smtpPass),
          smtpConnected: Boolean(effective.smtpHost && effective.smtpUser && effective.smtpPass),
        },
      });
    } catch (err) {
      handleRouteError(res, err, "settings/get-ai");
    }
  },
);

router.put(
  "/ai",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = updateSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid settings payload" });
      return;
    }

    const data = parsed.data;
    const orgId = resolveSettingsOrgId(req.user!, data.organizationId);
    if (req.user!.role !== "SUPER_ADMIN" && !orgId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    try {
      // Reject SSRF targets before they are ever persisted or fetched (#3).
      let normalizedOllamaUrl: string | undefined;
      if (data.ollamaUrl !== undefined) {
        const safe = await assertSafeServiceUrlResolved(data.ollamaUrl, {
          label: "Ollama URL",
          allowLoopbackInDev: true,
        });
        normalizedOllamaUrl = safe.url;
      }

      // Never dial an unvalidated host: these values are used by server-side
      // IMAP/SMTP clients, so they are a blind SSRF primitive.
      const normalizedImapHost =
        data.imapHost !== undefined && data.imapHost.trim()
          ? await assertSafeHostnameResolved(data.imapHost, "IMAP host")
          : data.imapHost?.trim();
      const normalizedSmtpHost =
        data.smtpHost !== undefined && data.smtpHost.trim()
          ? await assertSafeHostnameResolved(data.smtpHost, "SMTP host")
          : data.smtpHost?.trim();

      // A partially-filled form must not erase stored credentials: only
      // non-empty values are written, and removal is opt-in via clearSecrets.
      type SecretKey =
        | "geminiApiKey"
        | "openaiApiKey"
        | "claudeApiKey"
        | "imapPass"
        | "smtpPass";
      const cleared = new Set<SecretKey>(data.clearSecrets ?? []);
      const secretValue = (key: SecretKey): string | undefined => {
        if (cleared.has(key)) return encryptSecret("");
        const raw = data[key];
        if (typeof raw !== "string") return undefined;
        const trimmed = raw.trim();
        if (!trimmed) return undefined;
        // Prevent cross-tenant / cross-field ciphertext replay.
        if (trimmed.startsWith("enc:v1:")) {
          throw Object.assign(new Error("Invalid secret value"), { statusCode: 400 });
        }
        return encryptSecret(trimmed);
      };

      const secretPayload: Record<string, string> = {};
      for (const key of [
        "geminiApiKey",
        "openaiApiKey",
        "claudeApiKey",
        "imapPass",
        "smtpPass",
      ] as const) {
        const encrypted = secretValue(key);
        if (encrypted !== undefined) secretPayload[key] = encrypted;
      }

      const payload = {
        ...(data.activeProvider ? { activeProvider: data.activeProvider } : {}),
        ...(normalizedOllamaUrl !== undefined ? { ollamaUrl: normalizedOllamaUrl } : {}),
        ...(data.ollamaModel !== undefined ? { ollamaModel: data.ollamaModel.trim() } : {}),
        ...(data.ollamaEmbeddingModel !== undefined
          ? { ollamaEmbeddingModel: data.ollamaEmbeddingModel.trim() }
          : {}),
        ...secretPayload,
        ...(normalizedImapHost !== undefined ? { imapHost: normalizedImapHost } : {}),
        ...(data.imapPort !== undefined ? { imapPort: data.imapPort } : {}),
        ...(data.imapUser !== undefined ? { imapUser: data.imapUser.trim() } : {}),
        ...(normalizedSmtpHost !== undefined ? { smtpHost: normalizedSmtpHost } : {}),
        ...(data.smtpPort !== undefined ? { smtpPort: data.smtpPort } : {}),
        ...(data.smtpSecure !== undefined ? { smtpSecure: data.smtpSecure } : {}),
        ...(data.smtpUser !== undefined ? { smtpUser: data.smtpUser.trim() } : {}),
        ...(data.smtpFrom !== undefined
          ? { smtpFrom: data.smtpFrom.replace(/[\r\n]/g, "").trim() }
          : {}),
      };

      if (orgId) {
        await prisma.aISettings.upsert({
          where: { organizationId: orgId },
          update: payload,
          create: { organizationId: orgId, ...payload },
        });
      } else {
        // organizationId is unique but nullable, so Postgres permits several
        // global rows without a partial unique index. Serialize via advisory lock (#17).
        await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(739182041)`;
          const existing = await tx.aISettings.findFirst({
            where: { organizationId: null },
            orderBy: { createdAt: "asc" },
          });
          if (existing) {
            await tx.aISettings.update({ where: { id: existing.id }, data: payload });
          } else {
            await tx.aISettings.create({ data: { organizationId: null, ...payload } });
          }
        });
      }

      await prisma.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "AI_SETTINGS_UPDATED",
          targetType: "AISettings",
          targetId: orgId ?? "global",
          metadata: {
            organizationId: orgId,
            activeProvider: data.activeProvider ?? null,
            updatedSecrets: Object.keys(secretPayload),
            clearedSecrets: data.clearSecrets ?? [],
            updatedImap: normalizedImapHost !== undefined || data.imapUser !== undefined || data.imapPort !== undefined,
            updatedSmtp: normalizedSmtpHost !== undefined || data.smtpUser !== undefined || data.smtpPort !== undefined,
          },
        },
      }).catch((err) => {
        console.error("[settings/audit] Failed to record AI_SETTINGS_UPDATED:", err);
      });

      invalidateAISettingsCache(orgId);
      const effective = await getEffectiveAISettings(orgId);
      res.status(200).json({
        ok: true,
        settings: {
          activeProvider: effective.activeProvider,
          ollamaUrl: effective.ollamaUrl,
          ollamaModel: effective.ollamaModel,
          ollamaEmbeddingModel: effective.ollamaEmbeddingModel,
          hasGeminiKey: Boolean(effective.geminiApiKey),
          hasOpenaiKey: Boolean(effective.openaiApiKey),
          hasClaudeKey: Boolean(effective.claudeApiKey),
          imapHost: effective.imapHost,
          imapPort: effective.imapPort,
          imapUser: effective.imapUser,
          hasImapPass: Boolean(effective.imapPass),
          smtpHost: effective.smtpHost,
          smtpPort: effective.smtpPort,
          smtpSecure: effective.smtpSecure,
          smtpUser: effective.smtpUser,
          smtpFrom: effective.smtpFrom,
          hasSmtpPass: Boolean(effective.smtpPass),
          smtpConnected: Boolean(effective.smtpHost && effective.smtpUser && effective.smtpPass),
        },
      });
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        res.status(400).json({ error: err.message });
        return;
      }
      handleRouteError(res, err, "settings/update-ai");
    }
  },
);

const testOllamaSchema = z.object({
  ollamaUrl: z.string().max(300).optional(),
});

router.post(
  "/test-ollama",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = testOllamaSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || "Invalid Ollama test payload" });
      return;
    }
    const body = parsed.data;
    const orgId = resolveSettingsOrgId(req.user!);
    try {
      const effective = await getEffectiveAISettings(orgId);
      const rawUrl = (body.ollamaUrl ?? effective.ollamaUrl ?? "").trim();
      if (!rawUrl) {
        res.status(400).json({ ok: false, error: "Ollama URL is required" });
        return;
      }
      const safe = await assertSafeServiceUrlResolved(rawUrl, {
        label: "Ollama URL",
        env: "OLLAMA_ALLOW_PRIVATE",
        allowLoopbackInDev: true,
      });
      const response = await pinnedRequest(
        { ...safe, url: `${safe.url}/api/tags` },
        { method: "GET", timeoutMs: 10_000 },
      );
      if (response.status >= 300 && response.status < 400) {
        res.status(400).json({ ok: false, error: "Ollama URL must not redirect" });
        return;
      }
      const rawContentType = response.headers["content-type"];
      const contentType = Array.isArray(rawContentType)
        ? rawContentType.join(", ")
        : rawContentType || "";
      if (!response.ok) {
        res.status(502).json({
          ok: false,
          error: `Ollama returned HTTP ${response.status}`,
        });
        return;
      }
      if (!contentType.includes("application/json")) {
        res.status(400).json({
          ok: false,
          error: `Expected JSON from Ollama /api/tags, got "${contentType}"`,
        });
        return;
      }
      const data = await response.json<{ models?: Array<{ name?: string }> }>();
      const models = Array.isArray(data.models)
        ? data.models.map((m) => String(m?.name || "")).filter(Boolean)
        : [];
      res.status(200).json({ ok: true, url: safe.url, models });
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        res.status(400).json({ ok: false, error: err.message });
        return;
      }
      console.error("[settings/test-ollama] Error:", err);
      res.status(503).json({
        ok: false,
        error: "Could not reach Ollama at the configured URL.",
      });
    }
  },
);

router.post(
  "/ai/test",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const orgId = resolveSettingsOrgId(req.user!);
      if (req.user!.role !== "SUPER_ADMIN" && !orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const settings = await getEffectiveAISettings(orgId);
      const result = await callAIProvider(
        "Reply with exactly: OK",
        "Connectivity test.",
        settings,
      );
      if (!result.text) {
        // Provider error bodies can contain upstream account details, so they
        // are logged server-side instead of echoed to the client (#54).
        console.error("[settings/test-ai] Provider failure:", result.error);
        res.status(503).json({
          ok: false,
          error: "Could not reach any configured AI provider. Check the saved credentials and try again.",
          attempted: result.attempted ?? [],
        });
        return;
      }
      res.status(200).json({
        ok: true,
        provider: result.provider,
        reply: result.text.slice(0, 120),
      });
    } catch (err) {
      handleRouteError(res, err, "settings/test-ai");
    }
  },
);

const imapSyncLimiter = createRateLimiter({
  windowMs: 5 * 60_000,
  max: 5,
  message: "Too many IMAP sync requests. Please wait a few minutes.",
  keyGenerator: (req) => `imap-sync:${req.user?.organizationId ?? req.user?.id ?? getClientIp(req)}`,
});

router.post(
  "/imap/sync",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN", "RECRUITER"),
  imapSyncLimiter,
  async (req: Request, res: Response) => {
    try {
      const orgId = resolveSettingsOrgId(req.user!);
      if (req.user!.role !== "SUPER_ADMIN" && !orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const result = await syncImapInbox(orgId);
      if (result.error) {
        res.status(400).json(result);
        return;
      }
      res.status(200).json(result);
    } catch (err) {
      handleRouteError(res, err, "settings/imap-sync");
    }
  },
);

const organizationProfileSchema = z.object({
  name: z.string().trim().min(1).max(160),
  industry: z.string().trim().min(1).max(80).optional(),
  organizationId: z.string().max(100).optional(),
});

const companyLogosDir = path.resolve(__dirname, "../../uploads/company-logos");
fs.mkdirSync(companyLogosDir, { recursive: true });

const ALLOWED_LOGO_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const ALLOWED_LOGO_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_LOGO_EXTS.has(ext) || !ALLOWED_LOGO_MIMES.has(file.mimetype)) {
      cb(new Error("Only PNG, JPEG, and WebP images up to 2 MB are allowed."));
      return;
    }
    cb(null, true);
  },
});

function handleLogoUpload(req: Request, res: Response, next: NextFunction): void {
  logoUpload.single("logo")(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Logo image must be 2 MB or smaller." : err.message });
      return;
    }
    if (err instanceof Error) {
      if (err.message === "Only PNG, JPEG, and WebP images up to 2 MB are allowed.") {
        res.status(400).json({ error: err.message });
        return;
      }
      console.error("[settings/logo] Unexpected upload error:", err);
      res.status(500).json({ error: "Logo upload failed" });
      return;
    }
    next();
  });
}

function detectLogoSignature(buf: Buffer): { ext: string; mimeType: string } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: ".png", mimeType: "image/png" };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: ".jpg", mimeType: "image/jpeg" };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: ".webp", mimeType: "image/webp" };
  }
  return null;
}

function readCompanyLogoMeta(policyJson: unknown): { fileName: string; mimeType: string; updatedAt: string } | null {
  if (!policyJson || typeof policyJson !== "object" || Array.isArray(policyJson)) return null;
  const raw = (policyJson as Record<string, unknown>).companyLogo;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.fileName !== "string" || !obj.fileName) return null;
  return {
    fileName: path.basename(obj.fileName),
    mimeType: typeof obj.mimeType === "string" ? obj.mimeType : "image/png",
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
  };
}

function buildCompanyLogoUrl(orgId: string, policyJson: unknown): string | null {
  const meta = readCompanyLogoMeta(policyJson);
  if (!meta) return null;
  const version = meta.updatedAt ? `?v=${encodeURIComponent(meta.updatedAt)}` : "";
  return `/api/public/company-logo/${encodeURIComponent(orgId)}${version}`;
}

// GET /api/settings/organization — Fetch company profile & logo URL
router.get(
  "/organization",
  requireAuth,
  requireRole("COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const orgId = resolveSettingsOrgId(
      req.user!,
      typeof req.query.organizationId === "string" ? req.query.organizationId : undefined,
    );
    if (!orgId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }
    try {
      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: {
          id: true,
          name: true,
          industry: true,
          slug: true,
          careerTagline: true,
          securityPolicyJson: true,
        },
      });
      if (!org) {
        res.status(404).json({ error: "Organization not found" });
        return;
      }
      res.status(200).json({
        organization: {
          id: org.id,
          name: org.name,
          industry: org.industry,
          slug: org.slug,
          careerTagline: org.careerTagline,
          logoUrl: buildCompanyLogoUrl(org.id, org.securityPolicyJson),
        },
      });
    } catch (err) {
      handleRouteError(res, err, "settings/get-organization");
    }
  },
);

// POST /api/settings/organization/logo — Upload company profile picture / logo
router.post(
  "/organization/logo",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  handleLogoUpload,
  async (req: Request, res: Response) => {
    const orgId = resolveSettingsOrgId(
      req.user!,
      typeof req.body?.organizationId === "string" ? req.body.organizationId : undefined,
    );
    if (!orgId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }
    if (!req.file?.buffer) {
      res.status(400).json({ error: "Please select a PNG, JPEG, or WebP image file." });
      return;
    }
    const detected = detectLogoSignature(req.file.buffer);
    if (!detected) {
      res.status(400).json({ error: "Invalid image file. Only genuine PNG, JPEG, or WebP images are allowed." });
      return;
    }

    try {
      const existing = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { id: true, securityPolicyJson: true },
      });
      if (!existing) {
        res.status(404).json({ error: "Organization not found" });
        return;
      }

      fs.mkdirSync(companyLogosDir, { recursive: true });
      const fileName = `${orgId.replace(/[^a-zA-Z0-9_-]/g, "")}-${crypto.randomUUID()}${detected.ext}`;
      const diskPath = path.resolve(companyLogosDir, fileName);
      if (!diskPath.startsWith(companyLogosDir + path.sep)) {
        res.status(400).json({ error: "Invalid logo path" });
        return;
      }
      await fs.promises.writeFile(diskPath, req.file.buffer);

      const previous = readCompanyLogoMeta(existing.securityPolicyJson);
      const updatedAt = new Date().toISOString();
      const basePolicy =
        existing.securityPolicyJson && typeof existing.securityPolicyJson === "object" && !Array.isArray(existing.securityPolicyJson)
          ? { ...(existing.securityPolicyJson as Record<string, unknown>) }
          : {};
      const nextPolicy = {
        ...basePolicy,
        companyLogo: {
          fileName,
          mimeType: detected.mimeType,
          updatedAt,
        },
      };

      await prisma.$transaction(async (tx) => {
        await tx.organization.update({
          where: { id: orgId },
          data: { securityPolicyJson: nextPolicy },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "ORGANIZATION_LOGO_UPDATED",
            targetType: "Organization",
            targetId: orgId,
            metadata: { mimeType: detected.mimeType, sizeBytes: req.file!.size },
          },
        });
      });

      if (previous?.fileName && previous.fileName !== fileName) {
        const oldPath = path.resolve(companyLogosDir, path.basename(previous.fileName));
        if (oldPath.startsWith(companyLogosDir + path.sep)) {
          await fs.promises.unlink(oldPath).catch(() => {});
        }
      }

      res.status(200).json({
        logoUrl: `/api/public/company-logo/${encodeURIComponent(orgId)}?v=${encodeURIComponent(updatedAt)}`,
      });
    } catch (err) {
      handleRouteError(res, err, "settings/upload-organization-logo");
    }
  },
);

// DELETE /api/settings/organization/logo — Remove company profile picture / logo
router.delete(
  "/organization/logo",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const orgId = resolveSettingsOrgId(
      req.user!,
      typeof req.query.organizationId === "string" ? req.query.organizationId : undefined,
    );
    if (!orgId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }
    try {
      const existing = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { id: true, securityPolicyJson: true },
      });
      if (!existing) {
        res.status(404).json({ error: "Organization not found" });
        return;
      }

      const previous = readCompanyLogoMeta(existing.securityPolicyJson);
      const basePolicy =
        existing.securityPolicyJson && typeof existing.securityPolicyJson === "object" && !Array.isArray(existing.securityPolicyJson)
          ? { ...(existing.securityPolicyJson as Record<string, unknown>) }
          : {};
      delete basePolicy.companyLogo;

      await prisma.$transaction(async (tx) => {
        await tx.organization.update({
          where: { id: orgId },
          data: { securityPolicyJson: basePolicy as object },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "ORGANIZATION_LOGO_REMOVED",
            targetType: "Organization",
            targetId: orgId,
          },
        });
      });

      if (previous?.fileName) {
        const oldPath = path.resolve(companyLogosDir, path.basename(previous.fileName));
        if (oldPath.startsWith(companyLogosDir + path.sep)) {
          await fs.promises.unlink(oldPath).catch(() => {});
        }
      }

      res.status(200).json({ logoUrl: null });
    } catch (err) {
      handleRouteError(res, err, "settings/delete-organization-logo");
    }
  },
);

// The settings page used to show a "Save Changes" toast without ever calling
// the API. Organization name/industry are the only profile fields the schema
// actually stores.
router.put(
  "/organization",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = organizationProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid organization payload" });
      return;
    }

    const orgId = resolveSettingsOrgId(req.user!, parsed.data.organizationId);
    if (!orgId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    try {
      const organization = await prisma.$transaction(async (tx) => {
        const updatedOrg = await tx.organization.update({
          where: { id: orgId },
          data: {
            name: parsed.data.name,
            ...(parsed.data.industry ? { industry: parsed.data.industry } : {}),
          },
          select: { id: true, name: true, industry: true },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "ORGANIZATION_PROFILE_UPDATED",
            targetType: "Organization",
            targetId: orgId,
            metadata: { name: updatedOrg.name, industry: updatedOrg.industry },
          },
        });
        return updatedOrg;
      });
      res.status(200).json({ organization });
    } catch (err) {
      handleRouteError(res, err, "settings/update-organization");
    }
  },
);

const smtpTestLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 5,
  message: "Too many SMTP test requests. Please wait a minute.",
  keyGenerator: (req) => `smtp-test:${req.user?.id || getClientIp(req)}`,
});

const smtpTestSchema = z.object({
  organizationId: z.string().max(100).optional(),
  toEmail: z.string().max(254).optional(),
});

router.post(
  "/smtp/test",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  smtpTestLimiter,
  async (req: Request, res: Response) => {
    const parsed = smtpTestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || "Invalid SMTP test payload" });
      return;
    }
    try {
      const orgId = resolveSettingsOrgId(
        req.user!,
        parsed.data.organizationId,
      );
      if (req.user!.role !== "SUPER_ADMIN" && !orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const result = await testSmtpConnection(orgId);
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }

      const rawToEmail = parsed.data.toEmail?.trim() ?? "";
      if (rawToEmail) {
        const emailCheck = z.string().email().safeParse(rawToEmail);
        if (!emailCheck.success) {
          res.status(400).json({ ok: false, error: "Enter a valid test recipient email address." });
          return;
        }
        const sendResult = await sendDirectEmail({
          organizationId: orgId,
          toEmail: rawToEmail,
          subject: "MakersCorner SMTP Test Email",
          body: "Your MakersCorner Platform Mail Delivery (Google / Outlook) is connected and working.",
          templateKey: "smtp_test",
        });
        if (!sendResult.ok) {
          res.status(400).json({
            ok: false,
            error: sendResult.error || "SMTP connected, but sending test email failed.",
          });
          return;
        }
        res.status(200).json({
          ok: true,
          message: `Test email delivered to ${rawToEmail} (Message ID: ${sendResult.messageId ?? "sent"}).`,
        });
        return;
      }

      res.status(200).json({
        ...result,
        message: "SMTP connection verified (enter a Test Recipient Email to send a live test message).",
      });
    } catch (err) {
      handleRouteError(res, err, "settings/smtp-test");
    }
  },
);

const automationRuleSchema = z.object({
  id: z.string().max(100),
  name: z.string().min(1).max(200),
  triggerEvent: z.string().max(200).optional(),
  condition: z.string().max(400).optional(),
  action: z.string().max(400).optional(),
  status: z.enum(["Active", "Paused"]).optional(),
  runs: z.number().int().nonnegative().optional(),
  lastTriggered: z.string().max(100).optional(),
});

const updateAutomationsSchema = z.object({
  rules: z.array(automationRuleSchema).max(100),
  organizationId: z.string().max(100).optional(),
});

export const PLAN_TIERS = {
  FREE: {
    id: "FREE",
    name: "Free",
    price: 0,
    seats: 2,
    activeJobs: 2,
    brandedCareerPage: true,
    creditsCap: 50,
  },
  GROWTH: {
    id: "GROWTH",
    name: "Growth",
    price: 24999,
    seats: 15,
    activeJobs: 5,
    brandedCareerPage: true,
    creditsCap: 3000,
  },
  SCALE: {
    id: "SCALE",
    name: "Scale",
    price: 69999,
    seats: 50,
    activeJobs: 20,
    brandedCareerPage: true,
    creditsCap: 10000,
  },
  ENTERPRISE: {
    id: "ENTERPRISE",
    name: "Enterprise",
    price: 189999,
    seats: 200,
    activeJobs: -1,
    brandedCareerPage: true,
    creditsCap: 50000,
  },
} as const;

router.get(
  "/billing",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId = typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = req.user!.role === "SUPER_ADMIN" && requestedOrgId ? requestedOrgId : req.user!.organizationId;
      if (!orgId) {
        res.status(403).json({ error: "Organization membership required" });
        return;
      }
      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: {
          id: true,
          name: true,
          plan: true,
          status: true,
          seatsTotal: true,
          seatsUsed: true,
          creditsCap: true,
          creditsUsed: true,
          region: true,
        },
      });
      if (!org) {
        res.status(404).json({ error: "Organization not found" });
        return;
      }
      const activeTier =
        org.status === "TRIAL"
          ? PLAN_TIERS.FREE
          : PLAN_TIERS[org.plan as keyof typeof PLAN_TIERS] ?? PLAN_TIERS.FREE;
      res.status(200).json({
        billing: {
          ...org,
          brandedCareerPage: activeTier.brandedCareerPage,
          activeJobsLimit: activeTier.activeJobs,
        },
        planTiers: PLAN_TIERS,
      });
    } catch (err) {
      handleRouteError(res, err, "settings/billing:get");
    }
  },
);

const billingUpdateSchema = z.object({
  plan: z.string().max(40),
  organizationId: z.string().max(100).optional(),
});

// Direct plan/quota mutation is restricted to SUPER_ADMIN until a verified
// payment webhook / checkout integration is wired up.
router.put(
  "/billing",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = billingUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Plan must be FREE, GROWTH, SCALE, or ENTERPRISE" });
      return;
    }
    const plan = parsed.data.plan.toUpperCase();
    if (!["FREE", "GROWTH", "SCALE", "ENTERPRISE"].includes(plan)) {
      res.status(400).json({ error: "Plan must be FREE, GROWTH, SCALE, or ENTERPRISE" });
      return;
    }
    try {
      const requestedOrgId = parsed.data.organizationId?.trim() || undefined;
      const orgId = requestedOrgId || req.user!.organizationId;
      if (!orgId) {
        res.status(400).json({ error: "organizationId is required" });
        return;
      }
      const tier = PLAN_TIERS[plan as keyof typeof PLAN_TIERS];
      const updated = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`;
        const [existingOrg, liveSeats] = await Promise.all([
          tx.organization.findUnique({ where: { id: orgId }, select: { creditsCap: true } }),
          tx.user.count({ where: { organizationId: orgId, isActive: true } }),
        ]);
        if (!existingOrg) {
          throw Object.assign(new Error("Organization not found"), { statusCode: 404 });
        }
        if (liveSeats > tier.seats) {
          throw Object.assign(
            new Error(
              `Cannot downgrade to ${plan} (${tier.seats} seats) while ${liveSeats} active seats are in use.`,
            ),
            { statusCode: 400 },
          );
        }
        const org = await tx.organization.update({
          where: { id: orgId },
          data: {
            plan: (plan === "FREE" ? "GROWTH" : plan) as "GROWTH" | "SCALE" | "ENTERPRISE",
            ...(plan === "FREE" ? { status: "TRIAL" as const } : {}),
            seatsTotal: tier.seats,
            seatsUsed: liveSeats,
            creditsCap: Math.max(tier.creditsCap, existingOrg.creditsCap),
          },
          select: {
            id: true,
            name: true,
            plan: true,
            status: true,
            seatsTotal: true,
            seatsUsed: true,
            creditsCap: true,
            creditsUsed: true,
            region: true,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "BILLING_PLAN_UPDATED",
            targetType: "Organization",
            targetId: orgId,
            metadata: {
              plan: plan === "FREE" ? "FREE" : org.plan,
              seatsTotal: org.seatsTotal,
              creditsCap: org.creditsCap,
              brandedCareerPage: tier.brandedCareerPage,
            },
          },
        });
        return org;
      });
      res.status(200).json({
        billing: {
          ...updated,
          brandedCareerPage: tier.brandedCareerPage,
          activeJobsLimit: tier.activeJobs,
        },
        planTiers: PLAN_TIERS,
      });
    } catch (err) {
      handleRouteError(res, err, "settings/billing:put");
    }
  },
);

router.get(
  "/automations",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req: Request, res: Response) => {
    try {
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.status(200).json({ rules: [] });
        return;
      }
      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { automationRulesJson: true },
      });
      res.status(200).json({ rules: Array.isArray(org?.automationRulesJson) ? org.automationRulesJson : [] });
    } catch (err) {
      handleRouteError(res, err, "settings/automations:get");
    }
  },
);

router.put(
  "/automations",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = updateAutomationsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Valid rules array is required" });
      return;
    }
    try {
      const requestedOrgId = parsed.data.organizationId?.trim() || undefined;
      const orgId =
        req.user!.role === "SUPER_ADMIN" && requestedOrgId
          ? requestedOrgId
          : req.user!.organizationId;
      if (!orgId) {
        res.status(403).json({ error: "Organization membership required" });
        return;
      }
      const updated = await prisma.$transaction(async (tx) => {
        const updatedOrg = await tx.organization.update({
          where: { id: orgId },
          data: { automationRulesJson: JSON.parse(JSON.stringify(parsed.data.rules)) },
          select: { automationRulesJson: true },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "AUTOMATION_RULES_UPDATED",
            targetType: "Organization",
            targetId: orgId,
            metadata: { ruleCount: parsed.data.rules.length },
          },
        });
        return updatedOrg;
      });
      res.status(200).json({ rules: updated.automationRulesJson });
    } catch (err) {
      handleRouteError(res, err, "settings/automations:put");
    }
  },
);

const dryRunAutomationSchema = z.object({
  event: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(500),
  targetId: z.string().max(100).optional(),
  organizationId: z.string().max(100).optional(),
});

router.get(
  "/automations/runs",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId =
        req.user!.role === "SUPER_ADMIN" && requestedOrgId
          ? requestedOrgId
          : req.user!.organizationId;
      if (!orgId) {
        res.status(200).json({ runs: [] });
        return;
      }
      const runs = await prisma.automationRun.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      res.status(200).json({ runs });
    } catch (err) {
      handleRouteError(res, err, "settings/automations-runs:get");
    }
  },
);

router.post(
  "/automations/dry-run",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req: Request, res: Response) => {
    const parsed = dryRunAutomationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid dry-run payload" });
      return;
    }
    try {
      const orgId =
        req.user!.role === "SUPER_ADMIN" && parsed.data.organizationId
          ? parsed.data.organizationId.trim()
          : req.user!.organizationId;
      if (!orgId) {
        res.status(403).json({ error: "Organization membership required" });
        return;
      }
      const result = await runAutomationRulesForEvent({
        organizationId: orgId,
        event: parsed.data.event,
        targetId: parsed.data.targetId ?? "",
        summary: parsed.data.summary,
        dryRun: true,
      });
      res.status(200).json({
        event: result.event,
        dryRun: true,
        previewCount: result.matchedCount,
        matches: result.matches,
      });
    } catch (err) {
      handleRouteError(res, err, "settings/automations-dry-run:post");
    }
  },
);

function resolveRequiredOrgId(
  user: { role: string; organizationId?: string | null },
  requestedOrgId?: string,
): string | null {
  if (user.role === "SUPER_ADMIN" && requestedOrgId) return requestedOrgId;
  return user.organizationId ?? null;
}

const createBusinessUnitSchema = z.object({
  name: z.string().trim().min(1, "Business unit name is required").max(120),
  code: z.string().trim().max(32).optional(),
  headName: z.string().trim().max(120).optional(),
  description: z.string().trim().max(500).optional(),
  organizationId: z.string().max(100).optional(),
});

router.get(
  "/business-units",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        if (req.user!.role === "SUPER_ADMIN") {
          res.status(200).json({ businessUnits: [] });
          return;
        }
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      const rows = await prisma.businessUnit.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 200,
      });

      const activeJobCounts = new Map<string, number>();
      if (rows.length > 0) {
        const counts = await prisma.job.groupBy({
          by: ["businessUnitId"],
          where: {
            organizationId: orgId,
            status: "ACTIVE",
            businessUnitId: { in: rows.map((r) => r.id) },
          },
          _count: { _all: true },
        });
        for (const c of counts) {
          if (c.businessUnitId) activeJobCounts.set(c.businessUnitId, c._count._all);
        }
      }

      const businessUnits = rows.map((u) => ({
        id: u.id,
        name: u.name,
        code: u.code,
        headName: u.headName,
        description: u.description,
        activeJobs: activeJobCounts.get(u.id) ?? 0,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      }));
      res.status(200).json({ businessUnits });
    } catch (err) {
      handleRouteError(res, err, "settings/business-units:get");
    }
  },
);

router.post(
  "/business-units",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = createBusinessUnitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid business unit payload" });
      return;
    }
    try {
      const orgId = resolveRequiredOrgId(req.user!, parsed.data.organizationId?.trim());
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const generatedCode = `${parsed.data.name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || "UNIT"}-BU`;
      const created = await prisma.$transaction(async (tx) => {
        const bu = await tx.businessUnit.create({
          data: {
            organizationId: orgId,
            name: parsed.data.name,
            code: parsed.data.code || generatedCode,
            headName: parsed.data.headName || "",
            description: parsed.data.description || "",
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "BUSINESS_UNIT_CREATED",
            targetType: "BusinessUnit",
            targetId: bu.id,
            metadata: { name: bu.name, code: bu.code },
          },
        });
        return bu;
      });
      res.status(201).json({
        businessUnit: {
          id: created.id,
          name: created.name,
          code: created.code,
          headName: created.headName,
          description: created.description,
          activeJobs: 0,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
        },
      });
    } catch (err) {
      handleRouteError(res, err, "settings/business-units:post");
    }
  },
);

router.delete(
  "/business-units/:id",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const existing = await prisma.businessUnit.findFirst({
        where: { id: String(req.params.id), organizationId: orgId },
      });
      if (!existing) {
        res.status(404).json({ error: "Business unit not found" });
        return;
      }
      await prisma.$transaction(async (tx) => {
        await tx.businessUnit.delete({ where: { id: existing.id } });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "BUSINESS_UNIT_DELETED",
            targetType: "BusinessUnit",
            targetId: existing.id,
            metadata: { name: existing.name, code: existing.code },
          },
        });
      });
      res.status(200).json({ ok: true, id: existing.id });
    } catch (err) {
      handleRouteError(res, err, "settings/business-units:delete");
    }
  },
);

const DEFAULT_SECURITY_POLICY = {
  requireMfa: false,
  strictDpdp: false,
  sessionTimeoutMins: 480,
};

const securityPolicySchema = z.object({
  requireMfa: z.boolean(),
  strictDpdp: z.boolean(),
  sessionTimeoutMins: z.coerce.number().int().min(15).max(1440),
  organizationId: z.string().max(100).optional(),
});

router.get(
  "/security-policy",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { securityPolicyJson: true },
      });
      if (!org) {
        res.status(404).json({ error: "Organization not found" });
        return;
      }
      const raw =
        org.securityPolicyJson && typeof org.securityPolicyJson === "object" && !Array.isArray(org.securityPolicyJson)
          ? (org.securityPolicyJson as Record<string, unknown>)
          : {};
      const policy = {
        requireMfa: typeof raw.requireMfa === "boolean" ? raw.requireMfa : DEFAULT_SECURITY_POLICY.requireMfa,
        strictDpdp: typeof raw.strictDpdp === "boolean" ? raw.strictDpdp : DEFAULT_SECURITY_POLICY.strictDpdp,
        sessionTimeoutMins:
          typeof raw.sessionTimeoutMins === "number" && Number.isFinite(raw.sessionTimeoutMins)
            ? Math.min(1440, Math.max(15, Math.round(raw.sessionTimeoutMins)))
            : DEFAULT_SECURITY_POLICY.sessionTimeoutMins,
      };
      res.status(200).json({ policy });
    } catch (err) {
      handleRouteError(res, err, "settings/security-policy:get");
    }
  },
);

router.put(
  "/security-policy",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = securityPolicySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid security policy payload" });
      return;
    }
    try {
      const orgId = resolveRequiredOrgId(req.user!, parsed.data.organizationId?.trim());
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const policy = {
        requireMfa: parsed.data.requireMfa,
        strictDpdp: parsed.data.strictDpdp,
        sessionTimeoutMins: parsed.data.sessionTimeoutMins,
      };
      await prisma.$transaction(async (tx) => {
        await tx.organization.update({
          where: { id: orgId },
          data: { securityPolicyJson: policy },
          select: { id: true },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "SECURITY_POLICY_UPDATED",
            targetType: "Organization",
            targetId: orgId,
            metadata: policy,
          },
        });
      });
      res.status(200).json({ ok: true, policy });
    } catch (err) {
      handleRouteError(res, err, "settings/security-policy:put");
    }
  },
);

const webhookTestLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  message: "Too many webhook test requests. Please wait a minute.",
  keyGenerator: (req) => `webhook-test:${req.user?.id || getClientIp(req)}`,
});

const createWebhookSchema = z.object({
  url: z.string().trim().url("Valid webhook URL is required").max(2048),
  events: z.array(z.string().trim().min(1).max(80)).min(1, "Select at least one event").max(25),
  organizationId: z.string().max(100).optional(),
});

const updateWebhookSchema = z.object({
  isActive: z.boolean().optional(),
  events: z.array(z.string().trim().min(1).max(80)).min(1).max(25).optional(),
  url: z.string().trim().url().max(2048).optional(),
  organizationId: z.string().max(100).optional(),
});

router.get(
  "/webhooks",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const webhooks = await prisma.webhookSubscription.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 100,
        omit: { secretEncrypted: true },
      });
      res.status(200).json({ webhooks });
    } catch (err) {
      handleRouteError(res, err, "settings/webhooks:get");
    }
  },
);

router.post(
  "/webhooks",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = createWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid webhook payload" });
      return;
    }
    try {
      const orgId = resolveRequiredOrgId(req.user!, parsed.data.organizationId?.trim());
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const safe = await assertSafeServiceUrlResolved(parsed.data.url, { label: "Webhook URL" });
      const signingSecret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
      const created = await prisma.$transaction(async (tx) => {
        const webhook = await tx.webhookSubscription.create({
          data: {
            organizationId: orgId,
            url: safe.url,
            events: Array.from(new Set(parsed.data.events)),
            secretEncrypted: encryptSecret(signingSecret),
            isActive: true,
          },
          omit: { secretEncrypted: true },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "WEBHOOK_CREATED",
            targetType: "WebhookSubscription",
            targetId: webhook.id,
            metadata: { url: webhook.url, events: webhook.events },
          },
        });
        return webhook;
      });
      res.status(201).json({ webhook: created, secret: signingSecret });
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        res.status(400).json({ error: err.message });
        return;
      }
      handleRouteError(res, err, "settings/webhooks:post");
    }
  },
);

router.patch(
  "/webhooks/:id",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = updateWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid webhook update payload" });
      return;
    }
    try {
      const orgId = resolveRequiredOrgId(req.user!, parsed.data.organizationId?.trim());
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const existing = await prisma.webhookSubscription.findFirst({
        where: { id: String(req.params.id), organizationId: orgId },
        select: { id: true },
      });
      if (!existing) {
        res.status(404).json({ error: "Webhook subscription not found" });
        return;
      }
      let nextUrl: string | undefined;
      if (parsed.data.url !== undefined) {
        nextUrl = (await assertSafeServiceUrlResolved(parsed.data.url, { label: "Webhook URL" })).url;
      }
      const updated = await prisma.webhookSubscription.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
          ...(parsed.data.events !== undefined ? { events: Array.from(new Set(parsed.data.events)) } : {}),
          ...(nextUrl !== undefined ? { url: nextUrl } : {}),
        },
        omit: { secretEncrypted: true },
      });
      res.status(200).json({ webhook: updated });
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        res.status(400).json({ error: err.message });
        return;
      }
      handleRouteError(res, err, "settings/webhooks:patch");
    }
  },
);

router.delete(
  "/webhooks/:id",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const existing = await prisma.webhookSubscription.findFirst({
        where: { id: String(req.params.id), organizationId: orgId },
        select: { id: true, url: true },
      });
      if (!existing) {
        res.status(404).json({ error: "Webhook subscription not found" });
        return;
      }
      await prisma.$transaction(async (tx) => {
        await tx.webhookSubscription.delete({ where: { id: existing.id } });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "WEBHOOK_DELETED",
            targetType: "WebhookSubscription",
            targetId: existing.id,
            metadata: { url: existing.url },
          },
        });
      });
      res.status(200).json({ ok: true, id: existing.id });
    } catch (err) {
      handleRouteError(res, err, "settings/webhooks:delete");
    }
  },
);

router.get(
  "/webhooks/:id/deliveries",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const existing = await prisma.webhookSubscription.findFirst({
        where: { id: String(req.params.id), organizationId: orgId },
        select: { id: true },
      });
      if (!existing) {
        res.status(404).json({ error: "Webhook subscription not found" });
        return;
      }
      const deliveries = await prisma.webhookDelivery.findMany({
        where: { subscriptionId: existing.id },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      res.status(200).json({ deliveries });
    } catch (err) {
      handleRouteError(res, err, "settings/webhooks-deliveries:get");
    }
  },
);

const webhookTestSchema = z.object({
  organizationId: z.string().max(100).optional(),
});

router.post(
  "/webhooks/:id/test",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  webhookTestLimiter,
  async (req: Request, res: Response) => {
    const parsed = webhookTestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid webhook test payload" });
      return;
    }
    try {
      const requestedOrgId = parsed.data.organizationId?.trim() || undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const existing = await prisma.webhookSubscription.findFirst({
        where: { id: String(req.params.id), organizationId: orgId },
      });
      if (!existing) {
        res.status(404).json({ error: "Webhook subscription not found" });
        return;
      }
      const safe = await assertSafeServiceUrlResolved(existing.url, { label: "Webhook URL" });
      const secret = decryptSecret(existing.secretEncrypted);
      const now = new Date();
      const payload = {
        event: "webhook.test",
        subscriptionId: existing.id,
        organizationId: orgId,
        timestamp: now.toISOString(),
      };
      const body = JSON.stringify(payload);
      const signature = `sha256=${crypto
        .createHmac("sha256", secret)
        .update(body)
        .digest("hex")}`;

      let ok = false;
      let responseCode: number | null = null;
      let lastError = "";
      try {
        const probe = await pinnedRequest(safe, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-MakersCorner-Event": "webhook.test",
            "X-MakersCorner-Signature": signature,
          },
          body,
          timeoutMs: 5000,
        });
        responseCode = probe.status;
        ok = probe.ok;
        if (!ok) lastError = `HTTP ${probe.status}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Delivery failed";
      }

      const lastStatus = ok ? `DELIVERED (${responseCode})` : `FAILED${responseCode ? ` (${responseCode})` : ""}`;
      const [delivery] = await prisma.$transaction([
        prisma.webhookDelivery.create({
          data: {
            subscriptionId: existing.id,
            event: "webhook.test",
            payloadJson: payload,
            status: ok ? "DELIVERED" : "FAILED",
            attempts: 1,
            responseCode,
            lastError,
          },
        }),
        prisma.webhookSubscription.update({
          where: { id: existing.id },
          data: { lastStatus, lastDeliveredAt: now },
        }),
      ]);

      res.status(200).json({ ok, delivery, responseCode, lastStatus, error: lastError || undefined });
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        res.status(400).json({ error: err.message });
        return;
      }
      handleRouteError(res, err, "settings/webhooks-test:post");
    }
  },
);

const createApiKeySchema = z.object({
  name: z.string().trim().min(1, "API key name is required").max(100),
  scopes: z.array(z.string().trim().min(1).max(60)).min(1, "Select at least one scope").max(20).default(["jobs:read"]),
  organizationId: z.string().max(100).optional(),
});

router.get(
  "/api-keys",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const apiKeys = await prisma.apiKey.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          scopes: true,
          lastUsedAt: true,
          revokedAt: true,
          createdAt: true,
        },
      });
      res.status(200).json({ apiKeys });
    } catch (err) {
      handleRouteError(res, err, "settings/api-keys:get");
    }
  },
);

router.post(
  "/api-keys",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = createApiKeySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid API key payload" });
      return;
    }
    try {
      const orgId = resolveRequiredOrgId(req.user!, parsed.data.organizationId?.trim());
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const rawKey = `mc_live_${crypto.randomBytes(24).toString("hex")}`;
      const keyPrefix = rawKey.slice(0, 14);
      const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");
      const created = await prisma.$transaction(async (tx) => {
        const apiKey = await tx.apiKey.create({
          data: {
            organizationId: orgId,
            name: parsed.data.name,
            keyPrefix,
            keyHash,
            scopes: Array.from(new Set(parsed.data.scopes)),
            createdById: req.user!.id,
          },
          select: {
            id: true,
            name: true,
            keyPrefix: true,
            scopes: true,
            lastUsedAt: true,
            revokedAt: true,
            createdAt: true,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "API_KEY_CREATED",
            targetType: "ApiKey",
            targetId: apiKey.id,
            metadata: { name: apiKey.name, keyPrefix: apiKey.keyPrefix, scopes: apiKey.scopes },
          },
        });
        return apiKey;
      });
      res.status(201).json({ apiKey: created, rawKey });
    } catch (err) {
      handleRouteError(res, err, "settings/api-keys:post");
    }
  },
);

router.delete(
  "/api-keys/:id",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : undefined;
      const orgId = resolveRequiredOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const existing = await prisma.apiKey.findFirst({
        where: { id: String(req.params.id), organizationId: orgId },
        select: { id: true, name: true, keyPrefix: true, revokedAt: true },
      });
      if (!existing) {
        res.status(404).json({ error: "API key not found" });
        return;
      }
      const updated = await prisma.$transaction(async (tx) => {
        const apiKey = await tx.apiKey.update({
          where: { id: existing.id },
          data: { revokedAt: existing.revokedAt ?? new Date() },
          select: {
            id: true,
            name: true,
            keyPrefix: true,
            scopes: true,
            lastUsedAt: true,
            revokedAt: true,
            createdAt: true,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "API_KEY_REVOKED",
            targetType: "ApiKey",
            targetId: existing.id,
            metadata: { name: existing.name, keyPrefix: existing.keyPrefix },
          },
        });
        return apiKey;
      });
      res.status(200).json({ ok: true, apiKey: updated });
    } catch (err) {
      handleRouteError(res, err, "settings/api-keys:delete");
    }
  },
);

export default router;
