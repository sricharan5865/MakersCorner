import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import type { UserRole } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { ForbiddenError, handleRouteError, resolveOrganizationId } from "../lib/routeHelpers";
import { EMPLOYER_ROLES } from "../lib/roles";
import { encryptSecret } from "../lib/secrets";
import { requireAuth, requireRole } from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { callAIProvider, getEffectiveAISettings } from "../services/aiProvider";
import {
  ensureDefaultWhatsAppTemplates,
  normalizeWhatsAppPhone,
  sendWhatsAppMessage,
  WHATSAPP_STAGES,
} from "../services/whatsappService";

const router = Router();
const CRM_ROLES = [...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[];

async function resolveCallerOrgId(req: Request): Promise<string> {
  if (req.user!.role === "SUPER_ADMIN") {
    const requested =
      typeof req.query.organizationId === "string"
        ? req.query.organizationId
        : typeof req.body?.organizationId === "string"
          ? req.body.organizationId
          : req.user?.organizationId;
    return resolveOrganizationId(requested);
  }
  if (!req.user!.organizationId || req.user!.organizationId.startsWith("demo-")) {
    throw new ForbiddenError("Organization membership is required");
  }
  return req.user!.organizationId;
}

// ---------------------------------------------------------------------------
// Meta WhatsApp Business Cloud API Webhook (public, verified by token & HMAC)
// ---------------------------------------------------------------------------

const webhookRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  message: "Too many webhook requests.",
  keyGenerator: (req) => `whatsapp:webhook:${getClientIp(req)}`,
});

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

let warnedMissingWaSecret = false;

function verifyWhatsAppWebhookSignature(req: Request): { ok: boolean; status: number; error?: string } {
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!appSecret) {
    if (process.env.NODE_ENV === "production") {
      return { ok: false, status: 503, error: "WhatsApp webhook secret is not configured" };
    }
    if (!warnedMissingWaSecret) {
      warnedMissingWaSecret = true;
      console.warn(
        "[whatsapp/webhook] WHATSAPP_APP_SECRET is not set; skipping signature check in non-production mode.",
      );
    }
    return { ok: true, status: 200 };
  }

  const sigHeader = req.get("x-hub-signature-256") ?? "";
  if (!sigHeader.startsWith("sha256=")) {
    return { ok: false, status: 401, error: "Missing webhook signature" };
  }
  if (!req.rawBody) {
    return { ok: false, status: 400, error: "Missing raw request body" };
  }

  const expected = `sha256=${crypto
    .createHmac("sha256", appSecret)
    .update(req.rawBody)
    .digest("hex")}`;

  if (!timingSafeEqualStr(sigHeader, expected)) {
    return { ok: false, status: 401, error: "Invalid webhook signature" };
  }
  return { ok: true, status: 200 };
}

router.get("/webhook", webhookRateLimiter, async (req: Request, res: Response) => {
  const mode = req.query["hub.mode"];
  const token = typeof req.query["hub.verify_token"] === "string" ? req.query["hub.verify_token"] : "";
  const challenge = typeof req.query["hub.challenge"] === "string" ? req.query["hub.challenge"] : "";

  if (mode !== "subscribe" || !token || challenge.length > 256) {
    res.status(403).type("text/plain").send("Forbidden");
    return;
  }

  const envToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  const matchingConfig = await prisma.whatsAppConfig.findFirst({
    where: { webhookVerifyToken: token },
    select: { id: true },
  });

  if ((envToken && timingSafeEqualStr(token, envToken)) || matchingConfig) {
    res.status(200).type("text/plain").send(challenge);
    return;
  }

  res.status(403).type("text/plain").send("Invalid verify token");
});

router.post("/webhook", webhookRateLimiter, async (req: Request, res: Response) => {
  const sigCheck = verifyWhatsAppWebhookSignature(req);
  if (!sigCheck.ok) {
    res.status(sigCheck.status).json({ error: sigCheck.error });
    return;
  }

  try {
    const body = req.body as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            metadata?: { phone_number_id?: string };
            contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
            messages?: Array<{
              id?: string;
              from?: string;
              type?: string;
              text?: { body?: string };
            }>;
            statuses?: Array<{ id?: string; status?: string }>;
          };
        }>;
      }>;
    };

    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (!value) continue;

        const phoneNumberId = value.metadata?.phone_number_id?.trim();
        if (!phoneNumberId) continue;

        const config = await prisma.whatsAppConfig.findFirst({
          where: { phoneNumberId },
        });
        if (!config) continue;

        for (const statusEvent of value.statuses ?? []) {
          if (!statusEvent.id || !statusEvent.status) continue;
          const mappedStatus = statusEvent.status.toUpperCase();
          if (["SENT", "DELIVERED", "READ", "FAILED"].includes(mappedStatus)) {
            await prisma.whatsAppMessage.updateMany({
              where: { waMessageId: statusEvent.id, organizationId: config.organizationId },
              data: { status: mappedStatus },
            });
          }
        }

        const profileMap = new Map<string, string>();
        for (const c of value.contacts ?? []) {
          if (c.wa_id && c.profile?.name) {
            profileMap.set(normalizeWhatsAppPhone(c.wa_id), c.profile.name);
          }
        }

        for (const msg of value.messages ?? []) {
          if (msg.id) {
            const existingMsg = await prisma.whatsAppMessage.findFirst({
              where: { waMessageId: msg.id, organizationId: config.organizationId },
              select: { id: true },
            });
            if (existingMsg) continue;
          }

          const fromPhone = normalizeWhatsAppPhone(msg.from ?? "");
          if (!fromPhone) continue;
          const textBody = msg.text?.body?.trim() || `[${msg.type || "message"}]`;
          const isOptOut = /^(stop|unsubscribe|optout|opt out)$/i.test(textBody);

          const contact = await prisma.whatsAppContact.upsert({
            where: {
              organizationId_phone: {
                organizationId: config.organizationId,
                phone: fromPhone,
              },
            },
            update: {
              lastMessageAt: new Date(),
              unreadCount: { increment: 1 },
              ...(isOptOut ? { optedIn: false, stage: "Opted Out" } : {}),
            },
            create: {
              organizationId: config.organizationId,
              phone: fromPhone,
              fullName: profileMap.get(fromPhone) || `+${fromPhone}`,
              stage: isOptOut ? "Opted Out" : "Engaged",
              optedIn: !isOptOut,
              lastMessageAt: new Date(),
              unreadCount: 1,
            },
          });

          await prisma.whatsAppMessage.create({
            data: {
              organizationId: config.organizationId,
              contactId: contact.id,
              direction: "INBOUND",
              messageType: "TEXT",
              body: textBody,
              waMessageId: msg.id ?? null,
              status: "RECEIVED",
              senderName: contact.fullName,
            },
          });
        }
      }
    }

    res.status(200).json({ received: true });
  } catch (err) {
    handleRouteError(res, err, "whatsapp/webhook");
  }
});

// ---------------------------------------------------------------------------
// WhatsApp Cloud API Config
// ---------------------------------------------------------------------------

router.get(
  "/config",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    try {
      const organizationId = await resolveCallerOrgId(req);
      const config = await prisma.whatsAppConfig.findUnique({
        where: { organizationId },
      });
      const isAdmin = req.user!.role === "COMPANY_ADMIN" || req.user!.role === "SUPER_ADMIN";
      res.status(200).json({
        config: {
          mode: config?.mode ?? "MOCK",
          phoneNumberId: config?.phoneNumberId ?? "",
          wabaId: config?.wabaId ?? "",
          displayPhone: config?.displayPhone ?? "",
          webhookVerifyToken: isAdmin ? (config?.webhookVerifyToken ?? "") : "",
          hasAccessToken: Boolean(config?.accessToken),
        },
      });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/get-config");
    }
  },
);

const configSchema = z.object({
  mode: z.enum(["MOCK", "CLOUD_API"]),
  phoneNumberId: z.string().trim().max(120).optional(),
  wabaId: z.string().trim().max(120).optional(),
  displayPhone: z.string().trim().max(40).optional(),
  webhookVerifyToken: z.string().trim().max(120).optional(),
  accessToken: z.string().trim().max(500).optional(),
  clearAccessToken: z.boolean().optional(),
});

router.put(
  "/config",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = configSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid WhatsApp config" });
      return;
    }

    try {
      const organizationId = await resolveCallerOrgId(req);
      const data = parsed.data;

      let accessTokenUpdate: string | undefined;
      if (data.clearAccessToken) {
        accessTokenUpdate = "";
      } else if (data.accessToken && data.accessToken.trim()) {
        accessTokenUpdate = encryptSecret(data.accessToken.trim());
      }

      const saved = await prisma.whatsAppConfig.upsert({
        where: { organizationId },
        update: {
          mode: data.mode,
          ...(data.phoneNumberId !== undefined ? { phoneNumberId: data.phoneNumberId } : {}),
          ...(data.wabaId !== undefined ? { wabaId: data.wabaId } : {}),
          ...(data.displayPhone !== undefined ? { displayPhone: data.displayPhone } : {}),
          ...(data.webhookVerifyToken !== undefined
            ? { webhookVerifyToken: data.webhookVerifyToken }
            : {}),
          ...(accessTokenUpdate !== undefined ? { accessToken: accessTokenUpdate } : {}),
        },
        create: {
          organizationId,
          mode: data.mode,
          phoneNumberId: data.phoneNumberId ?? "",
          wabaId: data.wabaId ?? "",
          displayPhone: data.displayPhone ?? "",
          webhookVerifyToken: data.webhookVerifyToken ?? "",
          accessToken: accessTokenUpdate ?? "",
        },
      });

      res.status(200).json({
        config: {
          mode: saved.mode,
          phoneNumberId: saved.phoneNumberId,
          wabaId: saved.wabaId,
          displayPhone: saved.displayPhone,
          webhookVerifyToken: saved.webhookVerifyToken,
          hasAccessToken: Boolean(saved.accessToken),
        },
      });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/save-config");
    }
  },
);

// ---------------------------------------------------------------------------
// Contacts & Pipeline
// ---------------------------------------------------------------------------

router.get(
  "/contacts",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    try {
      const organizationId = await resolveCallerOrgId(req);
      const stage = typeof req.query.stage === "string" ? req.query.stage.trim() : "";
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

      const contacts = await prisma.whatsAppContact.findMany({
        where: {
          organizationId,
          ...(stage && stage !== "ALL" ? { stage } : {}),
          ...(q
            ? {
                OR: [
                  { fullName: { contains: q, mode: "insensitive" } },
                  { phone: { contains: q, mode: "insensitive" } },
                  { email: { contains: q, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
        orderBy: [{ lastMessageAt: "desc" }, { createdAt: "desc" }],
        take: 200,
      });

      const stageCounts = await prisma.whatsAppContact.groupBy({
        by: ["stage"],
        where: { organizationId },
        _count: { _all: true },
      });

      res.status(200).json({
        contacts: contacts.map((c) => ({
          ...c,
          lastMessage: c.messages[0]?.body ?? null,
          lastMessageDirection: c.messages[0]?.direction ?? null,
        })),
        stageCounts: Object.fromEntries(stageCounts.map((s) => [s.stage, s._count._all])),
      });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/list-contacts");
    }
  },
);

const createContactSchema = z.object({
  fullName: z.string().trim().min(1, "Name is required").max(120),
  phone: z.string().trim().min(8, "Valid phone number is required").max(30),
  email: z.string().trim().max(254).optional(),
  stage: z.enum(WHATSAPP_STAGES).optional(),
  tags: z.array(z.string().trim().max(40)).max(10).optional(),
  notes: z.string().trim().max(2000).optional(),
  optedIn: z.boolean().optional(),
});

router.post(
  "/contacts",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    const parsed = createContactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid contact" });
      return;
    }

    try {
      const organizationId = await resolveCallerOrgId(req);
      const phone = normalizeWhatsAppPhone(parsed.data.phone);
      if (phone.length < 8) {
        res.status(400).json({ error: "Enter a valid phone number with at least 8 digits" });
        return;
      }

      const existingContact = await prisma.whatsAppContact.findUnique({
        where: { organizationId_phone: { organizationId, phone } },
        select: { id: true, stage: true, optedIn: true },
      });
      if (existingContact?.stage === "Opted Out" && parsed.data.optedIn === true) {
        res.status(409).json({
          error: "Contact has opted out of WhatsApp outreach and cannot be re-opted in via upsert",
        });
        return;
      }

      const contact = await prisma.whatsAppContact.upsert({
        where: { organizationId_phone: { organizationId, phone } },
        update: {
          fullName: parsed.data.fullName,
          ...(parsed.data.email !== undefined ? { email: parsed.data.email } : {}),
          ...(parsed.data.stage ? { stage: parsed.data.stage } : {}),
          ...(parsed.data.tags ? { tags: parsed.data.tags } : {}),
          ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
          ...(parsed.data.optedIn !== undefined ? { optedIn: parsed.data.optedIn } : {}),
        },
        create: {
          organizationId,
          fullName: parsed.data.fullName,
          phone,
          email: parsed.data.email ?? "",
          stage: parsed.data.stage ?? "New",
          tags: parsed.data.tags ?? [],
          notes: parsed.data.notes ?? "",
          optedIn: parsed.data.optedIn ?? false,
        },
      });

      res.status(201).json({ contact });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/create-contact");
    }
  },
);

router.post(
  "/contacts/import-candidates",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    try {
      const organizationId = await resolveCallerOrgId(req);
      const apps = await prisma.application.findMany({
        where: { job: { organizationId } },
        select: {
          stage: true,
          job: { select: { title: true } },
          candidate: {
            select: {
              phone: true,
              user: { select: { fullName: true, email: true } },
            },
          },
        },
        take: 200,
      });

      let imported = 0;
      for (const app of apps) {
        const phone = normalizeWhatsAppPhone(app.candidate.phone || "");
        if (phone.length < 8) continue;
        const crmStage =
          app.stage === "Hired" || app.stage === "Joined"
            ? "Converted"
            : app.stage === "Interview"
              ? "Interview"
              : app.stage === "Shortlisted"
                ? "Qualified"
                : "New";

        const existing = await prisma.whatsAppContact.findUnique({
          where: { organizationId_phone: { organizationId, phone } },
          select: { id: true },
        });
        if (existing) continue;
        await prisma.whatsAppContact.create({
          data: {
            organizationId,
            fullName: app.candidate.user.fullName || "Candidate",
            phone,
            email: app.candidate.user.email || "",
            stage: crmStage,
            tags: [app.job.title].filter(Boolean).slice(0, 2),
            optedIn: false,
          },
        });
        imported += 1;
      }

      res.status(200).json({ imported });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/import-candidates");
    }
  },
);

const updateContactSchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().max(254).optional(),
  stage: z.enum(WHATSAPP_STAGES).optional(),
  tags: z.array(z.string().trim().max(40)).max(10).optional(),
  notes: z.string().trim().max(2000).optional(),
  optedIn: z.boolean().optional(),
});

router.patch(
  "/contacts/:id",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    const parsed = updateContactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid update payload" });
      return;
    }

    try {
      const organizationId = await resolveCallerOrgId(req);
      const existing = await prisma.whatsAppContact.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!existing || existing.organizationId !== organizationId) {
        res.status(404).json({ error: "Contact not found" });
        return;
      }

      const contact = await prisma.whatsAppContact.update({
        where: { id: existing.id },
        data: {
          ...parsed.data,
          ...(parsed.data.stage === "Opted Out" ? { optedIn: false } : {}),
        },
      });
      res.status(200).json({ contact });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/update-contact");
    }
  },
);

router.delete(
  "/contacts/:id",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    try {
      const organizationId = await resolveCallerOrgId(req);
      const existing = await prisma.whatsAppContact.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!existing || existing.organizationId !== organizationId) {
        res.status(404).json({ error: "Contact not found" });
        return;
      }
      await prisma.whatsAppContact.delete({ where: { id: existing.id } });
      res.status(200).json({ deleted: true });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/delete-contact");
    }
  },
);

// ---------------------------------------------------------------------------
// 1:1 Chat Messages, Inbound Simulator & AI Draft
// ---------------------------------------------------------------------------

router.get(
  "/contacts/:id/messages",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    try {
      const organizationId = await resolveCallerOrgId(req);
      const contact = await prisma.whatsAppContact.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!contact || contact.organizationId !== organizationId) {
        res.status(404).json({ error: "Contact not found" });
        return;
      }

      const pageLimit = Math.min(
        200,
        Math.max(1, Number.parseInt(String(req.query.limit ?? "200"), 10) || 200),
      );
      const beforeRaw =
        typeof req.query.before === "string" ? new Date(req.query.before) : null;
      const before =
        beforeRaw && !Number.isNaN(beforeRaw.getTime()) ? beforeRaw : null;

      const page = await prisma.whatsAppMessage.findMany({
        where: {
          contactId: contact.id,
          organizationId,
          ...(before ? { createdAt: { lt: before } } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: pageLimit + 1,
      });
      const hasMore = page.length > pageLimit;
      const messages = (hasMore ? page.slice(0, pageLimit) : page).reverse();

      res.status(200).json({ messages, hasMore });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/list-messages");
    }
  },
);

router.post(
  "/contacts/:id/read",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    try {
      const organizationId = await resolveCallerOrgId(req);
      const contact = await prisma.whatsAppContact.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!contact || contact.organizationId !== organizationId) {
        res.status(404).json({ error: "Contact not found" });
        return;
      }

      if (contact.unreadCount > 0) {
        await prisma.whatsAppContact.update({
          where: { id: contact.id },
          data: { unreadCount: 0 },
        });
      }

      res.status(200).json({ ok: true });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/mark-read");
    }
  },
);

const sendMessageSchema = z.object({
  body: z.string().trim().min(1, "Message text is required").max(4096),
  messageType: z.enum(["TEXT", "TEMPLATE"]).optional(),
  templateName: z.string().trim().max(120).optional(),
});

router.post(
  "/contacts/:id/messages",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid message" });
      return;
    }

    try {
      const organizationId = await resolveCallerOrgId(req);
      const contact = await prisma.whatsAppContact.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!contact || contact.organizationId !== organizationId) {
        res.status(404).json({ error: "Contact not found" });
        return;
      }
      if (!contact.optedIn || contact.stage === "Opted Out") {
        res.status(400).json({ error: "Contact has opted out of WhatsApp messages" });
        return;
      }

      const messageType = parsed.data.messageType ?? "TEXT";
      const delivery = await sendWhatsAppMessage({
        organizationId,
        toPhone: contact.phone,
        messageType,
        body: parsed.data.body,
        templateName: parsed.data.templateName,
      });

      const message = await prisma.whatsAppMessage.create({
        data: {
          organizationId,
          contactId: contact.id,
          direction: "OUTBOUND",
          messageType,
          body: parsed.data.body,
          templateName: parsed.data.templateName ?? null,
          waMessageId: delivery.waMessageId,
          status: delivery.status,
          senderName: req.user!.fullName,
        },
      });

      await prisma.whatsAppContact.update({
        where: { id: contact.id },
        data: {
          lastMessageAt: new Date(),
          ...(contact.stage === "New" ? { stage: "Engaged" } : {}),
        },
      });

      res.status(delivery.ok ? 201 : 502).json({
        message,
        mode: delivery.mode,
        error: delivery.error,
      });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/send-message");
    }
  },
);

router.post(
  "/contacts/:id/simulate-inbound",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    if (process.env.NODE_ENV === "production") {
      res.status(403).json({ error: "Inbound simulation is disabled in production" });
      return;
    }

    const bodyText =
      typeof req.body?.body === "string" && req.body.body.trim()
        ? req.body.body.trim().slice(0, 1000)
        : "Hi! Yes, I am interested and available tomorrow afternoon.";

    try {
      const organizationId = await resolveCallerOrgId(req);
      const contact = await prisma.whatsAppContact.findUnique({
        where: { id: String(req.params.id) },
      });
      if (!contact || contact.organizationId !== organizationId) {
        res.status(404).json({ error: "Contact not found" });
        return;
      }

      const isOptOut = /^(stop|unsubscribe|optout|opt out)$/i.test(bodyText);
      const message = await prisma.whatsAppMessage.create({
        data: {
          organizationId,
          contactId: contact.id,
          direction: "INBOUND",
          messageType: "TEXT",
          body: bodyText,
          waMessageId: `wamid.sim_${crypto.randomUUID()}`,
          status: "RECEIVED",
          senderName: contact.fullName,
        },
      });

      await prisma.whatsAppContact.update({
        where: { id: contact.id },
        data: {
          lastMessageAt: new Date(),
          unreadCount: { increment: 1 },
          ...(isOptOut
            ? { optedIn: false, stage: "Opted Out" }
            : contact.stage === "New"
              ? { stage: "Engaged" }
              : {}),
        },
      });

      res.status(201).json({ message });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/simulate-inbound");
    }
  },
);

router.post(
  "/contacts/:id/ai-draft",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    try {
      const organizationId = await resolveCallerOrgId(req);
      const contact = await prisma.whatsAppContact.findUnique({
        where: { id: String(req.params.id) },
        include: {
          messages: { orderBy: { createdAt: "desc" }, take: 6 },
        },
      });
      if (!contact || contact.organizationId !== organizationId) {
        res.status(404).json({ error: "Contact not found" });
        return;
      }

      const history = [...contact.messages]
        .reverse()
        .map((m) => `${m.direction === "INBOUND" ? contact.fullName : "Team"}: ${m.body}`)
        .join("\n");

      const prompt = `Draft a concise, friendly WhatsApp reply (under 50 words, plain text, no subject line) for contact "${contact.fullName}" (CRM stage: ${contact.stage}).\nRecent messages:\n${history || "(no prior messages)"}\nReply only with the message text.`;

      const aiSettings = await getEffectiveAISettings(organizationId);
      const aiRes = await callAIProvider(
        prompt,
        "You are a concise, helpful WhatsApp recruitment CRM assistant.",
        aiSettings,
      );
      const hasDraft = Boolean(!aiRes.error && aiRes.text?.trim());
      const draft = hasDraft
        ? aiRes.text.trim()
        : `Hi ${contact.fullName.split(" ")[0] || "there"}, thanks for getting back to us! Would you be open to a quick 15-minute call this week?`;

      res.status(200).json({ draft, provider: hasDraft ? aiRes.provider : "template-fallback" });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/ai-draft");
    }
  },
);

// ---------------------------------------------------------------------------
// Templates & Broadcast Campaigns
// ---------------------------------------------------------------------------

router.get(
  "/templates",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    try {
      const organizationId = await resolveCallerOrgId(req);
      await ensureDefaultWhatsAppTemplates(organizationId);
      const templates = await prisma.whatsAppTemplate.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
      });
      res.status(200).json({ templates });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/list-templates");
    }
  },
);

const createTemplateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9_]+$/, "Template name must use lowercase letters, numbers, and underscores"),
  category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]).default("UTILITY"),
  language: z.string().trim().min(2).max(12).default("en"),
  bodyText: z.string().trim().min(5).max(1024),
});

router.post(
  "/templates",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    const parsed = createTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid template" });
      return;
    }
    try {
      const organizationId = await resolveCallerOrgId(req);
      const template = await prisma.whatsAppTemplate.create({
        data: {
          organizationId,
          ...parsed.data,
        },
      });
      res.status(201).json({ template });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/create-template");
    }
  },
);

const broadcastSchema = z.object({
  stage: z.string().trim().optional(),
  contactIds: z.array(z.string()).max(100).optional(),
  templateId: z.string().optional(),
  body: z.string().trim().min(1).max(2000),
});

router.post(
  "/broadcast",
  requireAuth,
  requireRole(...CRM_ROLES),
  async (req: Request, res: Response) => {
    const parsed = broadcastSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid broadcast payload" });
      return;
    }

    try {
      const organizationId = await resolveCallerOrgId(req);
      const template = parsed.data.templateId
        ? await prisma.whatsAppTemplate.findFirst({
            where: { id: parsed.data.templateId, organizationId },
          })
        : null;
      if (parsed.data.templateId && !template) {
        res.status(404).json({ error: "WhatsApp template not found" });
        return;
      }

      const contacts = await prisma.whatsAppContact.findMany({
        where: {
          organizationId,
          ...(parsed.data.contactIds?.length
            ? { id: { in: parsed.data.contactIds } }
            : parsed.data.stage && parsed.data.stage !== "ALL"
              ? { stage: parsed.data.stage }
              : {}),
        },
        take: 100,
      });

      let sent = 0;
      let failed = 0;
      let skippedOptOut = 0;

      for (const contact of contacts) {
        if (!contact.optedIn || contact.stage === "Opted Out") {
          skippedOptOut += 1;
          continue;
        }
        const personalized = parsed.data.body.replace(/\{\{\s*name\s*\}\}/gi, contact.fullName);
        const delivery = await sendWhatsAppMessage({
          organizationId,
          toPhone: contact.phone,
          messageType: template ? "TEMPLATE" : "TEXT",
          body: personalized,
          templateName: template?.name,
          templateLanguage: template?.language,
        });

        await prisma.whatsAppMessage.create({
          data: {
            organizationId,
            contactId: contact.id,
            direction: "OUTBOUND",
            messageType: template ? "TEMPLATE" : "TEXT",
            body: personalized,
            templateName: template?.name ?? null,
            waMessageId: delivery.waMessageId,
            status: delivery.status,
            senderName: req.user!.fullName,
          },
        });

        if (delivery.ok) {
          sent += 1;
          await prisma.whatsAppContact.update({
            where: { id: contact.id },
            data: { lastMessageAt: new Date() },
          });
        } else {
          failed += 1;
        }
      }

      res.status(200).json({ sent, failed, skippedOptOut, totalTargeted: contacts.length });
    } catch (err) {
      handleRouteError(res, err, "whatsapp/broadcast");
    }
  },
);

export default router;
