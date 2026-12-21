import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { UserRole } from "@prisma/client";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { handleRouteError } from "../lib/routeHelpers";
import { encryptSecret } from "../lib/secrets";
import { assertSafeHostname, assertSafeServiceUrl, UnsafeUrlError } from "../lib/urlSafety";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  callAIProvider,
  getEffectiveAISettings,
  invalidateAISettingsCache,
} from "../services/aiProvider";
import { syncImapInbox } from "../services/emailSourcing";
import { sendDirectEmail, testSmtpConnection } from "../services/emailAutomation";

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

      // Never dial an unvalidated host: these values are used by server-side
      // IMAP/SMTP clients, so they are a blind SSRF primitive.
      const normalizedImapHost =
        data.imapHost !== undefined && data.imapHost.trim()
          ? assertSafeHostname(data.imapHost, "IMAP host")
          : data.imapHost?.trim();
      const normalizedSmtpHost =
        data.smtpHost !== undefined && data.smtpHost.trim()
          ? assertSafeHostname(data.smtpHost, "SMTP host")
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
        ...secretPayload,
        ...(normalizedImapHost !== undefined ? { imapHost: normalizedImapHost } : {}),
        ...(data.imapPort !== undefined ? { imapPort: data.imapPort } : {}),
        ...(data.imapUser !== undefined ? { imapUser: data.imapUser.trim() } : {}),
        ...(normalizedSmtpHost !== undefined ? { smtpHost: normalizedSmtpHost } : {}),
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

const organizationProfileSchema = z.object({
  name: z.string().trim().min(1).max(160),
  industry: z.string().trim().min(1).max(80).optional(),
  organizationId: z.string().optional(),
});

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
      const organization = await prisma.organization.update({
        where: { id: orgId },
        data: {
          name: parsed.data.name,
          ...(parsed.data.industry ? { industry: parsed.data.industry } : {}),
        },
        select: { id: true, name: true, industry: true },
      });
      res.status(200).json({ organization });
    } catch (err) {
      handleRouteError(res, err, "settings/update-organization");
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

      const rawToEmail =
        typeof req.body?.toEmail === "string" ? req.body.toEmail.trim() : "";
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
});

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
      res.status(200).json({ billing: org });
    } catch (err) {
      handleRouteError(res, err, "settings/billing:get");
    }
  },
);

// Direct plan/quota mutation is restricted to SUPER_ADMIN until a verified
// payment webhook / checkout integration is wired up.
router.put(
  "/billing",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const plan = typeof req.body?.plan === "string" ? req.body.plan.toUpperCase() : "";
    if (!["GROWTH", "SCALE", "ENTERPRISE"].includes(plan)) {
      res.status(400).json({ error: "Plan must be GROWTH, SCALE, or ENTERPRISE" });
      return;
    }
    try {
      const requestedOrgId = typeof req.body?.organizationId === "string" ? req.body.organizationId.trim() : undefined;
      const orgId = requestedOrgId || req.user!.organizationId;
      if (!orgId) {
        res.status(400).json({ error: "organizationId is required" });
        return;
      }
      const seatsMap: Record<string, number> = { GROWTH: 15, SCALE: 50, ENTERPRISE: 200 };
      const creditsMap: Record<string, number> = { GROWTH: 3000, SCALE: 10000, ENTERPRISE: 50000 };
      const existingOrg = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { seatsUsed: true },
      });
      if (!existingOrg) {
        res.status(404).json({ error: "Organization not found" });
        return;
      }
      if (existingOrg.seatsUsed > seatsMap[plan]) {
        res.status(400).json({
          error: `Cannot downgrade to ${plan} (${seatsMap[plan]} seats) while ${existingOrg.seatsUsed} active seats are in use.`,
        });
        return;
      }
      const updated = await prisma.organization.update({
        where: { id: orgId },
        data: {
          plan: plan as "GROWTH" | "SCALE" | "ENTERPRISE",
          seatsTotal: seatsMap[plan],
          creditsCap: creditsMap[plan],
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
      await prisma.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "BILLING_PLAN_UPDATED",
          targetType: "Organization",
          targetId: orgId,
          metadata: { plan: updated.plan, seatsTotal: updated.seatsTotal, creditsCap: updated.creditsCap },
        },
      });
      res.status(200).json({ billing: updated });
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
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.status(403).json({ error: "Organization membership required" });
        return;
      }
      const updated = await prisma.organization.update({
        where: { id: orgId },
        data: { automationRulesJson: JSON.parse(JSON.stringify(parsed.data.rules)) },
        select: { automationRulesJson: true },
      });
      res.status(200).json({ rules: updated.automationRulesJson });
    } catch (err) {
      handleRouteError(res, err, "settings/automations:put");
    }
  },
);

export default router;
