import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError, resolveActorId } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import { sendDirectEmail } from "../services/emailAutomation";
import { syncAndIngestEmails } from "../services/emailSourcing";
import {
  normalizeSkill,
  scoreCandidateForJob,
} from "../services/intelligenceEngine";

const router = Router();

const EMPLOYER_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
] as const;

const TARGET_SEGMENTS = [
  "TOP_MATCH",
  "IMMEDIATE_JOINERS",
  "SKILL_FILTER",
  "ALL",
] as const;

type TargetSegment = (typeof TARGET_SEGMENTS)[number];

const previewCandidatesSchema = z.object({
  jobId: z.string().min(1).optional(),
  targetSegment: z.enum(TARGET_SEGMENTS).default("ALL"),
  skills: z.array(z.string()).optional(),
  city: z.string().optional(),
  minScore: z.number().min(0).max(100).optional(),
});

const createCampaignSchema = z.object({
  name: z.string().min(1, "Campaign name is required").max(160),
  jobId: z.string().min(1).optional(),
  targetSegment: z.enum(TARGET_SEGMENTS).default("ALL"),
  filters: z
    .object({
      skills: z.array(z.string()).optional(),
      city: z.string().optional(),
      minScore: z.number().min(0).max(100).optional(),
    })
    .optional(),
  subject: z.string().min(1, "Email subject is required").max(300),
  body: z.string().min(1, "Email body is required").max(15000),
  candidateIds: z.array(z.string().min(1)).optional(),
  organizationId: z.string().min(1).optional(),
});

const recordReplySchema = z.object({
  replyText: z.string().min(1, "Reply text is required").max(5000),
});

router.use(requireAuth, requireRole(...EMPLOYER_ROLES));

function resolveScopedOrgId(
  user: { role: string; organizationId?: string | null },
  requestedOrgId?: string,
): string | null {
  if (user.role === "SUPER_ADMIN") {
    return requestedOrgId?.trim() || user.organizationId || null;
  }
  if (!user.organizationId || user.organizationId.startsWith("demo-")) {
    return null;
  }
  return user.organizationId;
}

interface CandidateMatchItem {
  id: string;
  fullName: string;
  email: string;
  headline: string;
  city: string;
  skills: string[];
  noticePeriod: string;
  noticePeriodDays: number | null;
  experienceYears: number | null;
  expectedCtc: string;
  matchScore: number | null;
}

interface FindMatchingCandidatesParams {
  organizationId: string | null;
  userRole: string;
  jobId?: string;
  targetSegment: TargetSegment;
  skills?: string[];
  city?: string;
  minScore?: number;
  candidateIds?: string[];
}

async function findMatchingCandidates(
  params: FindMatchingCandidatesParams,
): Promise<{
  candidates: CandidateMatchItem[];
  jobTitle?: string;
  jobOrgId?: string;
  errorStatus?: number;
  errorMessage?: string;
}> {
  let job: Awaited<ReturnType<typeof prisma.job.findUnique>> | null = null;
  let orgConfig: Awaited<ReturnType<typeof prisma.algorithmConfig.findFirst>> | null = null;
  let orgHistoryCount = 0;

  if (params.jobId) {
    job = await prisma.job.findUnique({ where: { id: params.jobId } });
    if (!job) {
      return {
        candidates: [],
        errorStatus: 404,
        errorMessage: "Target job not found",
      };
    }
    if (params.userRole !== "SUPER_ADMIN" && job.organizationId !== params.organizationId) {
      return {
        candidates: [],
        errorStatus: 403,
        errorMessage: "You do not have access to this job",
      };
    }
    [orgConfig, orgHistoryCount] = await Promise.all([
      prisma.algorithmConfig.findFirst({ where: { organizationId: job.organizationId } }),
      prisma.application.count({
        where: {
          stage: { in: ["Hired", "Joined"] },
          job: { organizationId: job.organizationId },
        },
      }),
    ]);
  }

  const profiles = await prisma.candidateProfile.findMany({
    where: {
      ...(params.candidateIds && params.candidateIds.length > 0
        ? { id: { in: params.candidateIds } }
        : {}),
      user: { isActive: true },
    },
    include: {
      user: { select: { fullName: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const scored: CandidateMatchItem[] = profiles.map((cand) => {
    const matchScore = job
      ? scoreCandidateForJob(cand, job, orgConfig, [], orgHistoryCount).score
      : null;

    return {
      id: cand.id,
      fullName: cand.user.fullName,
      email: cand.user.email,
      headline: cand.headline,
      city: cand.city,
      skills: cand.skills,
      noticePeriod: cand.noticePeriod,
      noticePeriodDays: cand.noticePeriodDays,
      experienceYears: cand.experienceYears,
      expectedCtc: cand.expectedCtc,
      matchScore,
    };
  });

  // If explicit candidateIds were passed, return them directly without re-filtering
  if (params.candidateIds && params.candidateIds.length > 0) {
    if (job) {
      scored.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
    }
    return {
      candidates: scored,
      jobTitle: job?.title,
      jobOrgId: job?.organizationId,
    };
  }

  const minScoreThreshold = params.minScore ?? 65;
  const requestedSkills = (params.skills ?? [])
    .map((s) => s.trim())
    .filter(Boolean);
  const normalizedRequestedSkills = requestedSkills.map(normalizeSkill);
  const requestedCity = params.city?.trim().toLowerCase() ?? "";

  const filtered = scored.filter((cand) => {
    switch (params.targetSegment) {
      case "IMMEDIATE_JOINERS": {
        const noticeLower = (cand.noticePeriod || "").toLowerCase();
        return (
          (typeof cand.noticePeriodDays === "number" && cand.noticePeriodDays <= 15) ||
          noticeLower.includes("immediate") ||
          noticeLower.includes("15")
        );
      }
      case "TOP_MATCH": {
        return (cand.matchScore ?? 0) >= minScoreThreshold;
      }
      case "SKILL_FILTER": {
        const candSkillsLower = cand.skills.map((s) => s.toLowerCase());
        const candSkillsNorm = new Set(cand.skills.map(normalizeSkill));

        const skillMatches =
          requestedSkills.length === 0 ||
          requestedSkills.some((rawSkill, idx) => {
            const norm = normalizedRequestedSkills[idx];
            return (
              candSkillsNorm.has(norm) ||
              candSkillsLower.some((cs) => cs.includes(rawSkill.toLowerCase()))
            );
          });

        const cityMatches =
          !requestedCity || (cand.city || "").toLowerCase().includes(requestedCity);

        return skillMatches && cityMatches;
      }
      case "ALL":
      default:
        return true;
    }
  });

  if (job) {
    filtered.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
  }

  return {
    candidates: filtered,
    jobTitle: job?.title,
    jobOrgId: job?.organizationId,
  };
}

// POST /api/outreach/preview-candidates
router.post("/preview-candidates", async (req: Request, res: Response) => {
  const parsed = previewCandidatesSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid preview-candidates payload",
    });
    return;
  }

  try {
    const orgId = resolveScopedOrgId(req.user!);
    if (!orgId && req.user!.role !== "SUPER_ADMIN") {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const result = await findMatchingCandidates({
      organizationId: orgId,
      userRole: req.user!.role,
      jobId: parsed.data.jobId,
      targetSegment: parsed.data.targetSegment,
      skills: parsed.data.skills,
      city: parsed.data.city,
      minScore: parsed.data.minScore,
    });

    if (result.errorStatus) {
      res.status(result.errorStatus).json({ error: result.errorMessage });
      return;
    }

    res.status(200).json({
      total: result.candidates.length,
      candidates: result.candidates,
    });
  } catch (err) {
    handleRouteError(res, err, "outreach/preview-candidates");
  }
});

// GET /api/outreach/campaigns
router.get("/campaigns", async (req: Request, res: Response) => {
  try {
    const requestedOrgId =
      typeof req.query.organizationId === "string" ? req.query.organizationId : undefined;
    const orgId = resolveScopedOrgId(req.user!, requestedOrgId);

    if (!orgId && req.user!.role !== "SUPER_ADMIN") {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const campaigns = await prisma.outreachCampaign.findMany({
      where: orgId ? { organizationId: orgId } : undefined,
      include: {
        recipients: {
          orderBy: { sentAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const totalSent = campaigns.reduce((sum, c) => sum + c.sentCount, 0);
    const totalReplied = campaigns.reduce((sum, c) => sum + c.repliedCount, 0);
    const responseRatePct =
      totalSent > 0 ? Math.round((totalReplied / totalSent) * 1000) / 10 : 0;

    res.status(200).json({
      campaigns,
      totalSent,
      totalReplied,
      responseRatePct,
      stats: {
        totalSent,
        totalReplied,
        responseRatePct,
      },
    });
  } catch (err) {
    handleRouteError(res, err, "outreach/get-campaigns");
  }
});

// POST /api/outreach/campaigns
router.post("/campaigns", async (req: Request, res: Response) => {
  const parsed = createCampaignSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid campaign payload",
    });
    return;
  }

  try {
    const data = parsed.data;
    const initialOrgId = resolveScopedOrgId(req.user!, data.organizationId);

    if (!initialOrgId && req.user!.role !== "SUPER_ADMIN") {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const matchResult = await findMatchingCandidates({
      organizationId: initialOrgId,
      userRole: req.user!.role,
      jobId: data.jobId,
      targetSegment: data.targetSegment,
      skills: data.filters?.skills,
      city: data.filters?.city,
      minScore: data.filters?.minScore,
      candidateIds: data.candidateIds,
    });

    if (matchResult.errorStatus) {
      res.status(matchResult.errorStatus).json({ error: matchResult.errorMessage });
      return;
    }

    const orgId = initialOrgId || matchResult.jobOrgId || null;
    if (!orgId) {
      res.status(400).json({ error: "Organization ID is required to create a campaign" });
      return;
    }

    const candidates = matchResult.candidates;
    if (candidates.length === 0) {
      res.status(400).json({ error: "No matching candidates found for this campaign" });
      return;
    }

    const campaign = await prisma.outreachCampaign.create({
      data: {
        organizationId: orgId,
        jobId: data.jobId ?? null,
        name: data.name.trim(),
        targetSegment: data.targetSegment,
        filtersJson: data.filters ?? {},
        subject: data.subject.trim(),
        body: data.body.trim(),
      },
    });

    let sentCount = 0;
    let failedCount = 0;
    const clientOrigin = process.env.CLIENT_ORIGIN?.split(",")[0]?.trim() || "";
    const applyPath = data.jobId ? `/apply/${data.jobId}` : "";
    const applyLink = applyPath ? `${clientOrigin}${applyPath}` : "";

    for (const candidate of candidates) {
      const personalizedSubject = data.subject
        .trim()
        .replace(/\{\{candidateName\}\}/g, candidate.fullName)
        .replace(/\{\{jobTitle\}\}/g, matchResult.jobTitle || "");

      const personalizedBodyBase = data.body
        .trim()
        .replace(/\{\{candidateName\}\}/g, candidate.fullName)
        .replace(/\{\{jobTitle\}\}/g, matchResult.jobTitle || "");

      const footerLines = [
        "",
        "---",
        ...(applyLink ? [`Apply directly for this role: ${applyLink}`] : []),
        `Campaign Ref: [MC-REF:${campaign.id}]`,
      ];

      const fullBody = `${personalizedBodyBase}\n${footerLines.join("\n")}`;

      const sendResult = await sendDirectEmail({
        organizationId: orgId,
        candidateId: candidate.id,
        toEmail: candidate.email,
        subject: personalizedSubject,
        body: fullBody,
        templateKey: "outreach_campaign",
      });

      const status = sendResult.ok ? "SENT" : "FAILED";
      if (sendResult.ok) {
        sentCount += 1;
      } else {
        failedCount += 1;
      }

      await prisma.outreachRecipient.create({
        data: {
          campaignId: campaign.id,
          candidateId: candidate.id,
          candidateName: candidate.fullName,
          candidateEmail: candidate.email,
          status,
          error: sendResult.ok ? null : sendResult.error || "Failed to send email",
        },
      });
    }

    const updatedCampaign = await prisma.outreachCampaign.update({
      where: { id: campaign.id },
      data: { sentCount, failedCount },
      include: {
        recipients: {
          orderBy: { sentAt: "desc" },
        },
      },
    });

    const actorId = await resolveActorId(req.user);
    await prisma.auditLog.create({
      data: {
        actorId,
        action: "OUTREACH_CAMPAIGN_CREATED",
        targetType: "OutreachCampaign",
        targetId: campaign.id,
        metadata: {
          organizationId: orgId,
          name: updatedCampaign.name,
          targetSegment: updatedCampaign.targetSegment,
          jobId: updatedCampaign.jobId,
          totalRecipients: candidates.length,
          sentCount,
          failedCount,
        },
      },
    });

    res.status(201).json({ campaign: updatedCampaign });
  } catch (err) {
    handleRouteError(res, err, "outreach/create-campaign");
  }
});

// POST /api/outreach/campaigns/:id/sync-replies
router.post("/campaigns/:id/sync-replies", async (req: Request, res: Response) => {
  try {
    const campaignId = String(req.params.id || "").trim();
    const campaign = await prisma.outreachCampaign.findUnique({
      where: { id: campaignId },
      include: { recipients: true },
    });

    if (!campaign) {
      res.status(404).json({ error: "Outreach campaign not found" });
      return;
    }

    const orgId = resolveScopedOrgId(req.user!);
    if (req.user!.role !== "SUPER_ADMIN" && campaign.organizationId !== orgId) {
      res.status(403).json({ error: "You do not have access to this campaign" });
      return;
    }

    let imapNote = "";
    try {
      const imapResult = await syncAndIngestEmails(campaign.organizationId);
      if (imapResult.error) {
        imapNote = imapResult.error;
      }
    } catch (imapErr) {
      imapNote = imapErr instanceof Error ? imapErr.message : String(imapErr);
    }

    const sourcedEmails = await prisma.sourcedEmail.findMany({
      where: {
        OR: [
          { organizationId: campaign.organizationId },
          { organizationId: null },
        ],
      },
      orderBy: { receivedAt: "desc" },
    });

    const emailBySender = new Map<string, (typeof sourcedEmails)[number]>();
    for (const se of sourcedEmails) {
      const key = se.fromEmail.trim().toLowerCase();
      if (!emailBySender.has(key)) {
        emailBySender.set(key, se);
      }
    }

    let newlySynced = 0;
    for (const recipient of campaign.recipients) {
      const matched = emailBySender.get(recipient.candidateEmail.trim().toLowerCase());
      if (matched && recipient.status !== "REPLIED") {
        await prisma.outreachRecipient.update({
          where: { id: recipient.id },
          data: {
            status: "REPLIED",
            replyText: matched.subject,
            repliedAt: matched.receivedAt,
          },
        });
        newlySynced += 1;
      }
    }

    const repliedCount = await prisma.outreachRecipient.count({
      where: {
        campaignId: campaign.id,
        status: "REPLIED",
      },
    });

    await prisma.outreachCampaign.update({
      where: { id: campaign.id },
      data: { repliedCount },
    });

    const message =
      newlySynced > 0
        ? `Synced ${newlySynced} new candidate ${newlySynced === 1 ? "reply" : "replies"}.`
        : imapNote
          ? `Checked existing sourced emails (IMAP sync skipped: ${imapNote}).`
          : "No new replies found.";

    res.status(200).json({
      synced: newlySynced,
      repliedCount,
      message,
    });
  } catch (err) {
    handleRouteError(res, err, "outreach/sync-replies");
  }
});

// POST /api/outreach/recipients/:id/record-reply
router.post("/recipients/:id/record-reply", async (req: Request, res: Response) => {
  const parsed = recordReplySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid record-reply payload",
    });
    return;
  }

  try {
    const recipientId = String(req.params.id || "").trim();
    const recipient = await prisma.outreachRecipient.findUnique({
      where: { id: recipientId },
      include: { campaign: true },
    });

    if (!recipient) {
      res.status(404).json({ error: "Outreach recipient not found" });
      return;
    }

    const orgId = resolveScopedOrgId(req.user!);
    if (
      req.user!.role !== "SUPER_ADMIN" &&
      recipient.campaign.organizationId !== orgId
    ) {
      res.status(403).json({ error: "You do not have access to this recipient" });
      return;
    }

    const updatedRecipient = await prisma.outreachRecipient.update({
      where: { id: recipient.id },
      data: {
        status: "REPLIED",
        replyText: parsed.data.replyText.trim(),
        repliedAt: new Date(),
      },
    });

    const repliedCount = await prisma.outreachRecipient.count({
      where: {
        campaignId: recipient.campaignId,
        status: "REPLIED",
      },
    });

    await prisma.outreachCampaign.update({
      where: { id: recipient.campaignId },
      data: { repliedCount },
    });

    res.status(200).json({
      recipient: updatedRecipient,
      repliedCount,
    });
  } catch (err) {
    handleRouteError(res, err, "outreach/record-reply");
  }
});

export default router;
