import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { roleRank } from "../lib/roles";
import { requireAuth, requireRole } from "../middleware/auth";
import { closeUserNotificationStreams } from "./notifications";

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

const COMMON_WEAK_PASSWORDS = new Set([
  "123456",
  "12345678",
  "123456789",
  "password",
  "password123",
  "qwerty",
  "qwerty123",
  "abc123",
  "admin123",
  "letmein",
  "letmein1",
  "welcome",
  "welcome1",
]);

const createTeamMemberSchema = z.object({
  fullName: z.string().trim().min(1, "Full name is required").max(120),
  email: z.string().trim().email("Valid work email is required").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .refine((pw) => Buffer.byteLength(pw, "utf8") <= 72, {
      message: "Password is too long (max 72 bytes; non-ASCII characters count as multiple bytes)",
    })
    .refine((pw) => !COMMON_WEAK_PASSWORDS.has(pw.toLowerCase()), {
      message: "Please choose a stronger, less common password",
    }),
  role: z.enum(TEAM_ROLES),
  organizationId: z.string().max(100).optional(),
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
          take: 500,
        }),
      ]);

      if (!organization) {
        res.status(404).json({ error: "Organization not found" });
        return;
      }

      // Member emails are personal data: only org admins see them in full.
      const canSeeEmails =
        isSuperAdmin || req.user!.role === "COMPANY_ADMIN";
      const safeMembers = canSeeEmails
        ? members
        : members.map((member) => {
            if (member.id === req.user!.id) return member;
            const [local, domain] = member.email.split("@");
            return {
              ...member,
              email: domain ? `${local.slice(0, 2)}***@${domain}` : "***",
            };
          });

      res.status(200).json({ organization, members: safeMembers });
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

    // A COMPANY_ADMIN must not be able to mint an equal-or-higher account.
    if (!isSuperAdmin && roleRank(data.role) >= roleRank(req.user!.role)) {
      res.status(403).json({
        error: "You cannot create a team member with a role at or above your own",
      });
      return;
    }

    const normalizedEmail = data.email.toLowerCase().trim();

    try {
      const passwordHash = await bcrypt.hash(data.password, 10);

      const member = await prisma.$transaction(async (tx) => {
        // Row lock makes org status, seat check, and write atomic (#15, #34).
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`;
        const org = await tx.organization.findUnique({
          where: { id: orgId },
          select: { id: true, name: true, seatsTotal: true, status: true },
        });
        if (!org) {
          throw Object.assign(new Error("Organization not found"), { statusCode: 404 });
        }
        if (org.status !== "ACTIVE" && org.status !== "TRIAL") {
          throw Object.assign(
            new Error(
              org.status === "SUSPENDED"
                ? "Your organization is suspended and cannot add team members."
                : "Your organization is not approved yet and cannot add team members.",
            ),
            { statusCode: 403 },
          );
        }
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
        const current = await tx.user.findUnique({
          where: { id: memberId },
          select: { id: true, organizationId: true, role: true, isActive: true, email: true },
        });
        if (!current || current.organizationId !== targetOrgId) {
          throw Object.assign(new Error("Team member not found"), { statusCode: 404 });
        }
        if (
          req.user!.role !== "SUPER_ADMIN" &&
          roleRank(current.role) >= roleRank(req.user!.role)
        ) {
          throw Object.assign(
            new Error("You cannot change the status of a member with equal or higher privileges."),
            { statusCode: 403 },
          );
        }

        if (!parsed.data.isActive && current.isActive && current.role === "COMPANY_ADMIN") {
          const activeAdmins = await tx.user.count({
            where: { organizationId: targetOrgId, role: "COMPANY_ADMIN", isActive: true },
          });
          if (activeAdmins <= 1) {
            throw Object.assign(
              new Error("Cannot deactivate the last active Company Admin"),
              { statusCode: 400 },
            );
          }
        }

        // Reactivating a member used to bypass the seat limit (#37).
        if (parsed.data.isActive && !current.isActive) {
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

        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: parsed.data.isActive ? "TEAM_MEMBER_ACTIVATED" : "TEAM_MEMBER_DEACTIVATED",
            targetType: "User",
            targetId: member.id,
            metadata: {
              organizationId: targetOrgId,
              email: member.email,
              role: member.role,
              isActive: member.isActive,
            },
          },
        });

        return member;
      });

      if (!parsed.data.isActive) {
        closeUserNotificationStreams(memberId);
      }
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

// PATCH /api/team/:id/role — demote or promote a member. There was no way to
// correct a mis-hired admin short of deactivating them.
router.patch(
  "/:id/role",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = z.object({ role: z.enum(TEAM_ROLES) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: `Role must be one of: ${TEAM_ROLES.join(", ")}`,
      });
      return;
    }

    const memberId = String(req.params.id);
    if (memberId === req.user!.id) {
      res.status(400).json({ error: "You cannot change your own role" });
      return;
    }

    try {
      const target = await prisma.user.findUnique({
        where: { id: memberId },
        select: { id: true, organizationId: true, role: true, email: true },
      });

      if (!target || !target.organizationId) {
        res.status(404).json({ error: "Team member not found" });
        return;
      }

      const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
      if (!isSuperAdmin && target.organizationId !== req.user!.organizationId) {
        res.status(403).json({ error: "You do not have permission to manage this team member" });
        return;
      }
      if (
        !isSuperAdmin &&
        (roleRank(target.role) >= roleRank(req.user!.role) ||
          roleRank(parsed.data.role) >= roleRank(req.user!.role))
      ) {
        res.status(403).json({
          error:
            "You cannot change the role of a member with equal or higher privileges.",
        });
        return;
      }

      const member = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${target.organizationId!} FOR UPDATE`;
        const current = await tx.user.findUnique({
          where: { id: memberId },
          select: { id: true, role: true, isActive: true, email: true },
        });
        if (!current) {
          throw Object.assign(new Error("Team member not found"), { statusCode: 404 });
        }
        if (
          current.role === "COMPANY_ADMIN" &&
          current.isActive &&
          parsed.data.role !== "COMPANY_ADMIN"
        ) {
          const activeAdmins = await tx.user.count({
            where: {
              organizationId: target.organizationId!,
              role: "COMPANY_ADMIN",
              isActive: true,
            },
          });
          if (activeAdmins <= 1) {
            throw Object.assign(
              new Error("Cannot demote the last active Company Admin"),
              { statusCode: 400 },
            );
          }
        }

        const updated = await tx.user.update({
          where: { id: memberId },
          data: {
            role: parsed.data.role,
            // Force re-authentication so old tokens cannot keep old powers.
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

        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "TEAM_ROLE_CHANGED",
            targetType: "User",
            targetId: updated.id,
            metadata: {
              organizationId: target.organizationId,
              email: updated.email,
              previousRole: current.role,
              role: updated.role,
            },
          },
        });

        return updated;
      });

      closeUserNotificationStreams(memberId);
      res.status(200).json({ member });
    } catch (err) {
      handleRouteError(res, err, "team/update-role");
    }
  },
);

router.delete(
  "/:id",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const memberId = String(req.params.id);
    if (memberId === req.user!.id) {
      res.status(400).json({ error: "Cannot remove your own account" });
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

      const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
      if (!isSuperAdmin && target.organizationId !== req.user!.organizationId) {
        res.status(403).json({ error: "You do not have permission to manage this team member" });
        return;
      }
      if (!isSuperAdmin && roleRank(target.role) >= roleRank(req.user!.role)) {
        res.status(403).json({
          error: "You cannot remove a member with equal or higher privileges.",
        });
        return;
      }

      const targetOrgId = target.organizationId;

      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${targetOrgId} FOR UPDATE`;
        const current = await tx.user.findUnique({
          where: { id: memberId },
          select: { id: true, organizationId: true, role: true, isActive: true, email: true },
        });
        if (!current || current.organizationId !== targetOrgId) {
          throw Object.assign(new Error("Team member not found"), { statusCode: 404 });
        }
        if (!isSuperAdmin && roleRank(current.role) >= roleRank(req.user!.role)) {
          throw Object.assign(
            new Error("You cannot remove a member with equal or higher privileges."),
            { statusCode: 403 },
          );
        }

        // Re-check last active Company Admin inside the lock to avoid TOCTOU races (#62).
        if (current.role === "COMPANY_ADMIN" && current.isActive) {
          const activeAdmins = await tx.user.count({
            where: {
              organizationId: targetOrgId,
              role: "COMPANY_ADMIN",
              isActive: true,
            },
          });
          if (activeAdmins <= 1) {
            throw Object.assign(
              new Error("Cannot remove the last active Company Admin in this organization."),
              { statusCode: 400 },
            );
          }
        }

        await tx.user.delete({ where: { id: memberId } });

        const activeSeats = await tx.user.count({
          where: { organizationId: targetOrgId, isActive: true },
        });
        await tx.organization.update({
          where: { id: targetOrgId },
          data: { seatsUsed: activeSeats },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "TEAM_MEMBER_REMOVED",
            targetType: "User",
            targetId: memberId,
            metadata: {
              organizationId: targetOrgId,
              email: current.email,
              role: current.role,
            },
          },
        });
      });

      closeUserNotificationStreams(memberId);
      res.status(200).json({ removed: true, id: memberId });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "P2003" || code === "P2014") {
        res.status(409).json({
          error: "This member owns historical records and cannot be deleted; suspend them instead.",
        });
        return;
      }
      handleRouteError(res, err, "team/delete");
    }
  },
);

export default router;
