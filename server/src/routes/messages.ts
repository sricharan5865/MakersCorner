import { Router, type Request, type Response } from "express";
import type { UserRole } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import {
  handleRouteError,
  resolveCandidateProfileId,
  resolveOrganizationId,
} from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import { sendDirectEmail } from "../services/emailAutomation";
import { sendWhatsAppMessage } from "../services/whatsappService";

const router = Router();
const EMPLOYER_OR_ADMIN = [...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[];

const sendMessageSchema = z.object({
  candidateId: z.string().min(1, "Candidate ID is required"),
  // Unbounded text used to be storable (#108).
  body: z.string().min(1, "Message body is required").max(4000, "Message cannot exceed 4000 characters"),
  channel: z.enum(["In-App", "Email", "WhatsApp", "In-App + NVite", "Talent Pool"]).optional(),
  deliverVia: z.enum(["IN_APP", "EMAIL", "WHATSAPP"]).optional(),
  organizationId: z.string().optional(),
});

const sendNviteSchema = z.object({
  candidateId: z.string().min(1, "Candidate ID is required"),
  jobId: z.string().min(1).optional(),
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
          ? prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true, industry: true } })
          : [],
        jobIds.length
          ? prisma.job.findMany({ where: { id: { in: jobIds } }, select: { id: true, title: true, location: true, workMode: true } })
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

      const candidate = await prisma.candidateProfile.findUnique({
        where: { id: data.candidateId },
        include: { user: { select: { id: true, fullName: true, email: true } } },
      });
      if (!candidate) {
        res.status(404).json({ error: "Candidate not found" });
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

      if (data.channel === "EMAIL" || data.channel === "ALL") {
        const emailResult = await sendDirectEmail({
          organizationId,
          candidateId: candidate.id,
          toEmail: candidate.user.email,
          subject: data.subject,
          body: data.body,
          templateKey: data.requestType.toLowerCase(),
        });
        delivery.email = emailResult.ok ? "sent" : "not_configured_or_failed";
      }

      if ((data.channel === "WHATSAPP" || data.channel === "ALL") && candidate.phone) {
        const waResult = await sendWhatsAppMessage({
          organizationId,
          toPhone: candidate.phone,
          messageType: "TEXT",
          body: `${data.subject}\n\n${data.body}`,
        });
        delivery.whatsapp = waResult.ok ? `sent (${waResult.mode})` : "failed";
      }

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

    const wasAlreadyReplied = Boolean(recipient.repliedAt);

    const updated = await prisma.$transaction(async (tx) => {
      const updatedRecipient = await tx.outreachRecipient.update({
        where: { id: recipient.id },
        data: {
          candidateId,
          status: parsed.data.action,
          replyText: replyBody,
          repliedAt: new Date(),
        },
      });

      if (!wasAlreadyReplied) {
        await tx.outreachCampaign.update({
          where: { id: recipient.campaignId },
          data: { repliedCount: { increment: 1 } },
        });
      }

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

      return { recipient: updatedRecipient, thread, message };
    });

    res.status(200).json(updated);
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

      if (isSuperAdmin && !req.query.organizationId && !user.organizationId) {
        const latestThread = await prisma.messageThread.findFirst({
          where: { candidateId },
          orderBy: { updatedAt: "desc" },
          include: {
            messages: { orderBy: { createdAt: "asc" } },
          },
        });
        res.status(200).json({
          thread: latestThread ?? null,
          messages: latestThread?.messages ?? [],
        });
        return;
      }

      if (isCandidate && typeof req.query.organizationId !== "string") {
        const latestThread = await prisma.messageThread.findFirst({
          where: { candidateId },
          orderBy: { updatedAt: "desc" },
          include: {
            messages: { orderBy: { createdAt: "desc" }, take: 100 },
          },
        });
        res.status(200).json({
          thread: latestThread ?? null,
          messages: latestThread ? [...latestThread.messages].reverse() : [],
          hasMore: false,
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

      // Threads used to be returned in full; page them so a long conversation
      // cannot blow up the response.
      const pageLimit = Math.min(
        200,
        Math.max(1, Number.parseInt(String(req.query.limit ?? "100"), 10) || 100),
      );
      const beforeRaw =
        typeof req.query.before === "string" ? new Date(req.query.before) : null;
      const before =
        beforeRaw && !Number.isNaN(beforeRaw.getTime()) ? beforeRaw : null;

      const page = thread
        ? await prisma.message.findMany({
            where: {
              threadId: thread.id,
              ...(before ? { createdAt: { lt: before } } : {}),
            },
            orderBy: { createdAt: "desc" },
            take: pageLimit + 1,
          })
        : [];
      const hasMore = page.length > pageLimit;
      const messages = (hasMore ? page.slice(0, pageLimit) : page).reverse();

      res.status(200).json({
        thread: thread ?? null,
        messages,
        hasMore,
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

    if (!isCandidate && data.deliverVia === "EMAIL") {
      await sendDirectEmail({
        organizationId,
        candidateId: candidate.id,
        toEmail: candidate.user.email,
        subject: "New message from recruiter",
        body: data.body.trim(),
      });
    } else if (!isCandidate && data.deliverVia === "WHATSAPP" && candidate.phone) {
      await sendWhatsAppMessage({
        organizationId,
        toPhone: candidate.phone,
        messageType: "TEXT",
        body: data.body.trim(),
      });
    }

    res.status(201).json(result);
  } catch (err) {
    handleRouteError(res, err, "messages/send");
  }
});

export default router;
