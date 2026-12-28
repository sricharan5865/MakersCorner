import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { assertSafeServiceUrlResolved } from "../lib/urlSafety";
import {
  createRecord,
  hashAuditDigest,
  listRecords,
  makeId,
  patchRecord,
  safeCsvCell,
  wrapHandler,
  getScope,
} from "../lib/ecosystemStore";

const router = Router();
router.use(requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get(
  "/extensions",
  wrapHandler(async (_req, res, user) => {
    const { scopeWhere } = getScope(user);
    const [
      leads,
      statements,
      adjustments,
      settlements,
      campaigns,
      landingPages,
      incentives,
      messages,
      notificationRules,
      agreements,
      verification,
      reseller,
      whiteLabel,
      programs,
      integrations,
      hierarchy,
      marketplace,
      automations,
      renewals,
    ] = await Promise.all([
      listRecords(scopeWhere, "ECOSYSTEM_PARTNER_LEAD", 500),
      listRecords(scopeWhere, "PARTNER_STATEMENT"),
      listRecords(scopeWhere, "PARTNER_ADJUSTMENT"),
      listRecords(scopeWhere, "PARTNER_SETTLEMENT"),
      listRecords(scopeWhere, "PARTNER_CAMPAIGN"),
      listRecords(scopeWhere, "PARTNER_LANDING_PAGE"),
      listRecords(scopeWhere, "PARTNER_INCENTIVE"),
      listRecords(scopeWhere, "PARTNER_MESSAGE"),
      listRecords(scopeWhere, "PARTNER_NOTIFICATION_RULE"),
      listRecords(scopeWhere, "PARTNER_AGREEMENT"),
      listRecords(scopeWhere, "PARTNER_VERIFICATION", 5),
      listRecords(scopeWhere, "PARTNER_RESELLER_PLAN", 10),
      listRecords(scopeWhere, "PARTNER_WHITE_LABEL", 1),
      listRecords(scopeWhere, "PARTNER_PROGRAM"),
      listRecords(scopeWhere, "PARTNER_INTEGRATION"),
      listRecords(scopeWhere, "PARTNER_HIERARCHY_NODE"),
      listRecords(scopeWhere, "PARTNER_MARKETPLACE_LISTING"),
      listRecords(scopeWhere, "PARTNER_AUTOMATION_RULE"),
      listRecords(scopeWhere, "PARTNER_RENEWAL_ATTRIBUTION"),
    ]);

    const converted = leads.filter((l) => l.status === "CONVERTED" || l.status === "PAID");
    const conversionRatePct = leads.length ? Math.round((converted.length / leads.length) * 100) : 0;
    const totalClicks = campaigns.reduce((a, c) => a + Number(c.clicks || 0), 0);
    const totalEarned = converted.reduce((a, l) => a + Number(l.estimatedCommission || 0), 0);
    const totalAdjustments = adjustments
      .filter((a) => a.status === "APPROVED")
      .reduce((acc, a) => acc + Number(a.amountInr || 0), 0);

    const training = [
      { id: "trn-1", title: "Partner Onboarding & Attribution Guide", format: "Guide", duration: "10 min" },
      { id: "trn-2", title: "Pitching MakersCorner to Growing Employers", format: "Playbook", duration: "15 min" },
      { id: "trn-3", title: "Understanding Commission Rules & Statements", format: "FAQ", duration: "6 min" },
    ];

    res.json({
      statements,
      adjustments,
      settlements,
      campaigns,
      landingPages,
      incentives,
      messages,
      notificationRules,
      agreements,
      verification: verification[0] ?? null,
      resellerPlans: reseller,
      whiteLabel: whiteLabel[0] ?? null,
      programs,
      integrations,
      hierarchy,
      marketplace,
      automations,
      renewals,
      training,
      analytics: {
        totalLeads: leads.length,
        convertedLeads: converted.length,
        conversionRatePct,
        totalClicks,
        totalEarnedInr: totalEarned,
        approvedAdjustmentsInr: totalAdjustments,
        netBalanceInr: totalEarned + totalAdjustments,
      },
      benchmarks: {
        partnerConversionPct: conversionRatePct,
        programMedianConversionPct: 18,
        rankingTier: converted.length >= 10 ? "Platinum" : converted.length >= 5 ? "Gold" : converted.length >= 1 ? "Silver" : "Starter",
      },
      predictive: {
        forecastNextQuarterInr: Math.round((totalEarned + leads.length * 1200) * 1.15),
        activePipelineLeads: leads.filter((l) => l.status === "SUBMITTED" || l.status === "QUALIFIED").length,
      },
      apiScopes: [
        { scope: "partner:leads:write", endpoint: "POST /api/ecosystem/partner/leads" },
        { scope: "partner:statements:read", endpoint: "GET /api/ecosystem/partner/extensions" },
        { scope: "partner:reports:export", endpoint: "GET /api/ecosystem/partner/reports/export" },
      ],
    });
  }, "partner extensions overview"),
);

// ─── Update partner lead pipeline stage / owner / next contact ──────────────
router.patch(
  "/leads/:id",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      status: z.enum(["SUBMITTED", "QUALIFIED", "CONVERTED", "PAID", "LOST"]).optional(),
      ownerEmail: z.string().trim().email().or(z.literal("")).optional(),
      nextContactDate: z.string().trim().max(40).optional(),
      notes: z.string().trim().max(1000).optional(),
    });
    const parsed = schema.parse(req.body);
    const id = String(req.params.id || "").trim();
    const updated = await patchRecord(getScope(user).scopeWhere, "ECOSYSTEM_PARTNER_LEAD", id, parsed);
    if (!updated) {
      res.status(404).json({ error: "Partner lead not found" });
      return;
    }
    res.json(updated);
  }, "update partner lead"),
);

// ─── Generate commission statement for a period ─────────────────────────────
router.post(
  "/statements/generate",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({ period: z.string().trim().min(4).max(40) });
    const parsed = schema.parse(req.body);
    const scope = getScope(user);
    const [leads, adjustments] = await Promise.all([
      listRecords(scope.scopeWhere, "ECOSYSTEM_PARTNER_LEAD", 500),
      listRecords(scope.scopeWhere, "PARTNER_ADJUSTMENT", 200),
    ]);
    const converted = leads.filter((l) => l.status === "CONVERTED" || l.status === "PAID");
    const grossInr = converted.reduce((a, l) => a + Number(l.estimatedCommission || 0), 0);
    const adjInr = adjustments
      .filter((a) => a.status === "APPROVED")
      .reduce((acc, a) => acc + Number(a.amountInr || 0), 0);
    const netInr = grossInr + adjInr;
    const digest = hashAuditDigest({ period: parsed.period, grossInr, adjInr, netInr, count: converted.length });

    const created = await createRecord(scope, "PARTNER_STATEMENT_ISSUED", "PARTNER_STATEMENT", makeId("stmt"), {
      period: parsed.period,
      convertedCount: converted.length,
      grossCommissionInr: grossInr,
      adjustmentsInr: adjInr,
      netPayableInr: netInr,
      status: "ISSUED",
      statementDigest: digest,
      issuedBy: user.email,
    });
    res.status(201).json(created);
  }, "generate commission statement"),
);

// ─── Safe CSV export of partner performance report ──────────────────────────
router.get(
  "/reports/export",
  wrapHandler(async (_req, res, user) => {
    const leads = await listRecords(getScope(user).scopeWhere, "ECOSYSTEM_PARTNER_LEAD", 500);
    const header = ["Lead ID", "Type", "Name", "Email", "Status", "Estimated INR", "Referral Code"].map(safeCsvCell).join(",");
    const rows = leads.map((l) =>
      [l.id, l.leadType, l.name, l.email, l.status, l.estimatedCommission, l.referralCode].map(safeCsvCell).join(","),
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="partner-performance-report.csv"');
    res.send([header, ...rows].join("\n"));
  }, "export partner report"),
);

// ─── Generic validated create endpoints ─────────────────────────────────────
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

mountCreate("/adjustments", "PARTNER_ADJUSTMENT_CREATED", "PARTNER_ADJUSTMENT", "padj", z.object({
  reason: z.string().trim().min(4).max(400),
  amountInr: z.number().min(-1_000_000).max(1_000_000),
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).default("PENDING"),
}));

mountCreate("/settlements", "PARTNER_SETTLEMENT_CREATED", "PARTNER_SETTLEMENT", "pstl", z.object({
  period: z.string().trim().min(4).max(40),
  amountInr: z.number().min(0).max(10_000_000),
  entryType: z.enum(["PAYOUT", "HOLD", "REVERSAL", "PARTIAL_PAYMENT"]).default("PAYOUT"),
  reference: z.string().trim().max(120).default(""),
}));

mountCreate("/campaigns", "PARTNER_CAMPAIGN_CREATED", "PARTNER_CAMPAIGN", "pcmp", z.object({
  name: z.string().trim().min(2).max(160),
  channel: z.enum(["EMAIL", "WHATSAPP", "LINKEDIN", "CONTENT", "EVENT"]).default("EMAIL"),
  utmSource: z.string().trim().max(80).default("partner"),
  clicks: z.number().int().min(0).default(0),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).default("ACTIVE"),
}));

mountCreate("/landing-pages", "PARTNER_LANDING_CREATED", "PARTNER_LANDING_PAGE", "plnd", z.object({
  title: z.string().trim().min(2).max(160),
  slug: z.string().trim().min(2).max(80),
  coBrandName: z.string().trim().max(160).default(""),
  headline: z.string().trim().max(240).default("Partnered hiring made simple"),
}));

mountCreate("/incentives", "PARTNER_INCENTIVE_CREATED", "PARTNER_INCENTIVE", "pinc", z.object({
  title: z.string().trim().min(2).max(160),
  bonusInr: z.number().min(0).max(1_000_000),
  targetConversions: z.number().int().min(1).max(1000).default(5),
  endsAt: z.string().trim().max(40).default(""),
}));

mountCreate("/messages", "PARTNER_MESSAGE_SENT", "PARTNER_MESSAGE", "pmsg", z.object({
  subject: z.string().trim().min(2).max(200),
  body: z.string().trim().min(2).max(1500),
  recipient: z.string().trim().max(160).default("Partner Success Team"),
}));

mountCreate("/notifications/rules", "PARTNER_NOTIFY_RULE_CREATED", "PARTNER_NOTIFICATION_RULE", "pnrf", z.object({
  event: z.enum(["LEAD_APPROVED", "COMMISSION_EARNED", "PAYOUT_FAILED", "STATEMENT_ISSUED"]),
  channel: z.enum(["EMAIL", "WHATSAPP", "IN_APP"]).default("EMAIL"),
  enabled: z.boolean().default(true),
}));

mountCreate("/agreements", "PARTNER_AGREEMENT_SIGNED", "PARTNER_AGREEMENT", "pagr", z.object({
  agreementVersion: z.string().trim().min(2).max(40).default("v2.0"),
  signerName: z.string().trim().min(2).max(160),
  signerEmail: z.string().trim().email(),
  accepted: z.literal(true),
}));

mountCreate("/verification", "PARTNER_VERIFICATION_SUBMITTED", "PARTNER_VERIFICATION", "pver", z.object({
  legalName: z.string().trim().min(2).max(160),
  registrationId: z.string().trim().min(2).max(80),
  country: z.string().trim().max(80).default("India"),
  status: z.enum(["PENDING", "VERIFIED"]).default("PENDING"),
}));

mountCreate("/reseller", "PARTNER_RESELLER_CREATED", "PARTNER_RESELLER_PLAN", "pres", z.object({
  planName: z.string().trim().min(2).max(160),
  discountPct: z.number().min(0).max(60).default(20),
  territory: z.string().trim().max(80).default("India"),
  currency: z.enum(["INR", "USD", "EUR", "GBP"]).default("INR"),
}));

mountCreate("/white-label", "PARTNER_WHITE_LABEL_SAVED", "PARTNER_WHITE_LABEL", "pwl", z.object({
  brandName: z.string().trim().min(2).max(160),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default("#0369A1"),
  slug: z.string().trim().min(2).max(80),
}));

mountCreate("/programs", "PARTNER_PROGRAM_ENROLLED", "PARTNER_PROGRAM", "pprg", z.object({
  programType: z.enum(["REGIONAL", "VERTICAL"]).default("REGIONAL"),
  name: z.string().trim().min(2).max(160),
  regionOrSector: z.string().trim().min(2).max(120),
  currency: z.enum(["INR", "USD", "EUR", "GBP"]).default("INR"),
}));

mountCreate("/hierarchy", "PARTNER_HIERARCHY_ADDED", "PARTNER_HIERARCHY_NODE", "phr", z.object({
  partnerName: z.string().trim().min(2).max(160),
  parentPartnerId: z.string().trim().max(120).default(""),
  overrideSharePct: z.number().min(0).max(50).default(5),
}));

mountCreate("/marketplace", "PARTNER_MARKETPLACE_ADDED", "PARTNER_MARKETPLACE_LISTING", "pmkt", z.object({
  listingTitle: z.string().trim().min(2).max(160),
  category: z.string().trim().max(80).default("Consulting"),
  pricingNote: z.string().trim().max(160).default(""),
}));

mountCreate("/automations", "PARTNER_AUTOMATION_CREATED", "PARTNER_AUTOMATION_RULE", "paut", z.object({
  name: z.string().trim().min(2).max(160),
  triggerEvent: z.enum(["PARTNER_ENROLLED", "LEAD_CONVERTED", "STATEMENT_ISSUED", "RENEWAL_ATTRIBUTED"]),
  actionType: z.enum(["NOTIFY_PARTNER", "CALCULATE_COMMISSION", "CREATE_FOLLOWUP"]),
  enabled: z.boolean().default(true),
}));

mountCreate("/renewals", "PARTNER_RENEWAL_ATTRIBUTED", "PARTNER_RENEWAL_ATTRIBUTION", "prnw", z.object({
  leadId: z.string().trim().min(1).max(120),
  accountName: z.string().trim().min(2).max(160),
  renewalPeriod: z.string().trim().min(2).max(40),
  recurringCommissionInr: z.number().min(0).max(1_000_000),
}));

// SSRF-checked CRM/affiliate integration webhook registration
router.post(
  "/integrations",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(160),
      provider: z.enum(["HUBSPOT", "SALESFORCE", "IMPACT", "PARTNERSTACK", "WEBHOOK"]).default("WEBHOOK"),
      webhookUrl: z.string().trim().url().max(400),
    });
    const parsed = schema.parse(req.body);
    await assertSafeServiceUrlResolved(parsed.webhookUrl, { label: "partner integration webhook URL" });
    const created = await createRecord(getScope(user), "PARTNER_INTEGRATION_ADDED", "PARTNER_INTEGRATION", makeId("pint"), {
      ...parsed,
      status: "CONFIGURED",
      createdBy: user.email,
    });
    res.status(201).json(created);
  }, "add partner integration"),
);

// Partner AI sales assistant
router.post(
  "/copilot",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({ goal: z.string().trim().min(4).max(800) });
    const parsed = schema.parse(req.body);
    const leads = await listRecords(getScope(user).scopeWhere, "ECOSYSTEM_PARTNER_LEAD", 200);
    const qualified = leads.filter((l) => l.status === "QUALIFIED").length;
    res.json({
      goal: parsed.goal,
      recommendations: [
        `Prioritize follow-up on ${qualified} qualified lead(s) to move them into conversion.`,
        "Share your co-branded landing page link with UTM tags to attribute campaign clicks accurately.",
        "Issue a monthly commission statement and reconcile any approved adjustments before payout cut-off.",
      ],
    });
  }, "partner sales assistant"),
);

export default router;
