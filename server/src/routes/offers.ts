import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import {
  handleRouteError,
  resolveActorId,
  resolveCandidateProfileId,
  resolveOrganizationId,
} from "../lib/routeHelpers";
import { EMPLOYER_ROLES } from "../lib/roles";
import { requireAuth, requireRole } from "../middleware/auth";
import { generateOfferLetterBuffer } from "../services/offerDocxGenerator";

const router = Router();

const OFFER_STATUSES = [
  "Pending Approval",
  "Offer Released",
  "Accepted",
  "Declined",
  "Revoked",
] as const;

const ALLOWED_OFFER_TRANSITIONS: Record<string, Set<string>> = {
  "Pending Approval": new Set(["Offer Released", "Revoked"]),
  "Offer Released": new Set(["Accepted", "Declined", "Revoked"]),
  Accepted: new Set([]),
  Declined: new Set([]),
  Revoked: new Set([]),
};

const createOfferSchema = z.object({
  applicationId: z.string().min(1, "Application is required"),
  candidateName: z.string().min(1).max(120).optional(),
  candidateId: z.string().optional(),
  roleTitle: z.string().min(1).max(160).optional(),
  compensation: z.string().min(1, "Compensation is required").max(120),
  joiningDate: z.string().min(1, "Joining date is required").max(60),
  jobId: z.string().optional(),
  status: z.enum(OFFER_STATUSES).optional(),
  organizationId: z.string().optional(),
});

const updateOfferStatusSchema = z.object({
  status: z.enum(OFFER_STATUSES),
});

router.get("/", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50));
    const skip = (page - 1) * limit;
    let whereClause: Record<string, unknown> = {};

    if (user.role === "SUPER_ADMIN") {
      whereClause = {};
    } else if (user.role === "CANDIDATE") {
      const candidateId = await resolveCandidateProfileId(user);
      if (!candidateId) {
        res.status(200).json({ offers: [], page, limit, total: 0 });
        return;
      }
      // Internally pending offers are not the candidate's business (#69).
      whereClause = {
        candidateId,
        status: { in: ["Offer Released", "Accepted", "Declined", "Revoked"] },
      };
    } else if (EMPLOYER_ROLES.has(user.role)) {
      if (!user.organizationId || user.organizationId.startsWith("demo-")) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      whereClause = { organizationId: user.organizationId };
    } else {
      res.status(403).json({ error: "Insufficient permissions for this action" });
      return;
    }

    const [offers, total] = await Promise.all([
      prisma.offer.findMany({
        where: whereClause,
        include: {
          job: { select: { id: true, title: true, department: true } },
          organization: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.offer.count({ where: whereClause }),
    ]);

    res.status(200).json({ offers, page, limit, total });
  } catch (err) {
    handleRouteError(res, err, "offers/list");
  }
});

router.post(
  "/",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = createOfferSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid offer payload",
      });
      return;
    }

    const data = parsed.data;
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    if (!isSuperAdmin && !req.user!.organizationId) {
      res.status(403).json({
        error: "Organization membership is required to create an offer",
      });
      return;
    }

    try {
      const organizationId = isSuperAdmin
        ? await resolveOrganizationId(
            data.organizationId || req.user?.organizationId,
          )
        : req.user!.organizationId!;
      const actorId = await resolveActorId(req.user);

      let validJobId: string | null = null;
      let validCandidateId: string | null = null;
      let validApplicationId: string | null = null;

      // A joining date must be a real, future date: it used to be free text.
      const joining = new Date(data.joiningDate.trim());
      if (Number.isNaN(joining.getTime())) {
        res.status(400).json({ error: "joiningDate must be a valid date (YYYY-MM-DD)" });
        return;
      }
      if (joining.getTime() < Date.now() - 24 * 60 * 60 * 1000) {
        res.status(400).json({ error: "joiningDate cannot be in the past" });
        return;
      }

      const app = await prisma.application.findUnique({
        where: { id: data.applicationId },
        select: {
          id: true,
          jobId: true,
          candidateId: true,
          candidate: {
            select: {
              id: true,
              user: { select: { fullName: true } },
            },
          },
          job: {
            select: {
              id: true,
              title: true,
              organizationId: true,
            },
          },
        },
      });
      if (!app || (!isSuperAdmin && app.job.organizationId !== organizationId)) {
        res.status(404).json({ error: "Application not found" });
        return;
      }
      validApplicationId = app.id;
      validJobId = app.jobId;
      validCandidateId = app.candidateId;
      const resolvedCandidateName =
        app.candidate?.user?.fullName?.trim() ||
        data.candidateName?.trim() ||
        "Candidate";
      const resolvedRoleTitle =
        app.job.title?.trim() || data.roleTitle?.trim() || "Role";

      const offer = await prisma.$transaction(async (tx) => {
        const created = await tx.offer.create({
          data: {
            organizationId,
            jobId: validJobId,
            candidateId: validCandidateId,
            applicationId: validApplicationId,
            candidateName: resolvedCandidateName,
            roleTitle: resolvedRoleTitle,
            compensation: data.compensation.trim(),
            joiningDate: joining.toISOString().slice(0, 10),
            // Offers always start pending approval; a client could previously
            // create one already "Accepted" (#65).
            status: "Pending Approval",
          },
          include: {
            job: { select: { id: true, title: true } },
            organization: { select: { id: true, name: true } },
          },
        });

        await tx.auditLog.create({
          data: {
            actorId,
            action: "OFFER_CREATED",
            targetType: "Offer",
            targetId: created.id,
            metadata: {
              candidateName: created.candidateName,
              roleTitle: created.roleTitle,
              status: created.status,
              actorEmail: req.user?.email ?? null,
            },
          },
        });

        return created;
      });

      res.status(201).json({ offer });
    } catch (err) {
      handleRouteError(res, err, "offers/create");
    }
  },
);

router.patch(
  "/:id/status",
  requireAuth,
  async (req: Request, res: Response) => {
    const parsed = updateOfferStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid offer status payload",
      });
      return;
    }

    const offerId = String(req.params.id);
    const nextStatus = parsed.data.status;
    const user = req.user!;

    try {
      const existing = await prisma.offer.findUnique({
        where: { id: offerId },
        select: { id: true, organizationId: true, candidateId: true, status: true },
      });

      if (!existing) {
        res.status(404).json({ error: "Offer not found" });
        return;
      }

      const isCandidate = user.role === "CANDIDATE";
      if (isCandidate) {
        const callerCandidateId = await resolveCandidateProfileId(user);
        if (!callerCandidateId || existing.candidateId !== callerCandidateId) {
          res.status(403).json({ error: "You do not have permission to respond to this offer" });
          return;
        }
        if (nextStatus !== "Accepted" && nextStatus !== "Declined") {
          res.status(403).json({ error: "Candidates can only accept or decline an offer" });
          return;
        }
      } else if (
        user.role !== "SUPER_ADMIN" &&
        (!EMPLOYER_ROLES.has(user.role) || existing.organizationId !== user.organizationId)
      ) {
        res.status(403).json({
          error: "You do not have permission to update this offer",
        });
        return;
      }

      // Accept/decline is the candidate's decision; an employer recording it
      // would be impersonating them.
      if (!isCandidate && (nextStatus === "Accepted" || nextStatus === "Declined")) {
        res.status(403).json({
          error: "Only the candidate can accept or decline an offer",
        });
        return;
      }

      if (existing.status !== nextStatus) {
        // A missing transition entry must deny, not allow every move (#66).
        const allowed = ALLOWED_OFFER_TRANSITIONS[existing.status];
        if (!allowed || !allowed.has(nextStatus)) {
          res.status(400).json({
            error: `Cannot transition offer from "${existing.status}" to "${nextStatus}"`,
          });
          return;
        }
      }

      const actorId = await resolveActorId(req.user);

      const offer = await prisma.$transaction(async (tx) => {
        const updated = await tx.offer.update({
          where: { id: offerId },
          data: { status: nextStatus },
          include: {
            job: { select: { id: true, title: true } },
            organization: { select: { id: true, name: true } },
          },
        });

        // Keep the linked application's pipeline stage in sync, otherwise an
        // accepted offer leaves the candidate stranded in an earlier stage.
        if (updated.applicationId && existing.status !== updated.status) {
          const nextStage =
            updated.status === "Offer Released"
              ? "Offer Released"
              : updated.status === "Accepted"
                ? "Hired"
                : updated.status === "Declined"
                  ? "Rejected"
                  : updated.status === "Revoked"
                    ? "Shortlisted"
                    : null;
          if (nextStage) {
            const app = await tx.application.update({
              where: { id: updated.applicationId },
              data: { stage: nextStage },
            });

            // Accepting an offer is a hire: consume a requisition seat.
            // Revoking a previously accepted offer gives it back.
            const becameHired =
              updated.status === "Accepted" && existing.status !== "Accepted";
            const wasHired = existing.status === "Accepted";
            if (becameHired || (wasHired && updated.status !== "Accepted")) {
              const job = await tx.job.findUnique({
                where: { id: app.jobId },
                select: { openings: true, title: true },
              });
              if (job) {
                const openings = becameHired
                  ? Math.max(0, job.openings - 1)
                  : job.openings + 1;
                await tx.job.update({
                  where: { id: app.jobId },
                  data: {
                    openings,
                    ...(becameHired && openings === 0
                      ? { status: "CLOSED" }
                      : !becameHired && job.openings === 0
                        ? { status: "ACTIVE" }
                        : {}),
                  },
                });
                await tx.auditLog.create({
                  data: {
                    actorId,
                    action: "JOB_OPENINGS_UPDATED",
                    targetType: "Job",
                    targetId: app.jobId,
                    metadata: {
                      title: job.title,
                      openings,
                      reason: becameHired ? "OFFER_ACCEPTED" : "OFFER_REVOKED",
                      offerId: updated.id,
                      actorEmail: req.user?.email ?? null,
                    },
                  },
                });
              }
            }
          }
        }

        await tx.auditLog.create({
          data: {
            actorId,
            action: "OFFER_STATUS_UPDATED",
            targetType: "Offer",
            targetId: updated.id,
            metadata: {
              status: updated.status,
              actorEmail: req.user?.email ?? null,
            },
          },
        });

        return updated;
      });

      res.status(200).json({ offer });
    } catch (err) {
      handleRouteError(res, err, "offers/update-status");
    }
  },
);

router.get("/:id/document", requireAuth, async (req: Request, res: Response) => {
  const offerId = String(req.params.id);
  const user = req.user!;
  try {
    const offer = await prisma.offer.findUnique({
      where: { id: offerId },
      include: { organization: { select: { name: true } } },
    });
    if (!offer) {
      res.status(404).json({ error: "Offer not found" });
      return;
    }

    if (user.role === "CANDIDATE") {
      const candidateId = await resolveCandidateProfileId(user);
      if (!candidateId || offer.candidateId !== candidateId) {
        res.status(403).json({ error: "You do not have permission to download this offer letter" });
        return;
      }
      // A pending, internally-reviewed letter is not a released offer.
      if (offer.status === "Pending Approval") {
        res.status(404).json({ error: "Offer letter is not available yet" });
        return;
      }
    } else if (
      user.role !== "SUPER_ADMIN" &&
      offer.organizationId !== user.organizationId
    ) {
      res.status(403).json({ error: "You do not have permission to download this offer letter" });
      return;
    }

    const buffer = await generateOfferLetterBuffer({
      candidateName: offer.candidateName,
      roleTitle: offer.roleTitle,
      compensation: offer.compensation,
      joiningDate: offer.joiningDate,
      organizationName: offer.organization?.name,
    });
    // A non-Latin name used to collapse to an empty filename (#68).
    const safeName =
      offer.candidateName.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") ||
      "Candidate";
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Offer_Letter_${safeName}.docx"`,
    );
    res.status(200).send(buffer);
  } catch (err) {
    handleRouteError(res, err, "offers/document");
  }
});

export default router;
