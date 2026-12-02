import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import { callAIProvider, getEffectiveAISettings } from "../services/aiProvider";
import { syncImapInbox } from "../services/emailSourcing";

const router = Router();

const updateSettingsSchema = z.object({
  activeProvider: z.enum(["ollama", "gemini", "openai", "claude"]).optional(),
  ollamaUrl: z.string().max(300).optional(),
  ollamaModel: z.string().max(120).optional(),
  geminiApiKey: z.string().max(300).optional(),
  openaiApiKey: z.string().max(300).optional(),
  claudeApiKey: z.string().max(300).optional(),
  imapHost: z.string().max(200).optional(),
  imapPort: z.coerce.number().int().min(1).max(65535).optional(),
  imapUser: z.string().max(200).optional(),
  imapPass: z.string().max(300).optional(),
});

router.get(
  "/ai",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN", "RECRUITER", "HIRING_MANAGER"),
  async (req: Request, res: Response) => {
    try {
      const orgId =
        req.user!.role === "SUPER_ADMIN" ? null : req.user!.organizationId ?? null;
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
    const orgId =
      req.user!.role === "SUPER_ADMIN" ? null : req.user!.organizationId ?? null;

    try {
      const existing = orgId
        ? await prisma.aISettings.findUnique({ where: { organizationId: orgId } })
        : await prisma.aISettings.findFirst({ where: { organizationId: null } });

      const payload = {
        ...(data.activeProvider ? { activeProvider: data.activeProvider } : {}),
        ...(data.ollamaUrl !== undefined ? { ollamaUrl: data.ollamaUrl.trim() } : {}),
        ...(data.ollamaModel !== undefined ? { ollamaModel: data.ollamaModel.trim() } : {}),
        ...(data.geminiApiKey !== undefined && data.geminiApiKey.trim() !== ""
          ? { geminiApiKey: data.geminiApiKey.trim() }
          : {}),
        ...(data.openaiApiKey !== undefined && data.openaiApiKey.trim() !== ""
          ? { openaiApiKey: data.openaiApiKey.trim() }
          : {}),
        ...(data.claudeApiKey !== undefined && data.claudeApiKey.trim() !== ""
          ? { claudeApiKey: data.claudeApiKey.trim() }
          : {}),
        ...(data.imapHost !== undefined ? { imapHost: data.imapHost.trim() } : {}),
        ...(data.imapPort !== undefined ? { imapPort: data.imapPort } : {}),
        ...(data.imapUser !== undefined ? { imapUser: data.imapUser.trim() } : {}),
        ...(data.imapPass !== undefined && data.imapPass.trim() !== ""
          ? { imapPass: data.imapPass.trim() }
          : {}),
      };

      if (existing) {
        await prisma.aISettings.update({
          where: { id: existing.id },
          data: payload,
        });
      } else {
        await prisma.aISettings.create({
          data: {
            organizationId: orgId,
            ...payload,
          },
        });
      }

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
        },
      });
    } catch (err) {
      handleRouteError(res, err, "settings/update-ai");
    }
  },
);

router.post(
  "/ai/test",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN", "RECRUITER", "HIRING_MANAGER"),
  async (req: Request, res: Response) => {
    try {
      const orgId =
        req.user!.role === "SUPER_ADMIN" ? null : req.user!.organizationId ?? null;
      const settings = await getEffectiveAISettings(orgId);
      const result = await callAIProvider(
        "Reply with exactly: OK",
        "Connectivity test.",
        settings,
      );
      if (!result.text) {
        res.status(503).json({
          ok: false,
          error: `Could not reach an AI provider. ${result.error ?? ""}`.trim(),
          detail: result.error,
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
      const orgId =
        req.user!.role === "SUPER_ADMIN" ? null : req.user!.organizationId ?? null;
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

export default router;
