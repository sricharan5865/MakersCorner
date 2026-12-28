import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError, resolveActorId } from "../lib/routeHelpers";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import { requireAuth, requireRole } from "../middleware/auth";
import { createRateLimiter } from "../middleware/rateLimit";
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
  jobId: z.string().min(1).max(100).optional(),
  targetSegment: z.enum(TARGET_SEGMENTS).default("ALL"),
  skills: z.array(z.string().max(80)).max(50).optional(),
  city: z.string().max(120).optional(),
  minScore: z.number().min(0).max(100).optional(),
});

const createCampaignSchema = z.object({
  name: z.string().min(1, "Campaign name is required").max(160),
  jobId: z.string().min(1).max(100).optional(),
  targetSegment: z.enum(TARGET_SEGMENTS).default("ALL"),
  filters: z
    .object({
      skills: z.array(z.string().max(80)).max(50).optional(),
      city: z.string().max(120).optional(),
      minScore: z.number().min(0).max(100).optional(),
    })
    .optional(),
  subject: z.string().min(1, "Email subject is required").max(300),
  body: z.string().min(1, "Email body is required").max(15000),
  candidateIds: z.array(z.string().min(1).max(100)).max(500).optional(),
  organizationId: z.string().min(1).max(100).optional(),
});

// S-010: Dedicated per-user/org rate limiter for campaign creation.
const campaignRateLimiter = createRateLimiter({
  windowMs: 60 * 60_000,
  max: 20,
  message: "Too many outreach campaigns created. Please wait before launching another.",
  keyGenerator: (req) => `outreach:${req.user?.organizationId || "global"}:${req.user?.id || req.ip}`,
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
  const requestedCityFilter = params.city?.trim() || "";
  const isDbFilteredSegment =
    (!params.candidateIds || params.candidateIds.length === 0) &&
    params.targetSegment === "SKILL_FILTER" &&
    Boolean(requestedCityFilter);
  const isImmediateSegment =
    (!params.candidateIds || params.candidateIds.length === 0) &&
    params.targetSegment === "IMMEDIATE_JOINERS";
  const needsInMemoryFilter =
    (!params.candidateIds || params.candidateIds.length === 0) &&
    (params.targetSegment === "TOP_MATCH" || params.targetSegment === "SKILL_FILTER");

  const profiles = await prisma.candidateProfile.findMany({
    where: {
      AND: [
        { user: { isActive: true } },
        ...(scope ? [scope] : []),
        ...(params.candidateIds && params.candidateIds.length > 0
          ? [{ id: { in: params.candidateIds } }]
          : []),
        ...(isDbFilteredSegment
          ? [{ city: { contains: requestedCityFilter, mode: "insensitive" as const } }]
          : []),
        ...(isImmediateSegment
          ? [
              {
                OR: [
                  { noticePeriodDays: { lte: 15 } },
                  { noticePeriod: { contains: "immediate", mode: "insensitive" as const } },
                  { noticePeriod: { contains: "15", mode: "insensitive" as const } },
                ],
              },
            ]
          : []),
      ],
    },
    include: {
      user: { select: { fullName: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
    take: needsInMemoryFilter ? MAX_CAMPAIGN_RECIPIENTS * 4 : MAX_CAMPAIGN_RECIPIENTS,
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
    candidates: filtered.slice(0, MAX_CAMPAIGN_RECIPIENTS),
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

  try {
    for (const candidate of params.candidates) {
      try {
        // Idempotency: skip if a recipient row already exists for this campaign.
        const alreadyProcessed = await prisma.outreachRecipient.findFirst({
          where: {
            campaignId: params.campaignId,
            OR: [
              { candidateId: candidate.id },
              { candidateEmail: { equals: candidate.email, mode: "insensitive" } },
            ],
          },
          select: { id: true, status: true },
        });
        if (alreadyProcessed) {
          if (alreadyProcessed.status === "SENT" || alreadyProcessed.status === "REPLIED" || alreadyProcessed.status === "ACCEPTED" || alreadyProcessed.status === "DECLINED") {
            sentCount += 1;
          } else if (alreadyProcessed.status === "FAILED") {
            failedCount += 1;
          }
          continue;
        }

        const personalizedSubject = params.subject
          .trim()
          .replace(/\{\{candidateName\}\}/g, () => candidate.fullName)
          .replace(/\{\{jobTitle\}\}/g, () => params.jobTitle);

        const personalizedBodyBase = params.body
          .trim()
          .replace(/\{\{candidateName\}\}/g, () => candidate.fullName)
          .replace(/\{\{jobTitle\}\}/g, () => params.jobTitle);

        const footerLines = [
          "",
          "---",
          ...(applyLink ? [`Apply directly for this role: ${applyLink}`] : []),
          'You are receiving this because your profile is in our talent network. Reply "unsubscribe" and we will not contact you again.',
          `Campaign Ref: [MC-REF:${params.campaignId}]`,
        ];

        // Consent: never mail a candidate who opted out of an earlier campaign in this org (by ID or email).
        const optedOut = await prisma.outreachRecipient.findFirst({
          where: {
            status: "UNSUBSCRIBED",
            campaign: { organizationId: params.orgId },
            OR: [
              { candidateId: candidate.id },
              { candidateEmail: { equals: candidate.email, mode: "insensitive" } },
            ],
          },
          select: { id: true },
        });
        if (optedOut) continue;

        // S-009: Enforce discoverability, blocked companies, and allowEmailOutreach for every recipient.
        const [profilePrivacy, orgRow] = await Promise.all([
          prisma.candidateProfile.findUnique({
            where: { id: candidate.id },
            select: { privacyJson: true },
          }),
          prisma.organization.findUnique({
            where: { id: params.orgId },
            select: { name: true },
          }),
        ]);
        if (
          !isCandidateDiscoverableToOrg(profilePrivacy?.privacyJson, orgRow?.name, {
            requireDirectView: true,
          })
        ) {
          continue;
        }
        const dpdpConsents =
          profilePrivacy?.privacyJson && typeof profilePrivacy.privacyJson === "object"
            ? (profilePrivacy.privacyJson as { dpdpConsents?: { allowEmailOutreach?: boolean } })
                .dpdpConsents
            : undefined;
        if (dpdpConsents?.allowEmailOutreach === false) {
          continue;
        }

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
      } catch (recipientErr) {
        failedCount += 1;
        console.error(
          `[outreach/deliver-campaign] recipient failed for ${candidate.id}:`,
          recipientErr,
        );
        try {
          await prisma.outreachRecipient.create({
            data: {
              campaignId: params.campaignId,
              candidateId: candidate.id,
              candidateName: candidate.fullName,
              candidateEmail: candidate.email,
              status: "FAILED",
              error:
                recipientErr instanceof Error
                  ? recipientErr.message.slice(0, 500)
                  : "Failed to send email",
            },
          });
        } catch (recordErr) {
          console.error("[outreach/deliver-campaign] failed to record failure:", recordErr);
        }
      }
    }
  } finally {
    await prisma.outreachCampaign
      .update({
        where: { id: params.campaignId },
        data: { sentCount, failedCount },
      })
      .catch((updateErr) => {
        console.error("[outreach/deliver-campaign] failed to persist counts:", updateErr);
      });
  }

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
    const requestedOrgId =
      typeof req.body?.organizationId === "string" ? req.body.organizationId : undefined;
    const orgId = resolveScopedOrgId(req.user!, requestedOrgId);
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
router.post("/campaigns", campaignRateLimiter, async (req: Request, res: Response) => {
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
    // S-008: Report true queued count and whether the segment was capped.
    const cappedCandidates = candidates.slice(0, MAX_CAMPAIGN_RECIPIENTS);
    const truncated = candidates.length > MAX_CAMPAIGN_RECIPIENTS;
    void deliverCampaign({
      campaignId: campaign.id,
      orgId,
      jobId: data.jobId ?? null,
      jobTitle: matchResult.jobTitle || "",
      subject: data.subject,
      body: data.body,
      candidates: cappedCandidates,
      actorId,
    }).catch((deliveryError) => {
      console.error("[outreach/deliver-campaign] delivery failed", deliveryError);
    });

    res.status(202).json({
      campaign,
      queued: cappedCandidates.length,
      totalMatched: candidates.length,
      truncated,
      message: truncated
        ? `Campaign created. First ${cappedCandidates.length} of ${candidates.length} recipients queued for background delivery.`
        : "Campaign created. Emails are being sent in the background.",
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

    const requestedOrgId =
      typeof req.body?.organizationId === "string" ? req.body.organizationId : undefined;
    const orgId = resolveScopedOrgId(req.user!, requestedOrgId);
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

    const emailsBySender = new Map<string, (typeof sourcedEmails)>();
    for (const se of sourcedEmails) {
      const key = se.fromEmail.trim().toLowerCase();
      const bucket = emailsBySender.get(key);
      if (bucket) {
        bucket.push(se);
      } else {
        emailsBySender.set(key, [se]);
      }
    }

    const refToken = `[MC-REF:${campaign.id}]`;
    const unsubscribeRegex = /\b(unsubscribe|opt[\s-]?out|remove me|stop emailing)\b/i;

    const recipientUpdates: Array<{
      id: string;
      status: "UNSUBSCRIBED" | "REPLIED";
      replyText: string;
      repliedAt: Date;
    }> = [];
    let newlySynced = 0;

    for (const recipient of campaign.recipients) {
      const senderEmails = emailsBySender.get(recipient.candidateEmail.trim().toLowerCase());
      if (!senderEmails || senderEmails.length === 0) continue;

      const sentAtMs = recipient.sentAt ? recipient.sentAt.getTime() : 0;
      const eligibleEmails = senderEmails.filter(
        (se) =>
          !isAutoReplySender(se.fromEmail, se.subject) &&
          se.receivedAt.getTime() >= sentAtMs,
      );
      if (eligibleEmails.length === 0) continue;

      // Prefer emails that correlate directly to this campaign's [MC-REF:...] token.
      const correlated = eligibleEmails.filter((se) => {
        const hay = `${se.subject || ""}\n${se.bodySnippet || ""}`;
        return hay.includes(refToken);
      });
      const candidateEmails = correlated.length > 0 ? correlated : eligibleEmails;

      const unsubMatch = candidateEmails.find((se) => {
        const text = `${se.subject || ""}\n${se.bodySnippet || ""}`;
        return unsubscribeRegex.test(text);
      });
      if (unsubMatch && recipient.status !== "UNSUBSCRIBED") {
        recipientUpdates.push({
          id: recipient.id,
          status: "UNSUBSCRIBED",
          replyText: unsubMatch.subject,
          repliedAt: unsubMatch.receivedAt,
        });
        continue;
      }

      const matched = candidateEmails[0];
      if (
        recipient.status !== "REPLIED" &&
        recipient.status !== "ACCEPTED" &&
        recipient.status !== "DECLINED" &&
        recipient.status !== "UNSUBSCRIBED"
      ) {
        recipientUpdates.push({
          id: recipient.id,
          status: "REPLIED",
          replyText: matched.subject,
          repliedAt: matched.receivedAt,
        });
        newlySynced += 1;
      }
    }

    const repliedCount = await prisma.$transaction(async (tx) => {
      for (const update of recipientUpdates) {
        await tx.outreachRecipient.update({
          where: { id: update.id },
          data: {
            status: update.status,
            replyText: update.replyText,
            repliedAt: update.repliedAt,
          },
        });
      }

      const count = await tx.outreachRecipient.count({
        where: {
          campaignId: campaign.id,
          status: { in: ["REPLIED", "ACCEPTED", "DECLINED"] },
        },
      });

      await tx.outreachCampaign.update({
        where: { id: campaign.id },
        data: { repliedCount: count },
      });

      return count;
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

    const requestedOrgId =
      typeof req.body?.organizationId === "string" ? req.body.organizationId : undefined;
    const orgId = resolveScopedOrgId(req.user!, requestedOrgId);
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

    const { updatedRecipient, repliedCount } = await prisma.$transaction(async (tx) => {
      const updated = await tx.outreachRecipient.update({
        where: { id: recipient.id },
        data: {
          status: "REPLIED",
          replyText: parsed.data.replyText.trim(),
          repliedAt: new Date(),
        },
      });

      const count = await tx.outreachRecipient.count({
        where: {
          campaignId: recipient.campaignId,
          status: { in: ["REPLIED", "ACCEPTED", "DECLINED"] },
        },
      });

      await tx.outreachCampaign.update({
        where: { id: recipient.campaignId },
        data: { repliedCount: count },
      });

      return { updatedRecipient: updated, repliedCount: count };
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
