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
import { notifyOrgRoles, notifySuperAdmins, notifyUser } from "../services/notificationService";
import { sendDirectEmail } from "../services/emailAutomation";
import { enqueueOutboxEvent, processPendingOutboxBatch } from "../lib/outboxWorker";
import {
  applyApplicationStageTransition,
  NoOpeningsError as SharedNoOpeningsError,
} from "../lib/stageTransitions";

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
  applicationId: z.string().min(1, "Application is required").max(200),
  candidateName: z.string().min(1).max(120).optional(),
  candidateId: z.string().max(100).optional(),
  roleTitle: z.string().min(1).max(160).optional(),
  compensation: z.string().min(1, "Compensation is required").max(120),
  joiningDate: z.string().min(1, "Joining date is required").max(60),
  jobId: z.string().max(100).optional(),
  status: z.enum(OFFER_STATUSES).optional(),
  organizationId: z.string().max(100).optional(),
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
      if (user.role === "INTERVIEWER") {
        res.status(403).json({ error: "Insufficient permissions to view compensation offers" });
        return;
      }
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
      const targetApp = await prisma.application.findUnique({
        where: { id: data.applicationId },
        select: { job: { select: { organizationId: true } } },
      });
      const organizationId = isSuperAdmin
        ? targetApp?.job.organizationId ??
          (await resolveOrganizationId(
            data.organizationId || req.user?.organizationId,
          ))
        : req.user!.organizationId!;
      const actorId = await resolveActorId(req.user);

      let validJobId: string | null = null;
      let validCandidateId: string | null = null;
      let validApplicationId: string | null = null;

      // A joining date must be a real, future YYYY-MM-DD date.
      const trimmedJoining = data.joiningDate.trim();
      const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedJoining);
      const joining = ymdMatch
        ? new Date(`${ymdMatch[1]}-${ymdMatch[2]}-${ymdMatch[3]}T00:00:00.000Z`)
        : new Date(trimmedJoining);
      if (Number.isNaN(joining.getTime())) {
        res.status(400).json({ error: "joiningDate must be a valid date (YYYY-MM-DD)" });
        return;
      }
      const todayUtcMidnight = new Date();
      todayUtcMidnight.setUTCHours(0, 0, 0, 0);
      if (joining.getTime() < todayUtcMidnight.getTime()) {
        res.status(400).json({ error: "joiningDate cannot be in the past" });
        return;
      }

      const offer = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Application" WHERE id = ${data.applicationId} FOR UPDATE`;
        const app = await tx.application.findUnique({
          where: { id: data.applicationId },
          select: {
            id: true,
            stage: true,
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
        if (!app || app.job.organizationId !== organizationId) {
          throw Object.assign(new Error("Application not found"), { statusCode: 404 });
        }
        if (["Rejected", "Withdrawn", "Hired", "Joined"].includes(app.stage)) {
          throw Object.assign(
            new Error(`Cannot create an offer for an application in "${app.stage}" stage`),
            { statusCode: 409 },
          );
        }
        const existingActiveOffer = await tx.offer.findFirst({
          where: {
            applicationId: app.id,
            status: { in: ["Pending Approval", "Offer Released", "Accepted"] },
          },
          select: { id: true, status: true },
        });
        if (existingActiveOffer) {
          throw Object.assign(
            new Error(`An active offer (${existingActiveOffer.status}) already exists for this application`),
            { statusCode: 409 },
          );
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
        (!EMPLOYER_ROLES.has(user.role) || user.role === "INTERVIEWER" || existing.organizationId !== user.organizationId)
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

      const { offer, statusChanged } = await prisma.$transaction(async (tx) => {
        // Lock the offer row so concurrent Accept requests cannot double-decrement job.openings.
        await tx.$queryRaw`SELECT id FROM "Offer" WHERE id = ${offerId} FOR UPDATE`;
        const locked = await tx.offer.findUnique({
          where: { id: offerId },
          select: { status: true, expiresAt: true },
        });
        if (!locked) {
          throw Object.assign(new Error("Offer not found"), { statusCode: 404 });
        }
        if (locked.status === nextStatus) {
          const current = await tx.offer.findUniqueOrThrow({
            where: { id: offerId },
            include: {
              job: { select: { id: true, title: true } },
              organization: { select: { id: true, name: true } },
            },
          });
          return { offer: current, statusChanged: false };
        }
        const allowed = ALLOWED_OFFER_TRANSITIONS[locked.status];
        if (!allowed || !allowed.has(nextStatus)) {
          throw Object.assign(
            new Error(`Cannot transition offer from "${locked.status}" to "${nextStatus}"`),
            { statusCode: 400 },
          );
        }
        if (
          nextStatus === "Accepted" &&
          locked.expiresAt &&
          locked.expiresAt.getTime() < Date.now()
        ) {
          throw Object.assign(
            new Error("This offer has expired and can no longer be accepted"),
            { statusCode: 410 },
          );
        }
        existing.status = locked.status;

        const updated = await tx.offer.update({
          where: { id: offerId },
          data: {
            status: nextStatus,
            ...(nextStatus === "Accepted" ? { acceptedAt: new Date() } : {}),
          },
          include: {
            job: { select: { id: true, title: true } },
            organization: { select: { id: true, name: true } },
          },
        });

        // Keep the linked application's pipeline stage in sync via the shared
        // transaction-aware transition service (locks Application/Job, writes history,
        // and prevents consuming a second opening if already Hired/Joined).
        if (updated.applicationId) {
          const nextStage =
            updated.status === "Offer Released"
              ? "Offer Released"
              : updated.status === "Accepted"
                ? "Hired"
                : updated.status === "Declined"
                  ? "Withdrawn"
                  : updated.status === "Revoked"
                    ? "Shortlisted"
                    : null;
          if (nextStage) {
            const linkedApp = await tx.application.findUnique({
              where: { id: updated.applicationId },
              select: { stage: true },
            });
            // Guard revocations so revoking an offer never reverts an already-Hired/Joined candidate (#29).
            const shouldRevert =
              updated.status !== "Revoked" ||
              linkedApp?.stage === "Offer Released" ||
              linkedApp?.stage === "Offer Extended";
            if (shouldRevert) {
              await applyApplicationStageTransition(tx, {
                applicationId: updated.applicationId,
                toStage: nextStage,
                actorId,
                actorEmail: req.user?.email ?? null,
                note: `Offer status updated to ${updated.status}`,
                reason:
                  updated.status === "Accepted"
                    ? "OFFER_ACCEPTED"
                    : updated.status === "Declined"
                      ? "OFFER_DECLINED"
                      : updated.status === "Offer Released"
                        ? "OFFER_RELEASED"
                        : "OFFER_REVOKED",
                offerId: updated.id,
                allowTerminalExit: false,
              });
            }
          }
        }

        // Persist offer.accepted in the transactional outbox so restarts cannot lose onboarding tasks.
        if (updated.status === "Accepted" && updated.applicationId && updated.candidateId) {
          await enqueueOutboxEvent(tx, "offer.accepted", {
            offerId: updated.id,
            applicationId: updated.applicationId,
            candidateId: updated.candidateId,
            organizationId: updated.organizationId,
            roleTitle: updated.roleTitle,
            candidateName: updated.candidateName,
          });
        }

        if (updated.status === "Accepted" || updated.status === "Declined") {
          const maxVer = await tx.offerVersion.aggregate({
            where: { offerId: updated.id },
            _max: { version: true },
          });
          await tx.offerVersion.create({
            data: {
              offerId: updated.id,
              version: (maxVer._max.version ?? 0) + 1,
              compensation: updated.compensation,
              joiningDate: updated.joiningDate,
              status: updated.status,
              createdById: req.user?.id ?? null,
            },
          });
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

        return { offer: updated, statusChanged: true };
      });

      if (statusChanged && offer.status === "Offer Released" && offer.candidateId) {
        const candProfile = await prisma.candidateProfile.findUnique({
          where: { id: offer.candidateId },
          select: { userId: true, user: { select: { email: true, fullName: true } } },
        });
        if (candProfile?.userId) {
          void notifyUser(candProfile.userId, {
            organizationId: offer.organizationId,
            category: "OFFER",
            title: `Offer released: ${offer.roleTitle}`,
            detail: `${offer.organization?.name || "Employer"} sent you an offer (${offer.compensation}). Review and respond.`,
            to: "/candidate/offers",
          });
        }
        if (candProfile?.user?.email) {
          void sendDirectEmail({
            organizationId: offer.organizationId,
            toEmail: candProfile.user.email,
            subject: `Offer letter: ${offer.roleTitle} at ${offer.organization?.name || "MakersCorner"}`,
            body: `Hi ${candProfile.user.fullName || offer.candidateName},\n\nCongratulations! ${offer.organization?.name || "An employer"} has released an offer for ${offer.roleTitle} (${offer.compensation}).\n\nPlease log in to MakersCorner to review, download, and respond to your offer.`,
            templateKey: "offer_released",
          }).catch((err) => {
            console.warn("[offers] Failed to send offer released email:", err);
          });
        }
      } else if (statusChanged && offer.status === "Revoked" && offer.candidateId) {
        const candProfile = await prisma.candidateProfile.findUnique({
          where: { id: offer.candidateId },
          select: { userId: true, user: { select: { email: true, fullName: true } } },
        });
        if (candProfile?.userId) {
          void notifyUser(candProfile.userId, {
            organizationId: offer.organizationId,
            category: "OFFER",
            title: `Offer revoked: ${offer.roleTitle}`,
            detail: `${offer.organization?.name || "Employer"} withdrew this offer.`,
            to: "/candidate/offers",
          });
        }
        if (candProfile?.user?.email) {
          void sendDirectEmail({
            organizationId: offer.organizationId,
            toEmail: candProfile.user.email,
            subject: `Offer update: ${offer.roleTitle}`,
            body: `Hi ${candProfile.user.fullName || offer.candidateName},\n\nYour offer for ${offer.roleTitle} at ${offer.organization?.name || "the employer"} has been withdrawn. Please log in to MakersCorner for details.`,
            templateKey: "offer_revoked",
          }).catch((err) => {
            console.warn("[offers] Failed to send offer revoked email:", err);
          });
        }
      } else if (statusChanged && (offer.status === "Accepted" || offer.status === "Declined")) {
        if (offer.status === "Accepted" && offer.applicationId && offer.candidateId) {
          // Kick the durable outbox worker promptly after commit; failures are retried automatically.
          void processPendingOutboxBatch(10).catch((err) => {
            console.warn("[offers] Failed to kick outbox worker:", err);
          });
        }
        void notifyOrgRoles(offer.organizationId, ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"], {
          category: "OFFER",
          title: `Offer ${offer.status.toLowerCase()}: ${offer.roleTitle}`,
          detail: `${offer.candidateName} has ${offer.status.toLowerCase()} the offer.`,
          to: "/employer/offers",
        });
        void notifySuperAdmins({
          category: "OFFER",
          title: `Offer ${offer.status.toLowerCase()} · ${offer.organization?.name || "Organization"}`,
          detail: `${offer.candidateName} — ${offer.roleTitle}`,
          to: "/admin/analytics",
        });
      }

      res.status(200).json({ offer });
    } catch (err) {
      if (err instanceof SharedNoOpeningsError) {
        res.status(400).json({ error: err.message });
        return;
      }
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
      // A pending or revoked letter is not an active offer for the candidate.
      if (offer.status === "Pending Approval" || offer.status === "Revoked") {
        res.status(404).json({ error: "Offer letter not found" });
        return;
      }
    } else if (
      user.role !== "SUPER_ADMIN" &&
      (user.role === "INTERVIEWER" || offer.organizationId !== user.organizationId)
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
