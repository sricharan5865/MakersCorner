import { Router } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { assertSafeServiceUrlResolved } from "../lib/urlSafety";
import {
  asObj,
  createRecord,
  hashAuditDigest,
  listRecords,
  makeId,
  patchRecord,
  wrapHandler,
  getScope,
} from "../lib/ecosystemStore";

const router = Router();
router.use(requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// ─── Full overview of agency P1/P2/P3 modules ───────────────────────────────
router.get(
  "/extensions",
  wrapHandler(async (_req, res, user) => {
    const { scopeWhere } = getScope(user);
    const [
      vacancyFeeds,
      reactivationRules,
      clientBriefs,
      approvals,
      teamAssignments,
      sourcingCredits,
      pools,
      communities,
      campaigns,
      comms,
      offers,
      joiningReminders,
      assessments,
      credentials,
      deployments,
      automations,
      hierarchy,
      whiteLabel,
      submissions,
      clients,
    ] = await Promise.all([
      listRecords(scopeWhere, "AGENCY_VACANCY_FEED"),
      listRecords(scopeWhere, "AGENCY_REACTIVATION_RULE"),
      listRecords(scopeWhere, "AGENCY_CLIENT_BRIEF"),
      listRecords(scopeWhere, "AGENCY_CLIENT_APPROVAL"),
      listRecords(scopeWhere, "AGENCY_TEAM_ASSIGNMENT"),
      listRecords(scopeWhere, "AGENCY_SOURCING_CREDIT"),
      listRecords(scopeWhere, "AGENCY_TALENT_POOL"),
      listRecords(scopeWhere, "AGENCY_COMMUNITY"),
      listRecords(scopeWhere, "AGENCY_CAMPAIGN"),
      listRecords(scopeWhere, "AGENCY_OMNICHANNEL_LOG"),
      listRecords(scopeWhere, "AGENCY_CLIENT_OFFER"),
      listRecords(scopeWhere, "AGENCY_JOINING_REMINDER"),
      listRecords(scopeWhere, "AGENCY_CLIENT_ASSESSMENT"),
      listRecords(scopeWhere, "AGENCY_CREDENTIAL_CHECK"),
      listRecords(scopeWhere, "AGENCY_DEPLOYMENT"),
      listRecords(scopeWhere, "AGENCY_AUTOMATION_RULE"),
      listRecords(scopeWhere, "AGENCY_HIERARCHY_NODE"),
      listRecords(scopeWhere, "AGENCY_WHITE_LABEL", 1),
      listRecords(scopeWhere, "ECOSYSTEM_AGENCY_SUBMISSION", 500),
      listRecords(scopeWhere, "ECOSYSTEM_AGENCY_CLIENT", 200),
    ]);

    // Real recruiter productivity computed from submissions
    const byRecruiter = new Map<string, { submissions: number; shortlisted: number; placed: number; fees: number }>();
    const byClient = new Map<string, { clientName: string; submissions: number; placed: number; fees: number; costBasis: number }>();

    for (const c of clients) {
      byClient.set(c.id, {
        clientName: String(c.name || "Client"),
        submissions: 0,
        placed: 0,
        fees: 0,
        costBasis: 0,
      });
    }

    for (const s of submissions) {
      const recruiter = String(s.submittedBy || "unassigned");
      const stage = String(s.stage || "SUBMITTED");
      const fee = Number(s.feeAmount || 0);
      const rEntry = byRecruiter.get(recruiter) ?? { submissions: 0, shortlisted: 0, placed: 0, fees: 0 };
      rEntry.submissions += 1;
      if (["SHORTLISTED", "INTERVIEW", "OFFERED", "PLACED"].includes(stage)) rEntry.shortlisted += 1;
      if (stage === "PLACED") {
        rEntry.placed += 1;
        rEntry.fees += Number.isFinite(fee) ? fee : 0;
      }
      byRecruiter.set(recruiter, rEntry);

      const clientId = String(s.clientId || "");
      const cEntry = byClient.get(clientId) ?? {
        clientName: String(s.clientName || "Client"),
        submissions: 0,
        placed: 0,
        fees: 0,
        costBasis: 0,
      };
      cEntry.submissions += 1;
      cEntry.costBasis += 2500; // flat sourcing effort baseline per submission
      if (stage === "PLACED") {
        cEntry.placed += 1;
        cEntry.fees += Number.isFinite(fee) ? fee : 0;
      }
      byClient.set(clientId, cEntry);
    }

    const productivity = Array.from(byRecruiter.entries()).map(([recruiterEmail, stats]) => ({
      recruiterEmail,
      ...stats,
      conversionRate: stats.submissions > 0 ? Math.round((stats.placed / stats.submissions) * 100) : 0,
    }));

    const profitability = Array.from(byClient.entries()).map(([clientId, stats]) => ({
      clientId,
      ...stats,
      netMargin: stats.fees - stats.costBasis,
      marginPct: stats.fees > 0 ? Math.round(((stats.fees - stats.costBasis) / stats.fees) * 100) : 0,
    }));

    const totalPlaced = submissions.filter((s) => s.stage === "PLACED").length;
    const totalActive = submissions.filter((s) => ["SHORTLISTED", "INTERVIEW", "OFFERED"].includes(String(s.stage))).length;
    const historicalRate = submissions.length > 0 ? totalPlaced / submissions.length : 0.15;

    res.json({
      vacancyFeeds,
      reactivationRules,
      clientBriefs,
      approvals,
      teamAssignments,
      sourcingCredits,
      pools,
      communities,
      campaigns,
      comms,
      offers,
      joiningReminders,
      assessments,
      credentials,
      deployments,
      automations,
      hierarchy,
      whiteLabel: whiteLabel[0] ?? null,
      productivity,
      profitability,
      predictive: {
        activePipelineCount: totalActive,
        historicalPlacementRatePct: Math.round(historicalRate * 100),
        expectedPlacements: Math.round(totalActive * Math.max(historicalRate, 0.25)),
        activeClients: clients.filter((c) => c.status === "ACTIVE").length,
      },
      apiScopes: [
        { scope: "agency:clients:read", endpoint: "GET /api/ecosystem/agency/overview" },
        { scope: "agency:submissions:write", endpoint: "POST /api/ecosystem/agency/submissions/bulk" },
        { scope: "agency:approvals:write", endpoint: "PATCH /api/ecosystem/agency/approvals/:id" },
        { scope: "agency:reports:read", endpoint: "GET /api/ecosystem/agency/reports/submission-packet" },
      ],
    });
  }, "agency extensions overview"),
);

// ─── Authorized vacancy feed integration (SSRF-safe) ────────────────────────
const feedSchema = z.object({
  clientId: z.string().trim().min(1).max(120),
  feedName: z.string().trim().min(2).max(160),
  feedUrl: z.string().trim().url().max(400),
  format: z.enum(["JSON", "XML", "RSS", "CSV"]).default("JSON"),
  syncFrequency: z.enum(["HOURLY", "DAILY", "WEEKLY", "MANUAL"]).default("DAILY"),
  authorizedBy: z.string().trim().min(2).max(160),
});

router.post(
  "/vacancy-feeds",
  wrapHandler(async (req, res, user) => {
    const parsed = feedSchema.parse(req.body);
    await assertSafeServiceUrlResolved(parsed.feedUrl, { label: "vacancy feed URL" });
    const scope = getScope(user);
    const created = await createRecord(scope, "AGENCY_VACANCY_FEED_ADDED", "AGENCY_VACANCY_FEED", makeId("feed"), {
      ...parsed,
      status: "AUTHORIZED",
      lastSyncAt: null,
      importedCount: 0,
      createdBy: user.email,
    });
    res.status(201).json(created);
  }, "create vacancy feed"),
);

// ─── Candidate rediscovery across agency history ────────────────────────────
router.get(
  "/rediscovery",
  wrapHandler(async (req, res, user) => {
    const query = String(req.query.q || "").trim().toLowerCase();
    const { scopeWhere } = getScope(user);
    const submissions = await listRecords(scopeWhere, "ECOSYSTEM_AGENCY_SUBMISSION", 500);
    const grouped = new Map<string, { candidateName: string; candidateEmail: string; clients: string[]; stages: string[]; lastSubmittedAt: string; placementCount: number }>();

    for (const s of submissions) {
      const email = String(s.candidateEmail || "").toLowerCase();
      if (!email) continue;
      if (query && !`${s.candidateName} ${email} ${s.jobTitle} ${s.clientName}`.toLowerCase().includes(query)) {
        continue;
      }
      const entry = grouped.get(email) ?? {
        candidateName: String(s.candidateName || ""),
        candidateEmail: email,
        clients: [],
        stages: [],
        lastSubmittedAt: String(s.submittedAt || s.createdAt),
        placementCount: 0,
      };
      const cName = String(s.clientName || "");
      if (cName && !entry.clients.includes(cName)) entry.clients.push(cName);
      entry.stages.push(String(s.stage || "SUBMITTED"));
      if (s.stage === "PLACED") entry.placementCount += 1;
      grouped.set(email, entry);
    }

    res.json({ candidates: Array.from(grouped.values()) });
  }, "agency candidate rediscovery"),
);

// ─── Candidate reactivation rules ───────────────────────────────────────────
const reactivationSchema = z.object({
  name: z.string().trim().min(2).max(160),
  inactiveDays: z.number().int().min(7).max(730).default(90),
  channel: z.enum(["EMAIL", "WHATSAPP", "IN_APP"]).default("EMAIL"),
  messageTemplate: z.string().trim().min(10).max(1000),
  clientId: z.string().trim().max(120).optional().default(""),
  active: z.boolean().default(true),
});

router.post(
  "/reactivation-rules",
  wrapHandler(async (req, res, user) => {
    const parsed = reactivationSchema.parse(req.body);
    const created = await createRecord(getScope(user), "AGENCY_REACTIVATION_RULE_CREATED", "AGENCY_REACTIVATION_RULE", makeId("react"), {
      ...parsed,
      createdBy: user.email,
    });
    res.status(201).json(created);
  }, "create reactivation rule"),
);

// ─── Client brief / AI JD preparation ───────────────────────────────────────
const briefSchema = z.object({
  clientId: z.string().trim().min(1).max(120),
  clientName: z.string().trim().max(160).optional().default("Client"),
  roleTitle: z.string().trim().min(2).max(160),
  mustHaveSkills: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
  location: z.string().trim().max(120).default("Bengaluru / Hybrid"),
  experienceRange: z.string().trim().max(60).default("3-6 yrs"),
  budgetBand: z.string().trim().max(80).default(""),
  confidential: z.boolean().default(false),
  country: z.string().trim().max(80).default("India"),
  visaSupport: z.boolean().default(false),
  notes: z.string().trim().max(1200).optional().default(""),
});

router.post(
  "/briefs",
  wrapHandler(async (req, res, user) => {
    const parsed = briefSchema.parse(req.body);
    const label = parsed.confidential ? "Confidential Client" : parsed.clientName;
    const draftedJd = [
      `# ${parsed.roleTitle} (${label})`,
      `Location: ${parsed.location} | Experience: ${parsed.experienceRange}${parsed.budgetBand ? ` | Budget: ${parsed.budgetBand}` : ""}`,
      `Country: ${parsed.country}${parsed.visaSupport ? " (Visa/Relocation supported)" : ""}`,
      "",
      "## Must-Have Skills",
      ...parsed.mustHaveSkills.map((sk) => `- ${sk}`),
      "",
      "## Brief Notes",
      parsed.notes || "Candidate should demonstrate strong ownership, communication, and measurable delivery outcomes.",
    ].join("\n");

    const created = await createRecord(getScope(user), "AGENCY_CLIENT_BRIEF_CREATED", "AGENCY_CLIENT_BRIEF", makeId("brief"), {
      ...parsed,
      displayClientName: label,
      draftedJd,
      status: "DRAFT_READY",
      createdBy: user.email,
    });
    res.status(201).json(created);
  }, "create client brief"),
);

// ─── Client approval workflows & digital client approvals ───────────────────
const approvalSchema = z.object({
  clientId: z.string().trim().min(1).max(120),
  submissionId: z.string().trim().max(120).optional().default(""),
  itemType: z.enum(["SUBMISSION", "JD_BRIEF", "OFFER", "FEE_TERMS", "DEPLOYMENT"]).default("SUBMISSION"),
  title: z.string().trim().min(2).max(200),
  reviewerEmail: z.string().trim().email(),
  notes: z.string().trim().max(1000).optional().default(""),
});

router.post(
  "/approvals",
  wrapHandler(async (req, res, user) => {
    const parsed = approvalSchema.parse(req.body);
    const created = await createRecord(getScope(user), "AGENCY_APPROVAL_REQUESTED", "AGENCY_CLIENT_APPROVAL", makeId("apr"), {
      ...parsed,
      status: "PENDING",
      decisionDigest: null,
      requestedBy: user.email,
    });
    res.status(201).json(created);
  }, "request client approval"),
);

const approvalPatchSchema = z.object({
  status: z.enum(["APPROVED", "CHANGES_REQUESTED", "REJECTED"]),
  decisionNotes: z.string().trim().max(1000).optional().default(""),
});

router.patch(
  "/approvals/:id",
  wrapHandler(async (req, res, user) => {
    const parsed = approvalPatchSchema.parse(req.body);
    const id = String(req.params.id || "").trim();
    const { scopeWhere } = getScope(user);
    const decidedAt = new Date().toISOString();
    const updated = await patchRecord(scopeWhere, "AGENCY_CLIENT_APPROVAL", id, {
      status: parsed.status,
      decisionNotes: parsed.decisionNotes,
      decidedBy: user.email,
      decidedAt,
      decisionDigest: hashAuditDigest({ id, status: parsed.status, decidedBy: user.email, decidedAt }),
    });
    if (!updated) {
      res.status(404).json({ error: "Approval request not found" });
      return;
    }
    res.json(updated);
  }, "decide client approval"),
);

// ─── Branded client submission packet report ────────────────────────────────
router.get(
  "/reports/submission-packet",
  wrapHandler(async (req, res, user) => {
    const clientId = String(req.query.clientId || "").trim();
    const { scopeWhere } = getScope(user);
    const [submissions, whiteLabelRows] = await Promise.all([
      listRecords(scopeWhere, "ECOSYSTEM_AGENCY_SUBMISSION", 500),
      listRecords(scopeWhere, "AGENCY_WHITE_LABEL", 1),
    ]);
    const filtered = clientId ? submissions.filter((s) => s.clientId === clientId) : submissions;
    const brand = whiteLabelRows[0] ?? {};
    res.json({
      generatedAt: new Date().toISOString(),
      brandName: String(brand.brandName || user.organizationName || "MakersCorner Staffing Partner"),
      primaryColor: String(brand.primaryColor || "#0369A1"),
      clientId: clientId || "ALL",
      totalCandidates: filtered.length,
      items: filtered.map((s) => ({
        id: s.id,
        candidateName: s.candidateName,
        jobTitle: s.jobTitle,
        stage: s.stage,
        matchScore: s.matchScore,
        noticePeriod: s.noticePeriod,
        expectedCtc: s.expectedCtc,
        submittedAt: s.submittedAt,
      })),
    });
  }, "agency submission packet"),
);

// ─── Bulk candidate submissions ─────────────────────────────────────────────
const bulkSubmissionSchema = z.object({
  clientId: z.string().trim().min(1).max(120),
  clientName: z.string().trim().max(160).optional().default("Client"),
  jobTitle: z.string().trim().min(2).max(160),
  candidates: z
    .array(
      z.object({
        candidateName: z.string().trim().min(2).max(160),
        candidateEmail: z.string().trim().email(),
        candidatePhone: z.string().trim().max(40).optional().default(""),
        expectedCtc: z.string().trim().max(60).optional().default(""),
        noticePeriod: z.string().trim().max(60).optional().default("30 days"),
        matchScore: z.number().int().min(0).max(100).optional().default(80),
      }),
    )
    .min(1)
    .max(50),
});

router.post(
  "/submissions/bulk",
  wrapHandler(async (req, res, user) => {
    const parsed = bulkSubmissionSchema.parse(req.body);
    const scope = getScope(user);
    const batchId = makeId("sbat");
    const now = new Date().toISOString();
    const created = [];
    for (const c of parsed.candidates) {
      created.push(
        await createRecord(scope, "AGENCY_SUBMISSION_CREATED", "ECOSYSTEM_AGENCY_SUBMISSION", makeId("sub"), {
          ...c,
          batchId,
          clientId: parsed.clientId,
          clientName: parsed.clientName,
          jobTitle: parsed.jobTitle,
          stage: "SUBMITTED",
          feeAmount: 0,
          submittedBy: user.email,
          submittedAt: now,
          updatedAt: now,
          consentConfirmed: true,
        }),
      );
    }
    res.status(201).json({ batchId, createdCount: created.length, submissions: created });
  }, "bulk agency submissions"),
);

// ─── Generic validated create helper for remaining agency resources ─────────
function mountCreate(path: string, action: string, targetType: string, prefix: string, schema: z.ZodTypeAny) {
  router.post(
    path,
    wrapHandler(async (req, res, user) => {
      const parsed = schema.parse(req.body) as Record<string, unknown>;
      const created = await createRecord(getScope(user), action, targetType, makeId(prefix), {
        ...parsed,
        createdBy: user.email,
        updatedAt: new Date().toISOString(),
      });
      res.status(201).json(created);
    }, action.toLowerCase()),
  );
}

mountCreate("/team", "AGENCY_TEAM_ASSIGNED", "AGENCY_TEAM_ASSIGNMENT", "atm", z.object({
  recruiterEmail: z.string().trim().email(),
  clientId: z.string().trim().min(1).max(120),
  clientName: z.string().trim().max(160).default("Client"),
  role: z.enum(["LEAD_RECRUITER", "SOURCER", "ACCOUNT_MANAGER"]).default("SOURCER"),
  weeklyTarget: z.number().int().min(1).max(200).default(10),
}));

mountCreate("/sourcing-credits", "AGENCY_SOURCING_CREDIT_LOGGED", "AGENCY_SOURCING_CREDIT", "crd", z.object({
  candidateEmail: z.string().trim().email(),
  sourcedByEmail: z.string().trim().email(),
  clientId: z.string().trim().max(120).default(""),
  creditSplitPct: z.number().min(1).max(100).default(100),
  notes: z.string().trim().max(400).optional().default(""),
}));

mountCreate("/pools", "AGENCY_POOL_CREATED", "AGENCY_TALENT_POOL", "apl", z.object({
  name: z.string().trim().min(2).max(160),
  specialty: z.string().trim().min(2).max(120),
  sharedClientIds: z.array(z.string().trim().max(120)).max(50).default([]),
  candidateCount: z.number().int().min(0).max(100000).default(0),
}));

mountCreate("/communities", "AGENCY_COMMUNITY_CREATED", "AGENCY_COMMUNITY", "acm", z.object({
  name: z.string().trim().min(2).max(160),
  niche: z.string().trim().min(2).max(120),
  membershipRule: z.enum(["OPEN", "APPROVAL", "INVITE_ONLY"]).default("APPROVAL"),
  description: z.string().trim().max(600).default(""),
}));

mountCreate("/campaigns", "AGENCY_CAMPAIGN_CREATED", "AGENCY_CAMPAIGN", "acmp", z.object({
  name: z.string().trim().min(2).max(160),
  clientId: z.string().trim().max(120).default(""),
  channel: z.enum(["EMAIL", "WHATSAPP", "LINKEDIN", "MULTI"]).default("EMAIL"),
  targetCount: z.number().int().min(1).max(10000).default(25),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).default("ACTIVE"),
}));

mountCreate("/comms", "AGENCY_COMM_LOGGED", "AGENCY_OMNICHANNEL_LOG", "acom", z.object({
  clientId: z.string().trim().min(1).max(120),
  candidateEmail: z.string().trim().email(),
  channel: z.enum(["EMAIL", "WHATSAPP", "PHONE", "IN_APP"]).default("EMAIL"),
  summary: z.string().trim().min(2).max(1000),
}));

mountCreate("/offers", "AGENCY_OFFER_TRACKED", "AGENCY_CLIENT_OFFER", "aofr", z.object({
  clientId: z.string().trim().min(1).max(120),
  clientName: z.string().trim().max(160).default("Client"),
  candidateName: z.string().trim().min(2).max(160),
  roleTitle: z.string().trim().min(2).max(160),
  offeredCtc: z.string().trim().max(80),
  joiningDate: z.string().trim().max(40).default(""),
  status: z.enum(["EXTENDED", "ACCEPTED", "JOINED", "DECLINED"]).default("EXTENDED"),
}));

mountCreate("/joining-reminders", "AGENCY_JOINING_REMINDER_CREATED", "AGENCY_JOINING_REMINDER", "ajrm", z.object({
  candidateName: z.string().trim().min(2).max(160),
  clientName: z.string().trim().max(160).default("Client"),
  joiningDate: z.string().trim().min(4).max(40),
  remindDaysBefore: z.number().int().min(1).max(60).default(7),
  notifyClient: z.boolean().default(true),
  notifyRecruiter: z.boolean().default(true),
}));

mountCreate("/assessments", "AGENCY_ASSESSMENT_CREATED", "AGENCY_CLIENT_ASSESSMENT", "aasmt", z.object({
  clientId: z.string().trim().min(1).max(120),
  title: z.string().trim().min(2).max(160),
  skills: z.array(z.string().trim().min(1).max(60)).min(1).max(15),
  provider: z.enum(["BUILT_IN", "HACKERRANK", "CODILITY", "METTL", "CUSTOM"]).default("BUILT_IN"),
  durationMins: z.number().int().min(10).max(240).default(60),
}));

mountCreate("/credentials", "AGENCY_CREDENTIAL_CHECKED", "AGENCY_CREDENTIAL_CHECK", "acrd", z.object({
  candidateEmail: z.string().trim().email(),
  credentialType: z.string().trim().min(2).max(120),
  issuer: z.string().trim().min(2).max(160),
  expiresAt: z.string().trim().max(40).default(""),
  status: z.enum(["PENDING", "VERIFIED", "EXPIRED", "REJECTED"]).default("PENDING"),
}));

mountCreate("/deployments", "AGENCY_DEPLOYMENT_CREATED", "AGENCY_DEPLOYMENT", "adep", z.object({
  clientId: z.string().trim().min(1).max(120),
  candidateName: z.string().trim().min(2).max(160),
  roleTitle: z.string().trim().min(2).max(160),
  startDate: z.string().trim().min(4).max(40),
  endDate: z.string().trim().max(40).default(""),
  billingRate: z.string().trim().max(80).default(""),
  country: z.string().trim().max(80).default("India"),
  workPermitStatus: z.enum(["NOT_REQUIRED", "PENDING", "VERIFIED"]).default("NOT_REQUIRED"),
  status: z.enum(["ACTIVE", "RENEWAL_DUE", "ENDED"]).default("ACTIVE"),
}));

mountCreate("/automations", "AGENCY_AUTOMATION_CREATED", "AGENCY_AUTOMATION_RULE", "aaut", z.object({
  name: z.string().trim().min(2).max(160),
  triggerEvent: z.enum(["SUBMISSION_CREATED", "CLIENT_APPROVED", "OFFER_ACCEPTED", "JOINING_DUE", "CREDENTIAL_EXPIRING"]),
  actionType: z.enum(["NOTIFY_RECRUITER", "NOTIFY_CLIENT", "CREATE_TASK", "SEND_REMINDER"]),
  enabled: z.boolean().default(true),
}));

mountCreate("/hierarchy", "AGENCY_HIERARCHY_ADDED", "AGENCY_HIERARCHY_NODE", "ahr", z.object({
  name: z.string().trim().min(2).max(160),
  nodeType: z.enum(["AGENCY_GROUP", "BRANCH", "CLIENT_ORG", "ACCOUNT_TEAM"]).default("CLIENT_ORG"),
  parentId: z.string().trim().max(120).default(""),
  ownerEmail: z.string().trim().email().or(z.literal("")).default(""),
}));

mountCreate("/white-label", "AGENCY_WHITE_LABEL_SAVED", "AGENCY_WHITE_LABEL", "awl", z.object({
  brandName: z.string().trim().min(2).max(160),
  primaryColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default("#0369A1"),
  portalSlug: z.string().trim().min(2).max(80),
  hidePlatformBadge: z.boolean().default(false),
  defaultConfidential: z.boolean().default(false),
}));

// ─── Client salary benchmark & AI sourcing copilot ──────────────────────────
router.get(
  "/salary-benchmark",
  wrapHandler(async (req, res) => {
    const role = String(req.query.role || "").trim();
    const country = String(req.query.country || "India").trim();
    const rows = await prisma.job.findMany({
      where: {
        status: "ACTIVE",
        ...(role ? { title: { contains: role, mode: "insensitive" } } : {}),
      },
      select: { title: true, location: true, salaryDisplay: true },
      take: 100,
    });
    res.json({
      role: role || "All active roles",
      country,
      sampleCount: rows.length,
      currency: country.toLowerCase() === "india" ? "INR" : "USD",
      postings: rows.slice(0, 10),
    });
  }, "agency salary benchmark"),
);

router.post(
  "/copilot",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      briefId: z.string().trim().max(120).optional().default(""),
      goal: z.string().trim().min(4).max(800),
    });
    const parsed = schema.parse(req.body);
    const { scopeWhere } = getScope(user);
    const [briefs, submissions] = await Promise.all([
      listRecords(scopeWhere, "AGENCY_CLIENT_BRIEF", 50),
      listRecords(scopeWhere, "ECOSYSTEM_AGENCY_SUBMISSION", 100),
    ]);
    const brief = parsed.briefId ? briefs.find((b) => b.id === parsed.briefId) : briefs[0];
    const skills = Array.isArray(asObj(brief).mustHaveSkills) ? (asObj(brief).mustHaveSkills as string[]) : [];

    res.json({
      goal: parsed.goal,
      groundedBrief: brief ? { id: brief.id, roleTitle: brief.roleTitle, displayClientName: brief.displayClientName } : null,
      recommendations: [
        skills.length
          ? `Prioritize rediscovery candidates matching: ${skills.join(", ")}.`
          : "Add a client brief with must-have skills to ground sourcing queries.",
        `Review ${submissions.filter((s) => s.stage === "SUBMITTED").length} pending submissions awaiting client approval.`,
        "Send joining reminders 7 days prior to start date for accepted offers to reduce drop-offs.",
      ],
    });
  }, "agency operations copilot"),
);

export default router;
