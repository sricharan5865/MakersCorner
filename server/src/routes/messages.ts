import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import {
  handleRouteError,
  resolveCandidateProfileId,
  resolveOrganizationId,
} from "../lib/routeHelpers";
import { requireAuth } from "../middleware/auth";

const router = Router();

const sendMessageSchema = z.object({
  candidateId: z.string().min(1, "Candidate ID is required"),
  // Unbounded text used to be storable (#108).
  body: z.string().min(1, "Message body is required").max(4000, "Message cannot exceed 4000 characters"),
  channel: z.string().optional(),
  organizationId: z.string().optional(),
});

router.get(
  "/:candidateId",
  requireAuth,
  async (req: Request, res: Response) => {
    const candidateId = String(req.params.candidateId);
    const user = req.user!;
    const isSuperAdmin = user.role === "SUPER_ADMIN";
    const isCandidate = user.role === "CANDIDATE";

    try {
      if (isCandidate) {
        const callerCandidateId = await resolveCandidateProfileId(user);
        if (!callerCandidateId || callerCandidateId !== candidateId) {
          res.status(403).json({
            error: "You do not have permission to view these messages",
          });
          return;
        }
      } else if (!isSuperAdmin && !user.organizationId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      if (isSuperAdmin && !req.query.organizationId && !user.organizationId) {
        const latestThread = await prisma.messageThread.findFirst({
          where: { candidateId },
          orderBy: { updatedAt: "desc" },
          include: {
            messages: { orderBy: { createdAt: "asc" } },
          },
        });
        res.status(200).json({
          thread: latestThread ?? null,
          messages: latestThread?.messages ?? [],
        });
        return;
      }

      const organizationId = isCandidate || isSuperAdmin
        ? await resolveOrganizationId(
            typeof req.query.organizationId === "string"
              ? req.query.organizationId
              : user.organizationId,
          )
        : user.organizationId!;

      if (isCandidate) {
        const hasRelationship = await prisma.application.findFirst({
          where: { candidateId, job: { organizationId } },
          select: { id: true },
        });
        if (!hasRelationship) {
          res.status(403).json({
            error: "You do not have an active application with this organization",
          });
          return;
        }
      }

      const thread = await prisma.messageThread.findUnique({
        where: {
          candidateId_organizationId: { candidateId, organizationId },
        },
        include: {
          messages: { orderBy: { createdAt: "asc" } },
        },
      });

      res.status(200).json({
        thread: thread ?? null,
        messages: thread?.messages ?? [],
      });
    } catch (err) {
      handleRouteError(res, err, "messages/get");
    }
  },
);

router.post("/", requireAuth, async (req: Request, res: Response) => {
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid message payload",
    });
    return;
  }

  const data = parsed.data;
  const user = req.user!;
  const isSuperAdmin = user.role === "SUPER_ADMIN";
  const isCandidate = user.role === "CANDIDATE";
  const senderRole = isCandidate ? "candidate" : "recruiter";

  try {
    if (isCandidate) {
      const callerCandidateId = await resolveCandidateProfileId(user);
      if (!callerCandidateId || callerCandidateId !== data.candidateId) {
        res.status(403).json({
          error: "You do not have permission to send messages for this candidate",
        });
        return;
      }
    } else if (!isSuperAdmin && !user.organizationId) {
      res.status(403).json({ error: "Organization membership is required" });
      return;
    }

    const candidate = await prisma.candidateProfile.findUnique({
      where: { id: data.candidateId },
      select: { id: true },
    });
    if (!candidate) {
      res.status(404).json({ error: "Candidate not found" });
      return;
    }

    const organizationId = isCandidate || isSuperAdmin
      ? await resolveOrganizationId(
          data.organizationId || user.organizationId,
        )
      : user.organizationId!;

    if (!isSuperAdmin) {
      const hasRelationship = await prisma.application.findFirst({
        where: { candidateId: data.candidateId, job: { organizationId } },
        select: { id: true },
      });
      if (!hasRelationship) {
        res.status(403).json({
          error: isCandidate
            ? "You can only message organizations you have applied to"
            : "You can only message candidates who have applied to your organization",
        });
        return;
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const thread = await tx.messageThread.upsert({
        where: {
          candidateId_organizationId: {
            candidateId: data.candidateId,
            organizationId,
          },
        },
        update: {
          channel: data.channel?.trim() || undefined,
        },
        create: {
          candidateId: data.candidateId,
          organizationId,
          channel: data.channel?.trim() || "WhatsApp",
        },
      });

      const message = await tx.message.create({
        data: {
          threadId: thread.id,
          senderId: user.id,
          senderRole,
          body: data.body.trim(),
        },
      });

      return { thread, message };
    });

    res.status(201).json(result);
  } catch (err) {
    handleRouteError(res, err, "messages/send");
  }
});

export default router;
