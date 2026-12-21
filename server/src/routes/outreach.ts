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

/**
 * Candidates are a platform-wide pool, but a tenant may only reach the ones it
 * already has a relationship with: candidates it sourced (their user record is
 * attached to the org), applicants to its jobs, its interview candidates and
 * its offer recipients. Without this filter any recruiter could enumerate and
 * email every candidate on the platform by id.
 */
function tenantCandidateScope(orgId: string | null, role: string) {
  if (role === "SUPER_ADMIN") return null;
  if (!orgId) return { id: { in: [] as string[] } };
  return {
    OR: [
      { user: { organizationId: orgId } },
      { applications: { some: { job: { organizationId: orgId } } } },
      { interviews: { some: { organizationId: orgId } } },
      { offers: { some: { organizationId: orgId } } },
    ],
  };
}

const AUTO_REPLY_PATTERN =
  /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)@/i;

function isAutoReplySender(email: string, subject: string): boolean {
  if (AUTO_REPLY_PATTERN.test(email.trim())) return true;
  return /^(undeliverable|delivery status notification|auto(matic)?[- ]reply|out of office)/i.test(
    subject.trim(),
  );
}

const MAX_CAMPAIGN_RECIPIENTS = 500;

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

  const scope = tenantCandidateScope(params.organizationId, params.userRole);
  const profiles = await prisma.candidateProfile.findMany({
    where: {
      AND: [
        { user: { isActive: true } },
        ...(scope ? [scope] : []),
        ...(params.candidateIds && params.candidateIds.length > 0
          ? [{ id: { in: params.candidateIds } }]
          : []),
      ],
    },
    include: {
      user: { select: { fullName: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_CAMPAIGN_RECIPIENTS,
  });

  // Explicit ids are a preview/selection API: fail loudly instead of silently
  // dropping the ids that belong to another tenant.
  if (params.candidateIds && params.candidateIds.length > 0) {
    const visible = new Set(profiles.map((profile) => profile.id));
    const blocked = params.candidateIds.filter((id) => !visible.has(id));
    if (blocked.length > 0) {
      return {
        candidates: [],
        errorStatus: 403,
        errorMessage: "One or more candidates are not available to your organization",
      };
    }
  }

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

async function deliverCampaign(params: {
  campaignId: string;
  orgId: string;
  jobId: string | null;
  jobTitle: string;
  subject: string;
  body: string;
  candidates: CandidateMatchItem[];
  actorId: string | null;
}): Promise<void> {
  const clientOrigin = process.env.CLIENT_ORIGIN?.split(",")[0]?.trim() || "";
  const applyLink = params.jobId ? `${clientOrigin}/apply/${params.jobId}` : "";

  let sentCount = 0;
  let failedCount = 0;

  for (const candidate of params.candidates) {
    const personalizedSubject = params.subject
      .trim()
      .replace(/\{\{candidateName\}\}/g, candidate.fullName)
      .replace(/\{\{jobTitle\}\}/g, params.jobTitle);

    const personalizedBodyBase = params.body
      .trim()
      .replace(/\{\{candidateName\}\}/g, candidate.fullName)
      .replace(/\{\{jobTitle\}\}/g, params.jobTitle);

    const footerLines = [
      "",
      "---",
      ...(applyLink ? [`Apply directly for this role: ${applyLink}`] : []),
      'You are receiving this because your profile is in our talent network. Reply "unsubscribe" and we will not contact you again.',
      `Campaign Ref: [MC-REF:${params.campaignId}]`,
    ];

    // Consent: never mail a candidate who opted out of an earlier campaign.
    const optedOut = await prisma.outreachRecipient.findFirst({
      where: { candidateId: candidate.id, status: "UNSUBSCRIBED" },
      select: { id: true },
    });
    if (optedOut) continue;

    const sendResult = await sendDirectEmail({
      organizationId: params.orgId,
      candidateId: candidate.id,
      toEmail: candidate.email,
      subject: personalizedSubject,
      body: `${personalizedBodyBase}\n${footerLines.join("\n")}`,
      templateKey: "outreach_campaign",
    });

    if (sendResult.ok) sentCount += 1;
    else failedCount += 1;

    await prisma.outreachRecipient.create({
      data: {
        campaignId: params.campaignId,
        candidateId: candidate.id,
        candidateName: candidate.fullName,
        candidateEmail: candidate.email,
        status: sendResult.ok ? "SENT" : "FAILED",
        error: sendResult.ok ? null : sendResult.error || "Failed to send email",
      },
    });
  }

  await prisma.outreachCampaign.update({
    where: { id: params.campaignId },
    data: { sentCount, failedCount },
  });

  await prisma.auditLog.create({
    data: {
      actorId: params.actorId,
      action: "OUTREACH_CAMPAIGN_CREATED",
      targetType: "OutreachCampaign",
      targetId: params.campaignId,
      metadata: {
        organizationId: params.orgId,
        jobId: params.jobId,
        totalRecipients: params.candidates.length,
        sentCount,
        failedCount,
      },
    },
  });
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
          take: 200,
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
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

    const actorId = await resolveActorId(req.user);

    // Sending is queued: a large segment must not hold the HTTP request until
    // every SMTP round-trip completes (the client would time out and retry).
    void deliverCampaign({
      campaignId: campaign.id,
      orgId,
      jobId: data.jobId ?? null,
      jobTitle: matchResult.jobTitle || "",
      subject: data.subject,
      body: data.body,
      candidates: candidates.slice(0, MAX_CAMPAIGN_RECIPIENTS),
      actorId,
    }).catch((deliveryError) => {
      console.error("[outreach/deliver-campaign] delivery failed", deliveryError);
    });

    res.status(202).json({
      campaign,
      queued: candidates.length,
      message: "Campaign created. Emails are being sent in the background.",
    });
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
      where: { organizationId: campaign.organizationId },
      orderBy: { receivedAt: "desc" },
      take: 2000,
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
      if (matched && isAutoReplySender(matched.fromEmail, matched.subject)) {
        continue;
      }
      if (matched && recipient.status !== "REPLIED" && recipient.status !== "UNSUBSCRIBED") {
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

    if (recipient.status === "UNSUBSCRIBED") {
      res.status(409).json({ error: "Recipient has unsubscribed and cannot be marked as replied" });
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
