import { Router } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { assertSafeServiceUrlResolved } from "../lib/urlSafety";
import {
  createRecord,
  getActorScope,
  getScope,
  hashAuditDigest,
  listGlobalRecords,
  listRecords,
  makeId,
  patchRecord,
  wrapHandler,
} from "../lib/ecosystemStore";

const optionalHttpUrl = z
  .string()
  .trim()
  .max(300)
  .default("")
  .refine(
    (value) => {
      if (!value) return true;
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "URL must be empty or use http/https" },
  );

const router = Router();
router.use(requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const EMPLOYER_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "INTERVIEWER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
] as const;

// ═══════════════════════════════════════════════════════════════════════════
// A. CANDIDATE P1/P2/P3 ENDPOINTS  (/api/platform-ops/candidate/*)
// ═══════════════════════════════════════════════════════════════════════════

router.get(
  "/candidate/extras",
  wrapHandler(async (_req, res, user) => {
    const scope = getActorScope(user);
    const [credentials, careerGoals, seekingMode, referralRows] = await Promise.all([
      listRecords(scope.scopeWhere, "CANDIDATE_CREDENTIAL"),
      listRecords(scope.scopeWhere, "CANDIDATE_CAREER_GOAL"),
      listRecords(scope.scopeWhere, "CANDIDATE_SEEKING_MODE", 1),
      prisma.referral.findMany({
        where: { referrerEmail: user.email },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { id: true, candidateName: true, status: true, bonusAmount: true, createdAt: true },
      }),
    ]);
    res.json({
      credentials,
      careerGoals,
      seekingMode: seekingMode[0] ?? { mode: "ACTIVE", occasionalAlerts: true },
      referralReceipts: referralRows.map((r) => ({
        ...r,
        bonusPaid: r.status === "PAID",
        receiptId: `RCPT-${r.id.slice(0, 8).toUpperCase()}`,
        receiptStatus: r.status === "PAID" ? "PAID_CONFIRMED" : "PENDING_ELIGIBILITY",
      })),
      portableApi: {
        endpoint: `/api/public/profile/${user.id}`,
        format: "JSON",
        scopes: ["profile:read", "skills:read", "credentials:verify"],
      },
    });
  }, "candidate extras overview"),
);

// Generate tailored resume draft file tailored to a target job
router.post(
  "/candidate/tailor-resume",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      jobTitle: z.string().trim().min(2).max(160),
      jobDescription: z.string().trim().min(20).max(6000),
      currentSummary: z.string().trim().max(2000).optional().default(""),
      skills: z.array(z.string().trim().max(60)).max(40).optional().default([]),
    });
    const parsed = schema.parse(req.body);
    const jdWords = new Set(
      parsed.jobDescription
        .toLowerCase()
        .replace(/[^a-z0-9+#.\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4),
    );
    const matched = parsed.skills.filter((sk) => jdWords.has(sk.toLowerCase()));
    const suggestedKeywords = ["TypeScript", "React", "Node.js", "SQL", "AWS", "API", "Testing", "Agile", "Docker", "Analytics"]
      .filter((kw) => jdWords.has(kw.toLowerCase()) && !parsed.skills.some((s) => s.toLowerCase() === kw.toLowerCase()));

    const tailoredText = [
      `${user.fullName.toUpperCase()}`,
      `${user.email}`,
      "",
      `TARGET ROLE: ${parsed.jobTitle}`,
      "",
      "PROFESSIONAL SUMMARY",
      parsed.currentSummary || `Results-focused professional tailoring experience for ${parsed.jobTitle} with hands-on delivery across modern product and engineering teams.`,
      "",
      "MATCHED SKILLS",
      (matched.length ? matched : parsed.skills).join(" • ") || "Add your core skills to highlight job alignment.",
      "",
      suggestedKeywords.length ? `SUGGESTED KEYWORDS TO INCLUDE (if truthful)\n${suggestedKeywords.join(" • ")}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const record = await createRecord(getActorScope(user), "CANDIDATE_RESUME_TAILORED", "CANDIDATE_TAILORED_RESUME", makeId("tr"), {
      jobTitle: parsed.jobTitle,
      matchedSkills: matched,
      suggestedKeywords,
      tailoredText,
      createdAtIso: new Date().toISOString(),
    });

    res.status(201).json(record);
  }, "tailor candidate resume"),
);

router.post(
  "/candidate/credentials",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      title: z.string().trim().min(2).max(160),
      issuer: z.string().trim().min(2).max(160),
      issuedAt: z.string().trim().max(40).default(""),
      expiresAt: z.string().trim().max(40).default(""),
      credentialRef: z.string().trim().max(120).default(""),
    });
    const parsed = schema.parse(req.body);
    const created = await createRecord(getActorScope(user), "CANDIDATE_CREDENTIAL_ADDED", "CANDIDATE_CREDENTIAL", makeId("ccrd"), {
      ...parsed,
      verificationDigest: hashAuditDigest({ userId: user.id, ...parsed }),
      status: "SELF_DECLARED",
    });
    res.status(201).json(created);
  }, "add candidate credential"),
);

router.post(
  "/candidate/seeking-mode",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      mode: z.enum(["ACTIVE", "PASSIVE", "NOT_LOOKING"]),
      occasionalAlerts: z.boolean().default(true),
      preferredNoticeDays: z.number().int().min(0).max(180).default(30),
    });
    const parsed = schema.parse(req.body);
    const created = await createRecord(getActorScope(user), "CANDIDATE_SEEKING_MODE_SAVED", "CANDIDATE_SEEKING_MODE", user.id, {
      ...parsed,
      updatedAt: new Date().toISOString(),
    });
    res.json(created);
  }, "update passive seeking mode"),
);

router.post(
  "/candidate/career-goals",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      targetRole: z.string().trim().min(2).max(160),
      targetTimelineMonths: z.number().int().min(1).max(60).default(6),
      targetSkills: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
      autoReviewCadence: z.enum(["WEEKLY", "MONTHLY", "QUARTERLY"]).default("MONTHLY"),
    });
    const parsed = schema.parse(req.body);
    const created = await createRecord(getActorScope(user), "CANDIDATE_CAREER_GOAL_CREATED", "CANDIDATE_CAREER_GOAL", makeId("goal"), {
      ...parsed,
      status: "ACTIVE",
      lastReviewNote: "Goal initialized. Complete skill checkpoints to track progress over time.",
      lastReviewedAt: new Date().toISOString(),
    });
    res.status(201).json(created);
  }, "create career goal"),
);

router.get(
  "/candidate/cross-border-jobs",
  wrapHandler(async (req, res) => {
    const keyword = String(req.query.q || "").trim();
    const jobs = await prisma.job.findMany({
      where: {
        status: "ACTIVE",
        OR: [
          { workMode: { contains: "Remote", mode: "insensitive" } },
          { location: { contains: "Remote", mode: "insensitive" } },
          { location: { contains: "Dubai", mode: "insensitive" } },
          { location: { contains: "Singapore", mode: "insensitive" } },
          { location: { contains: "London", mode: "insensitive" } },
          { location: { contains: "USA", mode: "insensitive" } },
          { description: { contains: "visa", mode: "insensitive" } },
          { description: { contains: "relocation", mode: "insensitive" } },
        ],
        ...(keyword ? { title: { contains: keyword, mode: "insensitive" } } : {}),
      },
      select: { id: true, title: true, location: true, workMode: true, salaryDisplay: true, organization: { select: { name: true } } },
      take: 40,
    });
    res.json({ jobs });
  }, "cross-border jobs"),
);

router.get(
  "/candidate/global-salary",
  wrapHandler(async (req, res) => {
    const rawInr = req.query.inr !== undefined && req.query.inr !== "" ? Number(req.query.inr) : 1_200_000;
    if (!Number.isFinite(rawInr) || rawInr <= 0) {
      res.status(400).json({ error: "inr must be a positive number" });
      return;
    }
    const baseInr = Math.max(100_000, rawInr);
    // Transparent indicative FX reference multipliers for planning comparison
    res.json({
      baseInr,
      note: "Indicative currency conversion multipliers for planning only; confirm live FX rates before negotiation.",
      comparisons: [
        { country: "India", currency: "INR", annualEstimate: Math.round(baseInr) },
        { country: "United States", currency: "USD", annualEstimate: Math.round(baseInr / 84) },
        { country: "United Kingdom", currency: "GBP", annualEstimate: Math.round(baseInr / 106) },
        { country: "European Union", currency: "EUR", annualEstimate: Math.round(baseInr / 91) },
        { country: "UAE", currency: "AED", annualEstimate: Math.round(baseInr / 22.9) },
        { country: "Singapore", currency: "SGD", annualEstimate: Math.round(baseInr / 62.5) },
      ],
    });
  }, "global salary comparison"),
);

// ═══════════════════════════════════════════════════════════════════════════
// B. EMPLOYER P1/P2/P3 ENDPOINTS  (/api/platform-ops/employer/*)
// ═══════════════════════════════════════════════════════════════════════════

router.get(
  "/employer/extras",
  requireRole(...EMPLOYER_ROLES),
  wrapHandler(async (_req, res, user) => {
    const { orgId, scopeWhere } = getScope(user);
    const [
      skillVerifications,
      confidentialCampaigns,
      bgvRequests,
      esignRequests,
      customDomains,
      communityOutreach,
      internationalChecklists,
      ssoConfigs,
      joiningReminders,
      feedbackReminders,
      overdueInterviews,
      openApps,
    ] = await Promise.all([
      listRecords(scopeWhere, "EMPLOYER_SKILL_VERIFICATION"),
      listRecords(scopeWhere, "EMPLOYER_CONFIDENTIAL_CAMPAIGN"),
      listRecords(scopeWhere, "EMPLOYER_BGV_REQUEST"),
      listRecords(scopeWhere, "EMPLOYER_ESIGN_REQUEST"),
      listRecords(scopeWhere, "EMPLOYER_CUSTOM_DOMAIN"),
      listRecords(scopeWhere, "EMPLOYER_TALENT_COMMUNITY_MSG"),
      listRecords(scopeWhere, "EMPLOYER_INTL_CHECKLIST"),
      listRecords(scopeWhere, "EMPLOYER_SSO_CONFIG", 1),
      listRecords(scopeWhere, "EMPLOYER_JOINING_REMINDER"),
      listRecords(scopeWhere, "EMPLOYER_FEEDBACK_REMINDER"),
      orgId
        ? prisma.interview.findMany({
            where: { organizationId: orgId, status: "COMPLETED" },
            select: { id: true, scheduledAt: true, candidateId: true },
            take: 50,
          })
        : Promise.resolve([]),
      orgId
        ? prisma.application.findMany({
            where: { job: { organizationId: orgId }, stage: { in: ["Applied", "Shortlisted", "Interview"] } },
            select: { id: true, stage: true, candidate: { select: { user: { select: { fullName: true } }, noticePeriod: true, expectedCtc: true } } },
            take: 50,
          })
        : Promise.resolve([]),
    ]);

    res.json({
      skillVerifications,
      confidentialCampaigns,
      bgvRequests,
      esignRequests,
      customDomains,
      communityOutreach,
      internationalChecklists,
      ssoConfig: ssoConfigs[0] ?? null,
      joiningReminders,
      feedbackReminders,
      readiness: openApps.map((a) => ({
        applicationId: a.id,
        candidateName: a.candidate?.user?.fullName || "Candidate",
        stage: a.stage,
        noticePeriod: a.candidate?.noticePeriod || "Not specified",
        expectedCtc: a.candidate?.expectedCtc || "Not specified",
        readinessCheck: a.candidate?.noticePeriod && a.candidate?.expectedCtc ? "READY" : "NEEDS_INFO",
      })),
      overdueInterviewsCount: overdueInterviews.length,
    });
  }, "employer extras overview"),
);

function mountEmployerCreate(path: string, action: string, targetType: string, prefix: string, schema: z.ZodTypeAny) {
  router.post(
    path,
    requireRole(...EMPLOYER_ROLES),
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

mountEmployerCreate("/employer/skill-verifications", "EMPLOYER_SKILL_VERIFIED", "EMPLOYER_SKILL_VERIFICATION", "eskv", z.object({
  candidateEmail: z.string().trim().email(),
  skill: z.string().trim().min(2).max(120),
  level: z.enum(["FOUNDATIONAL", "PROFICIENT", "ADVANCED", "EXPERT"]).default("PROFICIENT"),
  evidenceUrl: optionalHttpUrl,
}));

mountEmployerCreate("/employer/confidential-campaigns", "EMPLOYER_CONFIDENTIAL_CREATED", "EMPLOYER_CONFIDENTIAL_CAMPAIGN", "econf", z.object({
  codeName: z.string().trim().min(2).max(160),
  roleTitle: z.string().trim().min(2).max(160),
  allowedViewerEmails: z.array(z.string().trim().email()).max(50).default([]),
  status: z.enum(["ACTIVE", "PAUSED", "CLOSED"]).default("ACTIVE"),
}));

mountEmployerCreate("/employer/bgv-requests", "EMPLOYER_BGV_REQUESTED", "EMPLOYER_BGV_REQUEST", "ebgv", z.object({
  candidateEmail: z.string().trim().email(),
  provider: z.enum(["INTERNAL_MANUAL", "SPRINGVERIFY", "AUTHBRIDGE", "CHECKR"]).default("INTERNAL_MANUAL"),
  checks: z.array(z.string().trim().max(80)).min(1).max(10).default(["IDENTITY", "EMPLOYMENT"]),
  status: z.enum(["REQUESTED", "IN_PROGRESS", "CLEARED", "FLAGGED"]).default("REQUESTED"),
}));

mountEmployerCreate("/employer/esign-requests", "EMPLOYER_ESIGN_CREATED", "EMPLOYER_ESIGN_REQUEST", "esgn", z.object({
  offerId: z.string().trim().min(1).max(120),
  signerEmail: z.string().trim().email(),
  provider: z.enum(["IN_APP_AUDIT", "DOCUSIGN", "ZOHO_SIGN", "DROPBOX_SIGN"]).default("IN_APP_AUDIT"),
  status: z.enum(["SENT", "VIEWED", "SIGNED", "DECLINED"]).default("SENT"),
}));

mountEmployerCreate("/employer/custom-domain", "EMPLOYER_DOMAIN_REGISTERED", "EMPLOYER_CUSTOM_DOMAIN", "edom", z.object({
  hostname: z.string().trim().min(4).max(200),
  targetSlug: z.string().trim().min(2).max(80),
  verificationStatus: z.enum(["PENDING_DNS", "VERIFIED"]).default("PENDING_DNS"),
}));

mountEmployerCreate("/employer/talent-community", "EMPLOYER_COMMUNITY_OUTREACH", "EMPLOYER_TALENT_COMMUNITY_MSG", "etcm", z.object({
  audience: z.string().trim().min(2).max(120),
  subject: z.string().trim().min(2).max(200),
  message: z.string().trim().min(5).max(1500),
}));

mountEmployerCreate("/employer/international-checklist", "EMPLOYER_INTL_CHECKLIST_ADDED", "EMPLOYER_INTL_CHECKLIST", "eint", z.object({
  country: z.string().trim().min(2).max(80),
  roleTitle: z.string().trim().min(2).max(160),
  visaType: z.string().trim().max(120).default("Work Permit"),
  relocationBudget: z.string().trim().max(80).default(""),
  status: z.enum(["PLANNING", "READY", "ACTIVE"]).default("PLANNING"),
}));

mountEmployerCreate("/employer/joining-reminders", "EMPLOYER_JOINING_REMINDER_CREATED", "EMPLOYER_JOINING_REMINDER", "ejrm", z.object({
  candidateEmail: z.string().trim().email(),
  joiningDate: z.string().trim().min(4).max(40),
  remindDaysBefore: z.number().int().min(1).max(60).default(7),
}));

mountEmployerCreate("/employer/feedback-reminders", "EMPLOYER_FEEDBACK_REMINDER_SENT", "EMPLOYER_FEEDBACK_REMINDER", "efrm", z.object({
  interviewId: z.string().trim().min(1).max(120),
  reviewerEmail: z.string().trim().email(),
  message: z.string().trim().max(600).default("Please submit your structured interview scorecard."),
}));

mountEmployerCreate("/employer/sso-config", "EMPLOYER_SSO_CONFIG_SAVED", "EMPLOYER_SSO_CONFIG", "esso", z.object({
  provider: z.enum(["OIDC", "SAML_2_0", "SCIM_DRAFT"]).default("OIDC"),
  issuerUrl: optionalHttpUrl,
  allowedDomains: z.string().trim().max(300).default(""),
  status: z.enum(["DRAFT", "READY_FOR_IDP_VERIFICATION"]).default("DRAFT"),
}));

router.get(
  "/employer/salary-benchmark",
  requireRole(...EMPLOYER_ROLES),
  wrapHandler(async (req, res) => {
    const role = String(req.query.role || "").trim();
    const rows = await prisma.job.findMany({
      where: {
        status: "ACTIVE",
        ...(role ? { title: { contains: role, mode: "insensitive" } } : {}),
      },
      select: { title: true, location: true, salaryDisplay: true, experience: true },
      take: 50,
    });
    res.json({ role: role || "All active roles", sampleCount: rows.length, marketPostings: rows.slice(0, 12) });
  }, "employer salary benchmark"),
);

router.post(
  "/employer/copilot",
  requireRole(...EMPLOYER_ROLES),
  wrapHandler(async (req, res) => {
    const schema = z.object({
      roleTitle: z.string().trim().min(2).max(160),
      openings: z.number().int().min(1).max(500).default(1),
      targetDays: z.number().int().min(7).max(365).default(30),
    });
    const parsed = schema.parse(req.body);
    const interviewsNeeded = parsed.openings * 6;
    const feasibility = parsed.targetDays < 14 && parsed.openings > 3 ? "TIGHT" : "FEASIBLE";
    res.json({
      roleTitle: parsed.roleTitle,
      feasibility,
      estimatedInterviewsNeeded: interviewsNeeded,
      actionPlan: [
        `Publish structured JD for ${parsed.roleTitle} with salary band and screening questions.`,
        `Target ${interviewsNeeded} screening/interview conversations across ${parsed.targetDays} days.`,
        "Enable automated overdue scorecard reminders and joining check-ins.",
      ],
    });
  }, "employer feasibility and copilot"),
);

// ═══════════════════════════════════════════════════════════════════════════
// C. PLATFORM ADMIN / FOUNDER / AI AGENTS  (/api/platform-ops/admin/*)
// ═══════════════════════════════════════════════════════════════════════════

router.get(
  "/admin/overview",
  requireRole("SUPER_ADMIN"),
  wrapHandler(async (_req, res) => {
    const [
      orgCount,
      userCount,
      jobCount,
      appCount,
      candidateCount,
      paymentEvents,
      openReports,
      aggregationSources,
      partnershipLeads,
      seoDrafts,
      marketingSequences,
      experiments,
      aiEvaluations,
      vendors,
      contracts,
      reconciliation,
      countryCompliance,
      marketplaceListings,
      customDomains,
      moderationQueue,
      privacyExceptions,
      billingCycles,
      agentOrchestration,
    ] = await Promise.all([
      prisma.organization.count(),
      prisma.user.count(),
      prisma.job.count(),
      prisma.application.count(),
      prisma.candidateProfile.count(),
      listGlobalRecords("BILLING_PAYMENT_EVENT", 200),
      prisma.jobReport.count({ where: { status: "OPEN" } }),
      listGlobalRecords("ADMIN_JOB_AGGREGATION_SOURCE"),
      listGlobalRecords("ADMIN_PARTNERSHIP_LEAD"),
      listGlobalRecords("ADMIN_SEO_DRAFT"),
      listGlobalRecords("ADMIN_MARKETING_SEQUENCE"),
      listGlobalRecords("ADMIN_AB_EXPERIMENT"),
      listGlobalRecords("ADMIN_AI_EVALUATION"),
      listGlobalRecords("ADMIN_VENDOR_RECORD"),
      listGlobalRecords("ADMIN_CONTRACT_RECORD"),
      listGlobalRecords("ADMIN_RECONCILIATION_ENTRY"),
      listGlobalRecords("ADMIN_COUNTRY_COMPLIANCE"),
      listGlobalRecords("ADMIN_MARKETPLACE_LISTING"),
      listGlobalRecords("EMPLOYER_CUSTOM_DOMAIN"),
      listGlobalRecords("ADMIN_MODERATION_ITEM"),
      listGlobalRecords("ADMIN_PRIVACY_EXCEPTION"),
      listGlobalRecords("ADMIN_BILLING_CYCLE"),
      listGlobalRecords("ADMIN_AGENT_ORCHESTRATION"),
    ]);

    const confirmedRevenueInr = paymentEvents
      .filter((e) => e.status === "CAPTURED" || e.status === "SUCCEEDED")
      .reduce((a, e) => a + Number(e.amountInr || 0), 0);

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000);
    const [newUsers30d, staleJobs] = await Promise.all([
      prisma.user.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
      prisma.job.count({ where: { status: "ACTIVE", updatedAt: { lt: thirtyDaysAgo } } }),
    ]);

    res.json({
      growthCohorts: {
        totalUsers: userCount,
        newUsers30d,
        totalOrganizations: orgCount,
        totalCandidates: candidateCount,
        totalApplications: appCount,
        activationRatePct: userCount > 0 ? Math.min(100, Math.round((appCount / Math.max(candidateCount, 1)) * 100)) : 0,
      },
      revenueAnalytics: {
        confirmedPaymentEvents: paymentEvents.length,
        confirmedRevenueInr,
        churnedOrgsNote: "Derived only from verified billing events; connect live gateway webhook to track auto-renewals.",
      },
      unitEconomics: {
        totalOrganizations: orgCount,
        avgRevenuePerOrgInr: orgCount > 0 ? Math.round(confirmedRevenueInr / orgCount) : 0,
        activeJobsPerOrg: orgCount > 0 ? Number((jobCount / orgCount).toFixed(1)) : 0,
      },
      dataQuality: {
        totalJobs: jobCount,
        staleJobs30d: staleJobs,
        openAbuseReports: openReports,
      },
      messagingCosts: {
        channels: [
          { channel: "IN_APP", unitCostInr: 0, note: "Zero external carrier cost" },
          { channel: "EMAIL", unitCostInr: 0.05, note: "Indicative SMTP/API cost per email" },
          { channel: "WHATSAPP", unitCostInr: 0.8, note: "Indicative Meta utility template cost" },
        ],
      },
      aggregationSources,
      partnershipLeads,
      seoDrafts,
      marketingSequences,
      experiments,
      aiEvaluations,
      vendors,
      contracts,
      reconciliation,
      countryCompliance,
      marketplaceListings,
      customDomains,
      moderationQueue,
      privacyExceptions,
      billingCycles,
      agentOrchestration,
      developerPlatform: {
        version: "v1",
        authModes: ["JWT Bearer", "httpOnly Session Cookie", "Scoped API Keys"],
        sandboxReady: true,
        openApiSummary: "/api/health/ready",
      },
    });
  }, "admin platform expansion overview"),
);

function mountAdminCreate(path: string, action: string, targetType: string, prefix: string, schema: z.ZodTypeAny) {
  router.post(
    path,
    requireRole("SUPER_ADMIN"),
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

router.post(
  "/admin/job-aggregation",
  requireRole("SUPER_ADMIN"),
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      sourceName: z.string().trim().min(2).max(160),
      feedUrl: z.string().trim().url().max(400),
      approvedBy: z.string().trim().min(2).max(160),
    });
    const parsed = schema.parse(req.body);
    await assertSafeServiceUrlResolved(parsed.feedUrl, { label: "aggregation feed URL" });
    const created = await createRecord(getScope(user), "ADMIN_JOB_SOURCE_ADDED", "ADMIN_JOB_AGGREGATION_SOURCE", makeId("agg"), {
      ...parsed,
      status: "APPROVED",
    });
    res.status(201).json(created);
  }, "admin job aggregation"),
);

mountAdminCreate("/admin/partnership-agent", "ADMIN_PARTNERSHIP_LEAD_ADDED", "ADMIN_PARTNERSHIP_LEAD", "apld", z.object({
  organizationName: z.string().trim().min(2).max(160),
  partnerType: z.enum(["AGENCY", "COLLEGE", "AFFILIATE", "RESELLER"]).default("COLLEGE"),
  contactEmail: z.string().trim().email(),
  stage: z.enum(["DISCOVERED", "OUTREACH_SENT", "IN_DISCUSSION", "AGREED"]).default("DISCOVERED"),
}));

mountAdminCreate("/admin/seo-agent", "ADMIN_SEO_DRAFT_CREATED", "ADMIN_SEO_DRAFT", "aseo", z.object({
  targetKeyword: z.string().trim().min(2).max(160),
  title: z.string().trim().min(2).max(200),
  status: z.enum(["DRAFT", "IN_REVIEW", "APPROVED"]).default("DRAFT"),
}));

mountAdminCreate("/admin/marketing-sequences", "ADMIN_MARKETING_SEQ_CREATED", "ADMIN_MARKETING_SEQUENCE", "amkt", z.object({
  name: z.string().trim().min(2).max(160),
  audience: z.enum(["EMPLOYERS", "CANDIDATES", "AGENCIES", "COLLEGES", "PARTNERS"]).default("EMPLOYERS"),
  trigger: z.string().trim().min(2).max(120),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).default("ACTIVE"),
}));

mountAdminCreate("/admin/experiments", "ADMIN_EXPERIMENT_CREATED", "ADMIN_AB_EXPERIMENT", "aexp", z.object({
  key: z.string().trim().min(2).max(100),
  hypothesis: z.string().trim().min(4).max(300),
  trafficPct: z.number().int().min(1).max(100).default(50),
  status: z.enum(["RUNNING", "PAUSED", "STOPPED"]).default("RUNNING"),
}));

mountAdminCreate("/admin/ai-evaluations", "ADMIN_AI_EVAL_RECORDED", "ADMIN_AI_EVALUATION", "aeval", z.object({
  modelName: z.string().trim().min(2).max(120),
  benchmarkName: z.string().trim().min(2).max(160),
  scorePct: z.number().min(0).max(100),
  sampleSize: z.number().int().min(1).max(10000).default(50),
}));

mountAdminCreate("/admin/vendors", "ADMIN_VENDOR_ADDED", "ADMIN_VENDOR_RECORD", "avnd", z.object({
  vendorName: z.string().trim().min(2).max(160),
  category: z.enum(["AI", "EMAIL", "WHATSAPP", "PAYMENTS", "INFRA", "BGV"]).default("AI"),
  ownerEmail: z.string().trim().email().or(z.literal("")).default(""),
  renewalDate: z.string().trim().max(40).default(""),
}));

mountAdminCreate("/admin/contracts", "ADMIN_CONTRACT_ADDED", "ADMIN_CONTRACT_RECORD", "acnt", z.object({
  counterparty: z.string().trim().min(2).max(160),
  contractType: z.enum(["ENTERPRISE", "PARTNER", "AGENCY", "VENDOR"]).default("ENTERPRISE"),
  renewalDate: z.string().trim().max(40).default(""),
  status: z.enum(["DRAFT", "PENDING_APPROVAL", "ACTIVE"]).default("PENDING_APPROVAL"),
}));

mountAdminCreate("/admin/reconciliation", "ADMIN_RECONCILIATION_ADDED", "ADMIN_RECONCILIATION_ENTRY", "arec", z.object({
  invoiceRef: z.string().trim().min(2).max(120),
  amountInr: z.number().min(0).max(100_000_000),
  status: z.enum(["UNMATCHED", "MATCHED", "DISCREPANCY"]).default("UNMATCHED"),
}));

mountAdminCreate("/admin/country-compliance", "ADMIN_COMPLIANCE_RULE_ADDED", "ADMIN_COUNTRY_COMPLIANCE", "acmp", z.object({
  countryCode: z.string().trim().min(2).max(10),
  framework: z.string().trim().min(2).max(120),
  retentionDays: z.number().int().min(30).max(3650).default(365),
  consentRequired: z.boolean().default(true),
}));

mountAdminCreate("/admin/marketplace-listings", "ADMIN_MARKETPLACE_ADDED", "ADMIN_MARKETPLACE_LISTING", "aml", z.object({
  connectorName: z.string().trim().min(2).max(160),
  category: z.enum(["ATS", "HRMS", "CALENDAR", "ASSESSMENT", "BGV", "CRM"]).default("HRMS"),
  status: z.enum(["SUBMITTED", "PUBLISHED", "DISABLED"]).default("SUBMITTED"),
}));

mountAdminCreate("/admin/moderation-queue", "ADMIN_MODERATION_ADDED", "ADMIN_MODERATION_ITEM", "amod", z.object({
  contentType: z.enum(["JOB", "COMMUNITY_POST", "PROFILE", "MESSAGE"]).default("COMMUNITY_POST"),
  targetId: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(3).max(400),
  status: z.enum(["OPEN", "RESOLVED", "DISMISSED"]).default("OPEN"),
}));

mountAdminCreate("/admin/privacy-exceptions", "ADMIN_PRIVACY_EXC_ADDED", "ADMIN_PRIVACY_EXCEPTION", "aprv", z.object({
  subjectEmail: z.string().trim().email(),
  reason: z.string().trim().min(4).max(400),
  status: z.enum(["UNDER_REVIEW", "APPROVED", "REJECTED"]).default("UNDER_REVIEW"),
}));

mountAdminCreate("/admin/billing-cycles", "ADMIN_BILLING_CYCLE_ADDED", "ADMIN_BILLING_CYCLE", "abcy", z.object({
  organizationName: z.string().trim().min(2).max(160),
  plan: z.enum(["FREE", "STARTER", "GROWTH", "ENTERPRISE"]).default("GROWTH"),
  nextRenewalDate: z.string().trim().min(4).max(40),
  retryStatus: z.enum(["SCHEDULED", "RETRY_PENDING", "RENEWED"]).default("SCHEDULED"),
}));

mountAdminCreate("/admin/agent-orchestration", "ADMIN_ORCHESTRATION_LOGGED", "ADMIN_AGENT_ORCHESTRATION", "aorc", z.object({
  workflowName: z.string().trim().min(2).max(160),
  agentsInvolved: z.array(z.string().trim().min(2).max(80)).min(1).max(10),
  status: z.enum(["QUEUED", "RUNNING", "COMPLETED", "PAUSED"]).default("COMPLETED"),
  summary: z.string().trim().max(600).default(""),
}));

router.patch(
  "/admin/moderation-queue/:id",
  requireRole("SUPER_ADMIN"),
  wrapHandler(async (req, res, user) => {
    const schema = z.object({ status: z.enum(["OPEN", "RESOLVED", "DISMISSED"]) });
    const parsed = schema.parse(req.body);
    const id = String(req.params.id || "").trim();
    const existing = await prisma.auditLog.findFirst({
      where: { targetType: "ADMIN_MODERATION_ITEM", targetId: id },
      orderBy: { createdAt: "desc" },
    });
    if (!existing) {
      res.status(404).json({ error: "Moderation item not found" });
      return;
    }
    const updated = await patchRecord({ id: existing.id }, "ADMIN_MODERATION_ITEM", id, {
      status: parsed.status,
      resolvedBy: user.email,
    });
    res.json(updated);
  }, "resolve moderation item"),
);

// ═══════════════════════════════════════════════════════════════════════════
// D. AI LOCALIZATION QA AGENT  (/api/platform-ops/admin/localization-qa)
// ═══════════════════════════════════════════════════════════════════════════

const SUPPORTED_LOCALES_META = [
  { code: "en", label: "English (India)", nativeLabel: "English", bcp47: "en-IN", direction: "ltr", isBase: true },
  { code: "hi", label: "Hindi (India)", nativeLabel: "हिन्दी", bcp47: "hi-IN", direction: "ltr", isBase: false },
  { code: "te", label: "Telugu (India)", nativeLabel: "తెలుగు", bcp47: "te-IN", direction: "ltr", isBase: false },
] as const;

const PLACEHOLDER_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}|\{([a-zA-Z0-9_.-]+)\}/g;

function extractPlaceholders(value: string): string[] {
  const found = new Set<string>();
  let match: RegExpExecArray | null;
  PLACEHOLDER_REGEX.lastIndex = 0;
  while ((match = PLACEHOLDER_REGEX.exec(value)) !== null) {
    found.add(match[1] ?? match[2] ?? "");
  }
  return Array.from(found).filter(Boolean).sort();
}

function auditLocalizationBundle(
  bundle: Record<string, Record<string, string>>,
  baseLocale: string,
) {
  const baseMap = bundle[baseLocale] ?? {};
  const baseKeys = Object.keys(baseMap).sort();
  const baseKeySet = new Set(baseKeys);
  const localeReports = Object.keys(bundle)
    .filter((locale) => locale !== baseLocale)
    .sort()
    .map((locale) => {
      const targetMap = bundle[locale] ?? {};
      const missingKeys: string[] = [];
      const extraKeys: string[] = [];
      const identicalToBaseKeys: string[] = [];
      const placeholderMismatchKeys: Array<{
        key: string;
        expected: string[];
        actual: string[];
      }> = [];

      for (const key of baseKeys) {
        const baseVal = baseMap[key] ?? "";
        const targetVal = targetMap[key];
        if (typeof targetVal !== "string" || targetVal.trim().length === 0) {
          missingKeys.push(key);
          continue;
        }
        if (targetVal.trim() === baseVal.trim() && /[a-zA-Z]/.test(baseVal)) {
          identicalToBaseKeys.push(key);
        }
        const expectedPh = extractPlaceholders(baseVal);
        const actualPh = extractPlaceholders(targetVal);
        if (
          expectedPh.length !== actualPh.length ||
          expectedPh.some((token, idx) => token !== actualPh[idx])
        ) {
          placeholderMismatchKeys.push({ key, expected: expectedPh, actual: actualPh });
        }
      }

      for (const key of Object.keys(targetMap)) {
        if (!baseKeySet.has(key)) {
          extraKeys.push(key);
        }
      }

      const translatedCount = baseKeys.length - missingKeys.length;
      const coveragePct =
        baseKeys.length === 0
          ? 100
          : Math.round((translatedCount / baseKeys.length) * 1000) / 10;
      const issueCount =
        missingKeys.length +
        extraKeys.length +
        identicalToBaseKeys.length +
        placeholderMismatchKeys.length;

      return {
        locale,
        totalBaseKeys: baseKeys.length,
        translatedKeys: translatedCount,
        coveragePct,
        status:
          missingKeys.length > 0 || placeholderMismatchKeys.length > 0
            ? "NEEDS_ATTENTION"
            : identicalToBaseKeys.length > 0 || extraKeys.length > 0
              ? "REVIEW_RECOMMENDED"
              : "PASS",
        issueCount,
        missingKeys,
        extraKeys: extraKeys.sort(),
        identicalToBaseKeys,
        placeholderMismatchKeys,
      };
    });

  const totalIssues = localeReports.reduce((sum, r) => sum + r.issueCount, 0);
  return {
    baseLocale,
    totalBaseKeys: baseKeys.length,
    overallStatus: totalIssues === 0 ? "PASS" : "ISSUES_FOUND",
    totalIssues,
    localeReports,
    auditedAt: new Date().toISOString(),
  };
}

router.get(
  "/admin/localization-qa",
  requireRole("SUPER_ADMIN"),
  wrapHandler(async (_req, res) => {
    const recentAudits = await listGlobalRecords("ADMIN_LOCALIZATION_QA_RUN", 10);
    res.json({
      supportedLocales: SUPPORTED_LOCALES_META,
      baseLocale: "en",
      portalsCovered: ["candidate", "employer", "agency", "college", "partner", "admin"],
      checks: [
        "missing_keys",
        "extra_keys",
        "identical_to_base_copy",
        "placeholder_parity",
      ],
      parityStatus: "READY",
      mode: "DETERMINISTIC_LOCAL_QA",
      recentAudits,
    });
  }, "localization qa metadata"),
);

router.post(
  "/admin/localization-qa",
  requireRole("SUPER_ADMIN"),
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      baseLocale: z.string().trim().min(2).max(16).default("en"),
      bundle: z
        .record(z.string().min(2).max(16), z.record(z.string().min(1).max(200), z.string().max(4000)))
        .refine((b) => Object.keys(b).length >= 2, {
          message: "Provide at least two locales in bundle to compare",
        }),
    });
    const parsed = schema.parse(req.body);
    if (!parsed.bundle[parsed.baseLocale]) {
      res.status(400).json({
        error: `Base locale '${parsed.baseLocale}' is missing from bundle`,
      });
      return;
    }

    const report = auditLocalizationBundle(parsed.bundle, parsed.baseLocale);
    const saved = await createRecord(
      getScope(user),
      "ADMIN_LOCALIZATION_QA_AUDITED",
      "ADMIN_LOCALIZATION_QA_RUN",
      makeId("l10n"),
      {
        baseLocale: report.baseLocale,
        totalBaseKeys: report.totalBaseKeys,
        overallStatus: report.overallStatus,
        totalIssues: report.totalIssues,
        localesAudited: report.localeReports.map((r) => r.locale),
        createdBy: user.email,
      },
    );

    res.status(200).json({
      auditId: saved.id,
      supportedLocales: SUPPORTED_LOCALES_META,
      ...report,
    });
  }, "audit localization bundle"),
);

export default router;
