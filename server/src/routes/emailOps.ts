import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import {
  getOrgEmailTemplates,
  sendDirectEmail,
  sendTemplatedEmail,
  type EmailAttachment,
} from "../services/emailAutomation";
import { generateOfferLetterBuffer } from "../services/offerDocxGenerator";

const router = Router();

const ALLOWED_EMAIL_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
] as const;

const updateTemplateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  subject: z.string().min(1).max(300).optional(),
  body: z.string().min(1).max(10000).optional(),
  isActive: z.boolean().optional(),
  organizationId: z.string().optional(),
});

const sendEmailSchema = z.object({
  candidateId: z.string().optional(),
  toEmail: z.string().email("Valid recipient email is required"),
  subject: z.string().max(300).optional(),
  body: z.string().max(15000).optional(),
  templateKey: z.string().max(100).optional(),
  variables: z.record(z.string(), z.string()).optional(),
  organizationId: z.string().optional(),
});

const sendOfferEmailSchema = z.object({
  toEmail: z.string().email().optional(),
  subject: z.string().max(300).optional(),
  body: z.string().max(15000).optional(),
});

const ALLOWED_TEMPLATE_EDITOR_ROLES = ["COMPANY_ADMIN", "SUPER_ADMIN"] as const;

/**
 * The mail endpoint is not an open relay: a recipient must be someone the org
 * already has a relationship with (staff, applicant, interview candidate,
 * offer recipient or a candidate it sourced).
 */
async function isKnownRecipient(orgId: string, email: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;

  const staff = await prisma.user.findFirst({
    where: { email: { equals: normalized, mode: "insensitive" }, organizationId: orgId },
    select: { id: true },
  });
  if (staff) return true;

  const candidateUser = await prisma.user.findFirst({
    where: { email: { equals: normalized, mode: "insensitive" } },
    select: { candidateProfile: { select: { id: true } } },
  });
  const candidateId = candidateUser?.candidateProfile?.id;
  if (!candidateId) return false;

  return candidateBelongsToOrg(candidateId, orgId);
}

async function candidateBelongsToOrg(candidateId: string, orgId: string): Promise<boolean> {
  const relationship = await prisma.candidateProfile.findFirst({
    where: {
      id: candidateId,
      OR: [
        { applications: { some: { job: { organizationId: orgId } } } },
        { interviews: { some: { organizationId: orgId } } },
        { offers: { some: { organizationId: orgId } } },
        { user: { organizationId: orgId } },
      ],
    },
    select: { id: true },
  });
  return Boolean(relationship);
}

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

router.get(
  "/templates",
  requireAuth,
  requireRole(...ALLOWED_EMAIL_ROLES),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId : undefined;
      const orgId = resolveScopedOrgId(req.user!, requestedOrgId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      const templates = await getOrgEmailTemplates(orgId);
      res.status(200).json({ templates });
    } catch (err) {
      handleRouteError(res, err, "email/get-templates");
    }
  },
);

router.put(
  "/templates/:key",
  requireAuth,
  requireRole(...ALLOWED_TEMPLATE_EDITOR_ROLES),
  async (req: Request, res: Response) => {
    const parsed = updateTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid email template payload",
      });
      return;
    }

    try {
      const key = String(req.params.key || "").trim();
      if (!key) {
        res.status(400).json({ error: "Template key is required" });
        return;
      }

      const data = parsed.data;
      const orgId = resolveScopedOrgId(req.user!, data.organizationId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      await getOrgEmailTemplates(orgId);

      const existing = await prisma.emailTemplate.findUnique({
        where: { organizationId_key: { organizationId: orgId, key } },
      });

      if (!existing && (!data.subject || !data.body)) {
        res.status(400).json({
          error: "Subject and body are required when creating a new email template",
        });
        return;
      }

      const template = existing
        ? await prisma.emailTemplate.update({
            where: { id: existing.id },
            data: {
              ...(data.name !== undefined ? { name: data.name } : {}),
              ...(data.subject !== undefined ? { subject: data.subject } : {}),
              ...(data.body !== undefined ? { body: data.body } : {}),
              ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
            },
          })
        : await prisma.emailTemplate.create({
            data: {
              organizationId: orgId,
              key,
              name: data.name || key,
              subject: data.subject!,
              body: data.body!,
              isActive: data.isActive ?? true,
            },
          });

      res.status(200).json({ template });
    } catch (err) {
      handleRouteError(res, err, "email/update-template");
    }
  },
);

router.post(
  "/send",
  requireAuth,
  requireRole(...ALLOWED_EMAIL_ROLES),
  async (req: Request, res: Response) => {
    const parsed = sendEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid email payload",
      });
      return;
    }

    try {
      const data = parsed.data;
      const orgId = resolveScopedOrgId(req.user!, data.organizationId);
      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      if (!data.templateKey && (!data.subject?.trim() || !data.body?.trim())) {
        res.status(400).json({
          error: "Either templateKey or both subject and body are required",
        });
        return;
      }

      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { name: true },
      });

      // Resolve the real recipient. A candidateId is authoritative, so a
      // caller cannot pair someone else's profile with an arbitrary address.
      let candidateName: string | undefined;
      let toEmail = data.toEmail.trim();

      if (data.candidateId) {
        const candidate = await prisma.candidateProfile.findUnique({
          where: { id: data.candidateId },
          include: { user: { select: { fullName: true, email: true } } },
        });
        if (!candidate) {
          res.status(404).json({ error: "Candidate not found" });
          return;
        }
        if (!(await candidateBelongsToOrg(candidate.id, orgId))) {
          res.status(403).json({
            error: "This candidate is not part of your organization's pipeline",
          });
          return;
        }
        candidateName = candidate.user.fullName;
        toEmail = candidate.user.email;
      } else if (!(await isKnownRecipient(orgId, toEmail))) {
        res.status(403).json({
          ok: false,
          error:
            "Recipient is not a candidate or team member of your organization. Add them to a job or candidate pool first.",
        });
        return;
      }

      const result = data.templateKey
        ? await sendTemplatedEmail({
            organizationId: orgId,
            toEmail,
            templateKey: data.templateKey,
            candidateId: data.candidateId ?? null,
            subjectOverride: data.subject,
            bodyOverride: data.body,
            variables: {
              candidateName,
              companyName: org?.name,
              ...data.variables,
            },
          })
        : await sendDirectEmail({
            organizationId: orgId,
            candidateId: data.candidateId ?? null,
            toEmail,
            subject: data.subject!.trim(),
            body: data.body!.trim(),
          });

      if (!result.ok) {
        res.status(503).json(result);
        return;
      }

      res.status(200).json(result);
    } catch (err) {
      handleRouteError(res, err, "email/send");
    }
  },
);

router.post(
  "/send-offer/:offerId",
  requireAuth,
  requireRole(...ALLOWED_EMAIL_ROLES),
  async (req: Request, res: Response) => {
    const parsed = sendOfferEmailSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid send-offer payload",
      });
      return;
    }

    try {
      const offerId = String(req.params.offerId || "").trim();
      const offer = await prisma.offer.findUnique({
        where: { id: offerId },
        include: {
          organization: { select: { name: true } },
          job: { select: { title: true } },
          candidate: {
            include: { user: { select: { email: true, fullName: true } } },
          },
          application: { select: { trackingId: true } },
        },
      });

      if (!offer) {
        res.status(404).json({ error: "Offer not found" });
        return;
      }

      if (
        req.user!.role !== "SUPER_ADMIN" &&
        offer.organizationId !== req.user!.organizationId
      ) {
        res.status(403).json({
          error: "You do not have permission to email this offer letter",
        });
        return;
      }

      const candidateEmail = offer.candidate?.user?.email?.trim() || "";
      const requestedTo = parsed.data.toEmail?.trim().toLowerCase() || "";
      if (requestedTo && requestedTo !== candidateEmail.toLowerCase()) {
        res.status(400).json({
          ok: false,
          error: "Offer letters can only be sent to the candidate on the offer",
        });
        return;
      }

      const toEmail = candidateEmail;
      if (!toEmail) {
        res.status(400).json({
          ok: false,
          error: "Candidate email address is required to send offer letter",
        });
        return;
      }

      const attachments: EmailAttachment[] = [];
      try {
        const buffer = await generateOfferLetterBuffer({
          candidateName: offer.candidateName,
          roleTitle: offer.roleTitle,
          compensation: offer.compensation,
          joiningDate: offer.joiningDate,
          organizationName: offer.organization?.name,
        });
        const safeName =
          offer.candidateName
            .replace(/[^a-zA-Z0-9_-]+/g, "_")
            .replace(/^_+|_+$/g, "") || "Candidate";
        attachments.push({
          filename: `Offer_Letter_${safeName}.docx`,
          content: buffer,
          contentType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
      } catch (docErr) {
        console.warn("[email/send-offer] Offer DOCX generation skipped:", docErr);
      }

      const result = await sendTemplatedEmail({
        organizationId: offer.organizationId,
        toEmail,
        templateKey: "offer",
        candidateId: offer.candidateId ?? null,
        subjectOverride: parsed.data.subject,
        bodyOverride: parsed.data.body,
        variables: {
          candidateName: offer.candidateName,
          jobTitle: offer.roleTitle || offer.job?.title || "the role",
          companyName: offer.organization?.name || "our team",
          trackingId: offer.application?.trackingId || offer.id,
        },
        attachments,
      });

      if (!result.ok) {
        res.status(503).json({ ...result, attachedDocx: attachments.length > 0 });
        return;
      }

      res.status(200).json({ ...result, attachedDocx: attachments.length > 0 });
    } catch (err) {
      handleRouteError(res, err, "email/send-offer");
    }
  },
);

router.get(
  "/logs",
  requireAuth,
  requireRole(...ALLOWED_EMAIL_ROLES),
  async (req: Request, res: Response) => {
    try {
      const requestedOrgId =
        typeof req.query.organizationId === "string" ? req.query.organizationId : undefined;
      const orgId = resolveScopedOrgId(req.user!, requestedOrgId);

      if (req.user!.role !== "SUPER_ADMIN" && !orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      const limit = Math.min(
        200,
        Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50),
      );
      const statusFilter =
        typeof req.query.status === "string" && req.query.status.trim()
          ? req.query.status.trim().toUpperCase()
          : undefined;

      const logs = await prisma.emailLog.findMany({
        where: {
          ...(orgId ? { organizationId: orgId } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: limit,
      });

      res.status(200).json({ logs });
    } catch (err) {
      handleRouteError(res, err, "email/logs");
    }
  },
);

export default router;
