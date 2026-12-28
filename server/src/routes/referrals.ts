import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();

const REFERRAL_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
] as const;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateReferralCode(length = 6): string {
  const bytes = crypto.randomBytes(length);
  let suffix = "";
  for (let i = 0; i < length; i += 1) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `REF-${suffix}`;
}

async function generateUniqueReferralCode(): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateReferralCode(6);
    const existing = await prisma.referral.findUnique({
      where: { referralCode: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  return generateReferralCode(8);
}

function resolveScopedOrgId(req: Request, explicitOrgId?: string): string | null {
  const user = req.user!;
  if (user.role === "SUPER_ADMIN") {
    return explicitOrgId || user.organizationId || null;
  }
  if (!user.organizationId || user.organizationId.startsWith("demo-")) {
    return null;
  }
  return user.organizationId;
}

const REFERRAL_STATUSES = [
  "SUBMITTED",
  "APPLIED",
  "REVIEWING",
  "SHORTLISTED",
  "INTERVIEWING",
  "OFFERED",
  "HIRED",
  "PAID",
  "REJECTED",
  "WITHDRAWN",
] as const;

const createReferralSchema = z.object({
  organizationId: z.string().min(1).max(200).optional(),
  jobId: z.string().min(1).max(200).optional(),
  referrerName: z.string().trim().min(1, "referrerName is required").max(160),
  referrerEmail: z.string().trim().email("Valid referrerEmail is required").max(254),
  candidateName: z.string().trim().min(1, "candidateName is required").max(160),
  candidateEmail: z.string().trim().email("Valid candidateEmail is required").max(254),
  candidatePhone: z.string().trim().max(40).optional(),
  status: z.enum(REFERRAL_STATUSES).optional(),
  bonusAmount: z.number().int().nonnegative().optional(),
  notes: z.string().trim().max(2000).optional(),
});

const updateReferralSchema = z
  .object({
    status: z.enum(REFERRAL_STATUSES).optional(),
    bonusAmount: z.number().int().nonnegative().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.bonusAmount !== undefined ||
      data.notes !== undefined,
    { message: "At least one field (status, bonusAmount, or notes) is required" },
  );

router.get(
  "/",
  requireAuth,
  requireRole(...REFERRAL_ROLES),
  async (req: Request, res: Response) => {
    try {
      const user = req.user!;
      const isSuperAdmin = user.role === "SUPER_ADMIN";
      const queryOrgId =
        typeof req.query.organizationId === "string"
          ? req.query.organizationId.trim()
          : undefined;
      const orgId = resolveScopedOrgId(req, queryOrgId);

      if (!isSuperAdmin && !orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      const status =
        typeof req.query.status === "string" ? req.query.status.trim() : "";
      const jobId = typeof req.query.jobId === "string" ? req.query.jobId.trim() : "";

      const referrals = await prisma.referral.findMany({
        where: {
          ...(orgId ? { organizationId: orgId } : {}),
          ...(status ? { status: { equals: status, mode: "insensitive" } } : {}),
          ...(jobId ? { jobId } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      });

      res.status(200).json({ referrals });
    } catch (err) {
      handleRouteError(res, err, "referrals/list");
    }
  },
);

router.get(
  "/analytics",
  requireAuth,
  requireRole(...REFERRAL_ROLES),
  async (req: Request, res: Response) => {
    try {
      const user = req.user!;
      const isSuperAdmin = user.role === "SUPER_ADMIN";
      const queryOrgId =
        typeof req.query.organizationId === "string"
          ? req.query.organizationId.trim()
          : undefined;
      const orgId = resolveScopedOrgId(req, queryOrgId);

      if (!isSuperAdmin && !orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      const where = orgId ? { organizationId: orgId } : {};
      const [statusGroups, aggregate, referrals] = await Promise.all([
        prisma.referral.groupBy({
          by: ["status"],
          where,
          _count: { _all: true },
        }),
        prisma.referral.aggregate({
          where,
          _count: { _all: true },
          _sum: { bonusAmount: true },
        }),
        prisma.referral.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
      ]);

      const statusBreakdown: Record<string, number> = {};
      let hiredCount = 0;
      for (const group of statusGroups) {
        const key = group.status || "SUBMITTED";
        const count = group._count._all;
        statusBreakdown[key] = (statusBreakdown[key] ?? 0) + count;
        if (key.toUpperCase() === "HIRED" || key.toUpperCase() === "PAID") {
          hiredCount += count;
        }
      }

      res.status(200).json({
        totalReferrals: aggregate._count._all,
        hiredCount,
        totalBonusAmount: aggregate._sum.bonusAmount ?? 0,
        statusBreakdown,
        referrals,
      });
    } catch (err) {
      handleRouteError(res, err, "referrals/analytics");
    }
  },
);

router.post(
  "/",
  requireAuth,
  requireRole(...REFERRAL_ROLES),
  async (req: Request, res: Response) => {
    const parsed = createReferralSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid referral payload",
      });
      return;
    }

    const {
      organizationId: bodyOrgId,
      jobId,
      referrerName,
      referrerEmail,
      candidateName,
      candidateEmail,
      candidatePhone,
      status,
      bonusAmount,
      notes,
    } = parsed.data;

    try {
      const orgId = resolveScopedOrgId(req, bodyOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Valid organizationId is required" });
        return;
      }

      if (jobId) {
        const job = await prisma.job.findFirst({
          where: { id: jobId, organizationId: orgId, status: "ACTIVE" },
          select: { id: true },
        });
        if (!job) {
          res.status(404).json({ error: "Active job not found in this organization" });
          return;
        }
      }

      const normalizedReferrerEmail = referrerEmail.toLowerCase();
      const normalizedCandidateEmail = candidateEmail.toLowerCase();
      if (normalizedReferrerEmail === normalizedCandidateEmail) {
        res.status(400).json({ error: "Self-referrals are not permitted" });
        return;
      }

      const referralCode = await generateUniqueReferralCode();

      const referral = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`referral:${orgId}:${jobId ?? "general"}:${normalizedCandidateEmail}`}))`;
        const duplicate = await tx.referral.findFirst({
          where: {
            organizationId: orgId,
            candidateEmail: { equals: normalizedCandidateEmail, mode: "insensitive" },
            ...(jobId ? { jobId } : { jobId: null }),
          },
          select: { id: true },
        });
        if (duplicate) {
          throw Object.assign(
            new Error("This candidate has already been referred for this role"),
            { statusCode: 409 },
          );
        }

        return tx.referral.create({
          data: {
            organizationId: orgId,
            jobId: jobId ?? null,
            referrerName,
            referrerEmail: normalizedReferrerEmail,
            candidateName,
            candidateEmail: normalizedCandidateEmail,
            candidatePhone: candidatePhone || null,
            referralCode,
            status: "SUBMITTED",
            bonusAmount: bonusAmount ?? 0,
            notes: notes || null,
          },
        });
      });

      res.status(201).json({ referral });
    } catch (err) {
      handleRouteError(res, err, "referrals/create");
    }
  },
);

router.patch(
  "/:id",
  requireAuth,
  requireRole(...REFERRAL_ROLES),
  async (req: Request, res: Response) => {
    const parsed = updateReferralSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid referral update payload",
      });
      return;
    }

    const referralId = String(req.params.id);

    try {
      const existing = await prisma.referral.findUnique({
        where: { id: referralId },
      });

      if (!existing) {
        res.status(404).json({ error: "Referral not found" });
        return;
      }

      if (
        req.user!.role !== "SUPER_ADMIN" &&
        existing.organizationId !== req.user!.organizationId
      ) {
        res.status(403).json({ error: "You do not have permission to update this referral" });
        return;
      }

      if (existing.status === "PAID") {
        if (parsed.data.status !== undefined && parsed.data.status !== "PAID") {
          res.status(409).json({ error: "A paid referral cannot be reverted to another status." });
          return;
        }
        if (
          parsed.data.bonusAmount !== undefined &&
          parsed.data.bonusAmount !== existing.bonusAmount
        ) {
          res.status(409).json({ error: "Bonus amount cannot be modified after a referral is paid." });
          return;
        }
      }

      const referral = await prisma.referral.update({
        where: { id: referralId },
        data: {
          ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
          ...(parsed.data.bonusAmount !== undefined
            ? { bonusAmount: parsed.data.bonusAmount }
            : {}),
          ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
        },
      });

      res.status(200).json({ referral });
    } catch (err) {
      handleRouteError(res, err, "referrals/update");
    }
  },
);

export default router;
