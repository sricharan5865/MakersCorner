import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { roleRank } from "../lib/roles";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();

class SeatLimitError extends Error {
  readonly seatsTotal: number;
  constructor(seatsTotal: number) {
    super("Seat limit reached");
    this.name = "SeatLimitError";
    this.seatsTotal = seatsTotal;
  }
}

const TEAM_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "INTERVIEWER",
  "COMPANY_ADMIN",
] as const;

const createTeamMemberSchema = z.object({
  fullName: z.string().trim().min(1, "Full name is required").max(120),
  email: z.string().trim().email("Valid work email is required").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .refine((pw) => Buffer.byteLength(pw, "utf8") <= 72, {
      message: "Password is too long (max 72 bytes)",
    }),
  role: z.enum(TEAM_ROLES),
  organizationId: z.string().optional(),
});

router.get(
  "/",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    try {
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
      const orgId = isSuperAdmin && typeof req.query.organizationId === "string"
        ? req.query.organizationId
        : req.user!.organizationId;

      if (!orgId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }

      const [organization, members] = await Promise.all([
        prisma.organization.findUnique({
          where: { id: orgId },
          select: { id: true, name: true, seatsUsed: true, seatsTotal: true, plan: true },
        }),
        prisma.user.findMany({
          where: { organizationId: orgId },
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
            isActive: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        }),
      ]);

      res.status(200).json({ organization, members });
    } catch (err) {
      handleRouteError(res, err, "team/list");
    }
  },
);

router.post(
  "/",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = createTeamMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid team member payload",
      });
      return;
    }

    const data = parsed.data;
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = isSuperAdmin && data.organizationId
      ? data.organizationId
      : req.user!.organizationId;

    if (!orgId) {
      res.status(403).json({ error: "Enterprise organization membership is required" });
      return;
    }

    const normalizedEmail = data.email.toLowerCase().trim();

    try {
      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { id: true, name: true, seatsTotal: true, status: true },
      });
      if (!org) {
        res.status(404).json({ error: "Organization not found" });
        return;
      }

      // Suspended/pending organizations must not gain new members (#35).
      if (org.status !== "ACTIVE" && org.status !== "TRIAL") {
        res.status(403).json({
          error:
            org.status === "SUSPENDED"
              ? "Your organization is suspended and cannot add team members."
              : "Your organization is not approved yet and cannot add team members.",
        });
        return;
      }

      const passwordHash = await bcrypt.hash(data.password, 10);

      const member = await prisma.$transaction(async (tx) => {
        // Row lock makes the seat check and the write atomic, so concurrent
        // invites cannot push seatsUsed past seatsTotal (#34).
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${org.id} FOR UPDATE`;
        const activeCount = await tx.user.count({
          where: { organizationId: org.id, isActive: true },
        });
        if (activeCount >= org.seatsTotal) {
          throw new SeatLimitError(org.seatsTotal);
        }

        const created = await tx.user.create({
          data: {
            email: normalizedEmail,
            passwordHash,
            fullName: data.fullName.trim(),
            role: data.role,
            organizationId: org.id,
            isActive: true,
          },
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
            isActive: true,
            createdAt: true,
          },
        });

        await tx.organization.update({
          where: { id: org.id },
          data: { seatsUsed: activeCount + 1 },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "TEAM_MEMBER_CREATED",
            targetType: "User",
            targetId: created.id,
            metadata: {
              organizationId: org.id,
              orgName: org.name,
              email: created.email,
              role: created.role,
            },
          },
        });

        return created;
      });

      res.status(201).json({ member });
    } catch (err) {
      if (err instanceof SeatLimitError) {
        res.status(400).json({
          error: `Seat limit reached (${err.seatsTotal}). Contact Platform Admin to increase seats.`,
        });
        return;
      }
      handleRouteError(res, err, "team/create");
    }
  },
);

router.patch(
  "/:id/status",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "isActive boolean is required" });
      return;
    }

    const memberId = String(req.params.id);
    if (memberId === req.user!.id && !parsed.data.isActive) {
      res.status(400).json({ error: "Cannot deactivate your own account" });
      return;
    }

    try {
      const target = await prisma.user.findUnique({
        where: { id: memberId },
        select: {
          id: true,
          organizationId: true,
          email: true,
          role: true,
          isActive: true,
        },
      });
      if (!target || !target.organizationId) {
        res.status(404).json({ error: "Team member not found" });
        return;
      }
      if (
        req.user!.role !== "SUPER_ADMIN" &&
        target.organizationId !== req.user!.organizationId
      ) {
        res.status(403).json({ error: "You do not have permission to manage this team member" });
        return;
      }

      // No role hierarchy meant an admin could deactivate a peer admin (#36).
      if (
        req.user!.role !== "SUPER_ADMIN" &&
        roleRank(target.role) >= roleRank(req.user!.role)
      ) {
        res.status(403).json({
          error: "You cannot change the status of a member with equal or higher privileges.",
        });
        return;
      }

      if (!target.organizationId) {
        res.status(400).json({ error: "Target user does not belong to an organization" });
        return;
      }

      const targetOrgId = target.organizationId;

      const updated = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${targetOrgId} FOR UPDATE`;

        // Reactivating a member used to bypass the seat limit (#37).
        if (parsed.data.isActive && !target.isActive) {
          const [org, activeCount] = await Promise.all([
            tx.organization.findUniqueOrThrow({
              where: { id: targetOrgId },
              select: { seatsTotal: true },
            }),
            tx.user.count({
              where: { organizationId: targetOrgId, isActive: true },
            }),
          ]);
          if (activeCount >= org.seatsTotal) {
            throw new SeatLimitError(org.seatsTotal);
          }
        }

        const member = await tx.user.update({
          where: { id: memberId },
          data: {
            isActive: parsed.data.isActive,
            tokenVersion: { increment: 1 },
          },
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
            isActive: true,
            createdAt: true,
          },
        });

        const activeSeats = await tx.user.count({
          where: { organizationId: targetOrgId, isActive: true },
        });
        await tx.organization.update({
          where: { id: targetOrgId },
          data: { seatsUsed: activeSeats },
        });

        return member;
      });

      res.status(200).json({ member: updated });
    } catch (err) {
      if (err instanceof SeatLimitError) {
        res.status(400).json({
          error: `Seat limit reached (${err.seatsTotal}). Deactivate another member or ask Platform Admin to increase seats.`,
        });
        return;
      }
      handleRouteError(res, err, "team/update-status");
    }
  },
);

export default router;
