import { Router, type Request, type Response } from "express";
import type { UserRole } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import {
  handleRouteError,
  resolveCandidateProfileId,
  resolveOrganizationId,
} from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import { createRateLimiter } from "../middleware/rateLimit";
import { sendDirectEmail } from "../services/emailAutomation";
import { sendWhatsAppMessage } from "../services/whatsappService";
import { notifyUser } from "../services/notificationService";

const router = Router();
const EMPLOYER_OR_ADMIN = [...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[];

// S-010: Dedicated per-user/org rate limiter for direct NVite outreach.
const nviteRateLimiter = createRateLimiter({
  windowMs: 60 * 60_000,
  max: 60,
  message: "Too many NVite messages sent. Please wait before sending more.",
  keyGenerator: (req) => `nvite:${req.user?.organizationId || "global"}:${req.user?.id || req.ip}`,
});

const sendMessageSchema = z.object({
  candidateId: z.string().min(1, "Candidate ID is required").max(100),
  // Unbounded text used to be storable (#108).
  body: z.string().trim().min(1, "Message body is required").max(4000, "Message cannot exceed 4000 characters"),
  channel: z.enum(["In-App", "Email", "WhatsApp", "In-App + NVite", "Talent Pool"]).optional(),
  deliverVia: z.enum(["IN_APP", "EMAIL", "WHATSAPP"]).optional(),
  organizationId: z.string().max(100).optional(),
});

const sendNviteSchema = z.object({
  candidateId: z.string().min(1, "Candidate ID is required").max(200),
  jobId: z.string().min(1).max(200).optional(),
  subject: z.string().trim().min(1, "Subject is required").max(200),
  body: z.string().trim().min(1, "Message body is required").max(4000),
  channel: z.enum(["IN_APP", "EMAIL", "WHATSAPP", "ALL"]).default("ALL"),
  requestType: z.enum(["NVITE", "INTERVIEW_REQUEST", "SHORTLIST_RESPONSE"]).default("NVITE"),
});

const respondNviteSchema = z.object({
  action: z.enum(["ACCEPTED", "DECLINED"]),
  replyText: z.string().trim().max(2000).optional(),
});

async function hasCandidateOrgRelationship(candidateId: string, organizationId: string, email?: string): Promise<boolean> {
  const [app, thread, invite] = await Promise.all([
    prisma.application.findFirst({
      where: { candidateId, job: { organizationId } },
      select: { id: true },
    }),
    prisma.messageThread.findUnique({
      where: { candidateId_organizationId: { candidateId, organizationId } },
      select: { id: true },
    }),
    prisma.outreachRecipient.findFirst({
      where: {
        campaign: { organizationId },
        OR: [
          { candidateId },
          ...(email ? [{ candidateEmail: { equals: email, mode: "insensitive" as const } }] : []),
        ],
      },
      select: { id: true },
    }),
  ]);
  return Boolean(app || thread || invite);
}

router.get("/threads/me", requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  try {
    if (user.role === "CANDIDATE") {
      const candidateId = await resolveCandidateProfileId(user);
      if (!candidateId) {
        res.status(200).json({ threads: [], invites: [] });
        return;
      }

      const [threads, invites] = await Promise.all([
        prisma.messageThread.findMany({
          where: { candidateId },
          orderBy: { updatedAt: "desc" },
          include: {
            organization: { select: { id: true, name: true, industry: true, region: true } },
            messages: { orderBy: { createdAt: "desc" }, take: 1 },
            _count: { select: { messages: true } },
          },
        }),
        prisma.outreachRecipient.findMany({
          where: {
            OR: [
              { candidateId },
              { candidateEmail: { equals: user.email, mode: "insensitive" } },
            ],
          },
          orderBy: { sentAt: "desc" },
          take: 50,
          include: {
            campaign: {
              select: {
                id: true,
                organizationId: true,
                jobId: true,
                name: true,
                targetSegment: true,
                subject: true,
                body: true,
                createdAt: true,
              },
            },
          },
        }),
      ]);

      const orgIds = [...new Set(invites.map((inv) => inv.campaign.organizationId))];
      const jobIds = [...new Set(invites.map((inv) => inv.campaign.jobId).filter((id): id is string => Boolean(id)))];
      const [orgs, jobs] = await Promise.all([
        orgIds.length
          ? prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true, industry: true }, take: orgIds.length })
          : [],
        jobIds.length
          ? prisma.job.findMany({ where: { id: { in: jobIds } }, select: { id: true, title: true, location: true, workMode: true }, take: jobIds.length })
          : [],
      ]);
      const orgMap = new Map(orgs.map((o) => [o.id, o]));
      const jobMap = new Map(jobs.map((j) => [j.id, j]));

      res.status(200).json({
        candidateId,
        threads: threads.map((t) => ({
          id: t.id,
          candidateId: t.candidateId,
          organizationId: t.organizationId,
          organizationName: t.organization.name,
          organizationIndustry: t.organization.industry,
          channel: t.channel,
          updatedAt: t.updatedAt,
          messageCount: t._count.messages,
          lastMessage: t.messages[0] ?? null,
        })),
        invites: invites.map((inv) => ({
          id: inv.id,
          campaignId: inv.campaignId,
          organizationId: inv.campaign.organizationId,
          organizationName: orgMap.get(inv.campaign.organizationId)?.name ?? "Employer",
          jobId: inv.campaign.jobId,
          job: inv.campaign.jobId ? (jobMap.get(inv.campaign.jobId) ?? null) : null,
          subject: inv.campaign.subject,
          body: inv.campaign.body,
          targetSegment: inv.campaign.targetSegment,
          status: inv.status,
          replyText: inv.replyText,
          repliedAt: inv.repliedAt,
          sentAt: inv.sentAt,
        })),
      });
      return;
    }

    const organizationId =
      user.role === "SUPER_ADMIN"
        ? await resolveOrganizationId(
            typeof req.query.organizationId === "string" ? req.query.organizationId : user.organizationId,
          )
        : user.organizationId;

    if (!organizationId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const threads = await prisma.messageThread.findMany({
      where: { organizationId },
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: {
        candidate: {
          select: {
            id: true,
            headline: true,
            city: true,
            user: { select: { fullName: true, email: true } },
          },
        },
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
        _count: { select: { messages: true } },
      },
    });

    res.status(200).json({
      threads: threads.map((t) => ({
        id: t.id,
        candidateId: t.candidateId,
        candidateName: t.candidate.user.fullName,
        candidateEmail: t.candidate.user.email,
        candidateHeadline: t.candidate.headline,
        candidateCity: t.candidate.city,
        organizationId: t.organizationId,
        channel: t.channel,
        updatedAt: t.updatedAt,
        messageCount: t._count.messages,
        lastMessage: t.messages[0] ?? null,
      })),
    });
  } catch (err) {
    handleRouteError(res, err, "messages/threads-me");
  }
});

router.post(
  "/nvite",
  requireAuth,
  requireRole(...EMPLOYER_OR_ADMIN),
  nviteRateLimiter,
  async (req: Request, res: Response) => {
    const parsed = sendNviteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid NVite payload" });
      return;
    }

    const user = req.user!;
    const data = parsed.data;
    try {
      const organizationId =
        user.role === "SUPER_ADMIN"
          ? await resolveOrganizationId(
              typeof req.body?.organizationId === "string" ? req.body.organizationId : user.organizationId,
            )
          : user.organizationId;

      if (!organizationId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      const [candidate, organization] = await Promise.all([
        prisma.candidateProfile.findUnique({
          where: { id: data.candidateId },
          include: { user: { select: { id: true, fullName: true, email: true } } },
        }),
        prisma.organization.findUnique({
          where: { id: organizationId },
          select: { name: true },
        }),
      ]);
      if (!candidate) {
        res.status(404).json({ error: "Candidate not found" });
        return;
      }

      // S-004: Always enforce candidate privacy preferences regardless of prior relationship.
      if (
        user.role !== "SUPER_ADMIN" &&
        !isCandidateDiscoverableToOrg(candidate.privacyJson, organization?.name, {
          requireDirectView: true,
        })
      ) {
        res.status(403).json({
          error: "Candidate privacy preferences or blocked-company settings do not permit direct invites",
        });
        return;
      }

      const unsubscribed = await prisma.outreachRecipient.findFirst({
        where: {
          status: "UNSUBSCRIBED",
          campaign: { organizationId },
          OR: [
            { candidateId: candidate.id },
            ...(candidate.user.email
              ? [
                  {
                    candidateEmail: {
                      equals: candidate.user.email,
                      mode: "insensitive" as const,
                    },
                  },
                ]
              : []),
          ],
        },
        select: { id: true },
      });
      if (unsubscribed) {
        res.status(403).json({
          error: "Candidate has unsubscribed from outreach from your organization",
        });
        return;
      }

      const privacyPrefs =
        candidate.privacyJson && typeof candidate.privacyJson === "object"
          ? (candidate.privacyJson as {
              dpdpConsents?: {
                allowWhatsAppOutreach?: boolean;
                allowEmailOutreach?: boolean;
              };
            })
          : null;
      const allowWhatsApp = privacyPrefs?.dpdpConsents?.allowWhatsAppOutreach !== false;
      const allowEmail = privacyPrefs?.dpdpConsents?.allowEmailOutreach !== false;
      if (data.channel === "EMAIL" && !allowEmail) {
        res.status(403).json({ error: "Candidate has opted out of email outreach" });
        return;
      }
      if (data.channel === "WHATSAPP" && !allowWhatsApp) {
        res.status(403).json({ error: "Candidate has opted out of WhatsApp outreach" });
        return;
      }

      const normPhone = (candidate.phone || "").replace(/\D/g, "");
      const waContactOptedOut =
        normPhone.length >= 8
          ? await prisma.whatsAppContact.findFirst({
              where: {
                organizationId,
                phone: normPhone,
                OR: [{ optedIn: false }, { stage: "Opted Out" }],
              },
              select: { id: true },
            })
          : null;
      if (data.channel === "WHATSAPP" && waContactOptedOut) {
        res.status(403).json({ error: "Contact has opted out of WhatsApp messages" });
        return;
      }

      if (data.channel === "WHATSAPP" && !candidate.phone?.trim()) {
        res.status(400).json({ error: "Candidate does not have a phone number for WhatsApp delivery" });
        return;
      }

      if (data.jobId) {
        const job = await prisma.job.findFirst({
          where: { id: data.jobId, organizationId },
          select: { id: true },
        });
        if (!job) {
          res.status(404).json({ error: "Job not found in your organization" });
          return;
        }
      }

      const segmentLabel =
        data.requestType === "INTERVIEW_REQUEST"
          ? "Interview Request"
          : data.requestType === "SHORTLIST_RESPONSE"
            ? "Job Response"
            : "Direct NVite";

      const { campaign, recipient, thread, message } = await prisma.$transaction(async (tx) => {
        const createdCampaign = await tx.outreachCampaign.create({
          data: {
            organizationId,
            jobId: data.jobId ?? null,
            name: `${segmentLabel}: ${data.subject.slice(0, 80)}`,
            targetSegment: segmentLabel,
            subject: data.subject,
            body: data.body,
            sentCount: 1,
          },
        });

        const createdRecipient = await tx.outreachRecipient.create({
          data: {
            campaignId: createdCampaign.id,
            candidateId: candidate.id,
            candidateName: candidate.user.fullName,
            candidateEmail: candidate.user.email,
            status: "SENT",
          },
        });

        const upsertedThread = await tx.messageThread.upsert({
          where: {
            candidateId_organizationId: {
              candidateId: candidate.id,
              organizationId,
            },
          },
          update: {
            channel: data.channel === "WHATSAPP" ? "WhatsApp" : data.channel === "EMAIL" ? "Email" : "In-App + NVite",
          },
          create: {
            candidateId: candidate.id,
            organizationId,
            channel: data.channel === "WHATSAPP" ? "WhatsApp" : data.channel === "EMAIL" ? "Email" : "In-App + NVite",
          },
        });

        const createdMessage = await tx.message.create({
          data: {
            threadId: upsertedThread.id,
            senderId: user.id,
            senderRole: "recruiter",
            body: `[${segmentLabel}] ${data.subject}\n\n${data.body}`,
          },
        });

        return {
          campaign: createdCampaign,
          recipient: createdRecipient,
          thread: upsertedThread,
          message: createdMessage,
        };
      });

      const delivery: { inApp: boolean; email: string; whatsapp: string } = {
        inApp: true,
        email: "skipped",
        whatsapp: "skipped",
      };

      if ((data.channel === "EMAIL" || data.channel === "ALL") && allowEmail) {
        try {
          const emailResult = await sendDirectEmail({
            organizationId,
            candidateId: candidate.id,
            toEmail: candidate.user.email,
            subject: data.subject,
            body: data.body,
            templateKey: data.requestType.toLowerCase(),
          });
          delivery.email = emailResult.ok ? "sent" : "not_configured_or_failed";
        } catch {
          delivery.email = "not_configured_or_failed";
        }
      } else if (data.channel === "ALL" && !allowEmail) {
        delivery.email = "opted_out";
      }

      if (
        (data.channel === "WHATSAPP" || data.channel === "ALL") &&
        candidate.phone &&
        allowWhatsApp &&
        !waContactOptedOut
      ) {
        try {
          const waResult = await sendWhatsAppMessage({
            organizationId,
            toPhone: candidate.phone,
            messageType: "TEXT",
            body: `${data.subject}\n\n${data.body}`,
          });
          delivery.whatsapp = waResult.ok ? `sent (${waResult.mode})` : "failed";
        } catch {
          delivery.whatsapp = "failed";
        }
      } else if (data.channel === "ALL" && (!allowWhatsApp || waContactOptedOut)) {
        delivery.whatsapp = "opted_out";
      }

      void notifyUser(candidate.user.id, {
        organizationId,
        category: "NVITE",
        title: `New recruiter invite: ${data.subject}`,
        detail: `You received a direct opportunity invite. Review and respond in your inbox.`,
        to: "/candidate/messages",
      });

      res.status(201).json({ campaign, recipient, thread, message, delivery });
    } catch (err) {
      handleRouteError(res, err, "messages/nvite");
    }
  },
);

router.patch("/nvite/:recipientId/respond", requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== "CANDIDATE") {
    res.status(403).json({ error: "Only candidates can respond to recruiter invites" });
    return;
  }

  const parsed = respondNviteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid response payload" });
    return;
  }

  try {
    const candidateId = await resolveCandidateProfileId(user);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }

    const recipient = await prisma.outreachRecipient.findUnique({
      where: { id: String(req.params.recipientId) },
      include: { campaign: true },
    });
    if (!recipient) {
      res.status(404).json({ error: "Invite not found" });
      return;
    }

    const ownsInvite =
      recipient.candidateId === candidateId ||
      recipient.candidateEmail.toLowerCase() === user.email.toLowerCase();
    if (!ownsInvite) {
      res.status(403).json({ error: "You do not have permission to respond to this invite" });
      return;
    }

    const replyBody =
      parsed.data.replyText?.trim() ||
      (parsed.data.action === "ACCEPTED"
        ? `Accepted invite: "${recipient.campaign.subject}"`
        : `Declined invite: "${recipient.campaign.subject}"`);

    // S-011: Lock recipient row inside transaction to make respond idempotent and race-free.
    const txResult = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "OutreachRecipient" WHERE id = ${recipient.id} FOR UPDATE`;
      const freshRecipient = await tx.outreachRecipient.findUniqueOrThrow({
        where: { id: recipient.id },
      });

      if (freshRecipient.repliedAt) {
        return { alreadyReplied: true as const, recipient: freshRecipient };
      }

      const updatedRecipient = await tx.outreachRecipient.update({
        where: { id: recipient.id },
        data: {
          candidateId,
          status: parsed.data.action,
          replyText: replyBody,
          repliedAt: new Date(),
        },
      });

      const repliedCount = await tx.outreachRecipient.count({
        where: {
          campaignId: recipient.campaignId,
          status: { in: ["REPLIED", "ACCEPTED", "DECLINED"] },
        },
      });
      await tx.outreachCampaign.update({
        where: { id: recipient.campaignId },
        data: { repliedCount },
      });

      const thread = await tx.messageThread.upsert({
        where: {
          candidateId_organizationId: {
            candidateId,
            organizationId: recipient.campaign.organizationId,
          },
        },
        update: {},
        create: {
          candidateId,
          organizationId: recipient.campaign.organizationId,
          channel: "In-App + NVite",
        },
      });

      const message = await tx.message.create({
        data: {
          threadId: thread.id,
          senderId: user.id,
          senderRole: "candidate",
          body: `[${parsed.data.action}] ${replyBody}`,
        },
      });

      return { alreadyReplied: false as const, recipient: updatedRecipient, thread, message };
    });

    if (txResult.alreadyReplied) {
      res.status(409).json({
        error: "You have already responded to this invite",
        recipient: txResult.recipient,
      });
      return;
    }

    res.status(200).json({
      recipient: txResult.recipient,
      thread: txResult.thread,
      message: txResult.message,
    });
  } catch (err) {
    handleRouteError(res, err, "messages/nvite-respond");
  }
});

router.get(
  "/:candidateId",
  requireAuth,
  async (req: Request, res: Response) => {
    const candidateId = String(req.params.candidateId);
    const user = req.user!;
    const isSuperAdmin = user.role === "SUPER_ADMIN";
    const isCandidate = user.role === "CANDIDATE";

    try {
      if (isCandidate) {
        const callerCandidateId = await resolveCandidateProfileId(user);
        if (!callerCandidateId || callerCandidateId !== candidateId) {
          res.status(403).json({
            error: "You do not have permission to view these messages",
          });
          return;
        }
      } else if (!isSuperAdmin && !user.organizationId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      const pageLimit = Math.min(
        200,
        Math.max(1, Number.parseInt(String(req.query.limit ?? "100"), 10) || 100),
      );
      const beforeRaw =
        typeof req.query.before === "string" ? new Date(req.query.before) : null;
      const before =
        beforeRaw && !Number.isNaN(beforeRaw.getTime()) ? beforeRaw : null;
      const beforeId =
        typeof req.query.beforeId === "string" && req.query.beforeId.trim()
          ? req.query.beforeId.trim()
          : null;
      const messageCursorWhere =
        before && beforeId
          ? {
              OR: [
                { createdAt: { lt: before } },
                { createdAt: before, id: { lt: beforeId } },
              ],
            }
          : before
            ? { createdAt: { lt: before } }
            : {};

      if (isSuperAdmin && !req.query.organizationId && !user.organizationId) {
        const latestThread = await prisma.messageThread.findFirst({
          where: { candidateId },
          orderBy: { updatedAt: "desc" },
          include: {
            messages: {
              where: messageCursorWhere,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: pageLimit + 1,
            },
          },
        });
        const rawMessages = latestThread?.messages ?? [];
        const hasMore = rawMessages.length > pageLimit;
        const pageMessages = (hasMore ? rawMessages.slice(0, pageLimit) : rawMessages).reverse();
        const oldest = pageMessages[0];
        res.status(200).json({
          thread: latestThread ?? null,
          messages: pageMessages,
          hasMore,
          nextCursor: hasMore && oldest ? { createdAt: oldest.createdAt, id: oldest.id } : null,
        });
        return;
      }

      if (isCandidate && typeof req.query.organizationId !== "string") {
        const latestThread = await prisma.messageThread.findFirst({
          where: { candidateId },
          orderBy: { updatedAt: "desc" },
          include: {
            messages: {
              where: messageCursorWhere,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: pageLimit + 1,
            },
          },
        });
        const rawMessages = latestThread?.messages ?? [];
        const hasMore = rawMessages.length > pageLimit;
        const pageMessages = (hasMore ? rawMessages.slice(0, pageLimit) : rawMessages).reverse();
        const oldest = pageMessages[0];
        res.status(200).json({
          thread: latestThread ?? null,
          messages: pageMessages,
          hasMore,
          nextCursor: hasMore && oldest ? { createdAt: oldest.createdAt, id: oldest.id } : null,
        });
        return;
      }

      const organizationId = isCandidate || isSuperAdmin
        ? await resolveOrganizationId(
            typeof req.query.organizationId === "string"
              ? req.query.organizationId
              : user.organizationId,
          )
        : user.organizationId!;

      if (isCandidate) {
        const hasRelationship = await hasCandidateOrgRelationship(candidateId, organizationId, user.email);
        if (!hasRelationship) {
          res.status(403).json({
            error: "You do not have an active application or recruiter invite with this organization",
          });
          return;
        }
      }

      const thread = await prisma.messageThread.findUnique({
        where: {
          candidateId_organizationId: { candidateId, organizationId },
        },
      });

      const page = thread
        ? await prisma.message.findMany({
            where: {
              threadId: thread.id,
              ...messageCursorWhere,
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: pageLimit + 1,
          })
        : [];
      const hasMore = page.length > pageLimit;
      const messages = (hasMore ? page.slice(0, pageLimit) : page).reverse();
      const oldest = messages[0];

      res.status(200).json({
        thread: thread ?? null,
        messages,
        hasMore,
        nextCursor: hasMore && oldest ? { createdAt: oldest.createdAt, id: oldest.id } : null,
      });
    } catch (err) {
      handleRouteError(res, err, "messages/get");
    }
  },
);

router.post("/", requireAuth, async (req: Request, res: Response) => {
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid message payload",
    });
    return;
  }

  const data = parsed.data;
  const user = req.user!;
  const isSuperAdmin = user.role === "SUPER_ADMIN";
  const isCandidate = user.role === "CANDIDATE";
  const senderRole = isCandidate ? "candidate" : "recruiter";

  try {
    if (isCandidate) {
      const callerCandidateId = await resolveCandidateProfileId(user);
      if (!callerCandidateId || callerCandidateId !== data.candidateId) {
        res.status(403).json({
          error: "You do not have permission to send messages for this candidate",
        });
        return;
      }
    } else if (!isSuperAdmin && !user.organizationId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const candidate = await prisma.candidateProfile.findUnique({
      where: { id: data.candidateId },
      include: { user: { select: { fullName: true, email: true } } },
    });
    if (!candidate) {
      res.status(404).json({ error: "Candidate not found" });
      return;
    }

    const organizationId = isCandidate || isSuperAdmin
      ? await resolveOrganizationId(
          data.organizationId || user.organizationId,
        )
      : user.organizationId!;

    if (isCandidate) {
      const hasRelationship = await hasCandidateOrgRelationship(data.candidateId, organizationId, user.email);
      if (!hasRelationship) {
        res.status(403).json({
          error: "You can only message organizations you have applied to or received an invite from",
        });
        return;
      }
    } else if (!isSuperAdmin) {
      const [hasRelationship, organization] = await Promise.all([
        hasCandidateOrgRelationship(data.candidateId, organizationId, candidate.user.email),
        prisma.organization.findUnique({
          where: { id: organizationId },
          select: { name: true },
        }),
      ]);
      if (
        !hasRelationship &&
        !isCandidateDiscoverableToOrg(candidate.privacyJson, organization?.name, {
          requireDirectView: true,
        })
      ) {
        res.status(403).json({
          error: "Candidate privacy preferences or blocked-company settings do not permit cold messaging",
        });
        return;
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const thread = await tx.messageThread.upsert({
        where: {
          candidateId_organizationId: {
            candidateId: data.candidateId,
            organizationId,
          },
        },
        update: {
          channel: data.channel?.trim() || undefined,
        },
        create: {
          candidateId: data.candidateId,
          organizationId,
          channel: data.channel?.trim() || "In-App",
        },
      });

      const message = await tx.message.create({
        data: {
          threadId: thread.id,
          senderId: user.id,
          senderRole,
          body: data.body.trim(),
        },
      });

      return { thread, message };
    });

    let delivery: { channel: string; status: "SENT" | "FAILED" | "SKIPPED"; error?: string } = {
      channel: data.deliverVia || "IN_APP",
      status: "SKIPPED",
    };
    if (!isCandidate && data.deliverVia === "EMAIL") {
      const unsubscribed = await prisma.outreachRecipient.findFirst({
        where: {
          status: "UNSUBSCRIBED",
          campaign: { organizationId },
          OR: [
            { candidateId: candidate.id },
            ...(candidate.user.email
              ? [
                  {
                    candidateEmail: {
                      equals: candidate.user.email,
                      mode: "insensitive" as const,
                    },
                  },
                ]
              : []),
          ],
        },
        select: { id: true },
      });
      const privacyPrefs =
        candidate.privacyJson && typeof candidate.privacyJson === "object"
          ? (candidate.privacyJson as { dpdpConsents?: { allowEmailOutreach?: boolean } })
          : null;
      const allowEmail = privacyPrefs?.dpdpConsents?.allowEmailOutreach !== false;
      if (unsubscribed || !allowEmail) {
        delivery = {
          channel: "EMAIL",
          status: "SKIPPED",
          error: unsubscribed
            ? "Candidate has unsubscribed from email outreach from your organization"
            : "Candidate has opted out of email outreach",
        };
      } else {
        try {
          const emailRes = await sendDirectEmail({
            organizationId,
            candidateId: candidate.id,
            toEmail: candidate.user.email,
            subject: "New message from recruiter",
            body: data.body.trim(),
          });
          delivery = emailRes.ok
            ? { channel: "EMAIL", status: "SENT" }
            : { channel: "EMAIL", status: "FAILED", error: emailRes.error || "Email delivery failed" };
        } catch (err) {
          delivery = {
            channel: "EMAIL",
            status: "FAILED",
            error: err instanceof Error ? err.message : "Email delivery failed",
          };
        }
      }
    } else if (!isCandidate && data.deliverVia === "WHATSAPP" && candidate.phone) {
      const privacyPrefs =
        candidate.privacyJson && typeof candidate.privacyJson === "object"
          ? (candidate.privacyJson as { dpdpConsents?: { allowWhatsAppOutreach?: boolean } })
          : null;
      const allowWhatsApp = privacyPrefs?.dpdpConsents?.allowWhatsAppOutreach !== false;
      const normPhone = candidate.phone.replace(/\D/g, "");
      const waContactOptedOut =
        normPhone.length >= 8
          ? await prisma.whatsAppContact.findFirst({
              where: {
                organizationId,
                phone: normPhone,
                OR: [{ optedIn: false }, { stage: "Opted Out" }],
              },
              select: { id: true },
            })
          : null;
      if (!allowWhatsApp || waContactOptedOut) {
        delivery = {
          channel: "WHATSAPP",
          status: "SKIPPED",
          error: !allowWhatsApp
            ? "Candidate has opted out of WhatsApp outreach"
            : "Contact has opted out of WhatsApp messages",
        };
      } else {
        try {
          const waRes = await sendWhatsAppMessage({
            organizationId,
            toPhone: candidate.phone,
            messageType: "TEXT",
            body: data.body.trim(),
          });
          delivery = waRes.ok
            ? { channel: "WHATSAPP", status: "SENT" }
            : { channel: "WHATSAPP", status: "FAILED", error: waRes.error || "WhatsApp delivery failed" };
        } catch (err) {
          delivery = {
            channel: "WHATSAPP",
            status: "FAILED",
            error: err instanceof Error ? err.message : "WhatsApp delivery failed",
          };
        }
      }
    }

    res.status(201).json({ ...result, delivery });
  } catch (err) {
    handleRouteError(res, err, "messages/send");
  }
});

// PATCH /api/messages/:threadId/read — Mark messages in thread as read (readAt receipt)
router.patch("/:threadId/read", requireAuth, async (req: Request, res: Response) => {
  try {
    const thread = await prisma.messageThread.findUnique({
      where: { id: String(req.params.threadId) },
      include: { candidate: { select: { userId: true } } },
    });
    if (!thread) {
      res.status(404).json({ error: "Thread not found" });
      return;
    }
    const isCandidate = req.user!.role === "CANDIDATE" && thread.candidate.userId === req.user!.id;
    const isOrg = EMPLOYER_ROLES.has(req.user!.role) && thread.organizationId === req.user!.organizationId;
    if (req.user!.role !== "SUPER_ADMIN" && !isCandidate && !isOrg) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const updated = await prisma.message.updateMany({
      where: { threadId: thread.id, readAt: null, senderId: { not: req.user!.id } },
      data: { readAt: new Date() },
    });
    res.status(200).json({ ok: true, readCount: updated.count });
  } catch (err) {
    handleRouteError(res, err, "messages/read");
  }
});

export default router;
