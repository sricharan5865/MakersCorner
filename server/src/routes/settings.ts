import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { encryptSecret } from "../lib/secrets";
import { assertSafeServiceUrl, UnsafeUrlError } from "../lib/urlSafety";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  callAIProvider,
  getEffectiveAISettings,
  invalidateAISettingsCache,
} from "../services/aiProvider";
import { syncImapInbox } from "../services/emailSourcing";
import { testSmtpConnection } from "../services/emailAutomation";

const router = Router();

const updateSettingsSchema = z.object({
  activeProvider: z.enum(["ollama", "gemini", "openai", "claude"]).optional(),
  ollamaUrl: z.string().max(300).optional(),
  organizationId: z.string().optional(),
  ollamaModel: z.string().max(120).optional(),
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
        const safe = assertSafeServiceUrl(data.ollamaUrl, { label: "Ollama URL" });
        normalizedOllamaUrl = safe.url;
      }

      // An explicitly empty key now clears the stored credential. Previously
      // an empty value was ignored, so a leaked key could never be revoked (#8).
      const secretPayload = {
        ...(data.geminiApiKey !== undefined
          ? { geminiApiKey: encryptSecret(data.geminiApiKey.trim()) }
          : {}),
        ...(data.openaiApiKey !== undefined
          ? { openaiApiKey: encryptSecret(data.openaiApiKey.trim()) }
          : {}),
        ...(data.claudeApiKey !== undefined
          ? { claudeApiKey: encryptSecret(data.claudeApiKey.trim()) }
          : {}),
        ...(data.imapPass !== undefined
          ? { imapPass: encryptSecret(data.imapPass.trim()) }
          : {}),
        ...(data.smtpPass !== undefined
          ? { smtpPass: encryptSecret(data.smtpPass.trim()) }
          : {}),
      };

      const payload = {
        ...(data.activeProvider ? { activeProvider: data.activeProvider } : {}),
        ...(normalizedOllamaUrl !== undefined ? { ollamaUrl: normalizedOllamaUrl } : {}),
        ...(data.ollamaModel !== undefined ? { ollamaModel: data.ollamaModel.trim() } : {}),
        ...secretPayload,
        ...(data.imapHost !== undefined ? { imapHost: data.imapHost.trim() } : {}),
        ...(data.imapPort !== undefined ? { imapPort: data.imapPort } : {}),
        ...(data.imapUser !== undefined ? { imapUser: data.imapUser.trim() } : {}),
        ...(data.smtpHost !== undefined ? { smtpHost: data.smtpHost.trim() } : {}),
        ...(data.smtpPort !== undefined ? { smtpPort: data.smtpPort } : {}),
        ...(data.smtpSecure !== undefined ? { smtpSecure: data.smtpSecure } : {}),
        ...(data.smtpUser !== undefined ? { smtpUser: data.smtpUser.trim() } : {}),
        ...(data.smtpFrom !== undefined ? { smtpFrom: data.smtpFrom.trim() } : {}),
      };

      if (orgId) {
        await prisma.aISettings.upsert({
          where: { organizationId: orgId },
          update: payload,
          create: { organizationId: orgId, ...payload },
        });
      } else {
        // organizationId is unique but nullable, so Postgres permits several
        // global rows. Reuse the oldest deterministically (#10).
        const existing = await prisma.aISettings.findFirst({
          where: { organizationId: null },
          orderBy: { createdAt: "asc" },
        });
        if (existing) {
          await prisma.aISettings.update({ where: { id: existing.id }, data: payload });
        } else {
          await prisma.aISettings.create({ data: { organizationId: null, ...payload } });
        }
      }

      invalidateAISettingsCache(orgId);
      const effective = await getEffectiveAISettings(orgId);
      res.status(200).json({
        ok: true,
        settings: {
          activeProvider: effective.activeProvider,
          ollamaUrl: effective.ollamaUrl,
          ollamaModel: effective.ollamaModel,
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

router.post(
  "/imap/sync",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN", "RECRUITER"),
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

router.post(
  "/smtp/test",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const orgId = resolveSettingsOrgId(
        req.user!,
        typeof req.body?.organizationId === "string" ? req.body.organizationId : undefined,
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
      res.status(200).json(result);
    } catch (err) {
      handleRouteError(res, err, "settings/smtp-test");
    }
  },
);

export default router;
