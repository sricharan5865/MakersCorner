import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();

const TEAM_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "INTERVIEWER",
  "COMPANY_ADMIN",
] as const;

const createTeamMemberSchema = z.object({
  fullName: z.string().trim().min(1, "Full name is required").max(120),
  email: z.string().trim().email("Valid work email is required").max(254),
  password: z.string().min(6, "Password must be at least 6 characters").max(72),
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

      const activeCount = await prisma.user.count({
        where: { organizationId: org.id, isActive: true },
      });
      if (activeCount >= org.seatsTotal) {
        res.status(400).json({
          error: `Seat limit reached (${activeCount}/${org.seatsTotal}). Contact Platform Admin to increase seats.`,
        });
        return;
      }

      const passwordHash = await bcrypt.hash(data.password, 10);

      const member = await prisma.$transaction(async (tx) => {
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
        select: { id: true, organizationId: true, email: true, role: true },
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

      const updated = await prisma.user.update({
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

      const activeSeats = await prisma.user.count({
        where: { organizationId: target.organizationId, isActive: true },
      });
      await prisma.organization.update({
        where: { id: target.organizationId },
        data: { seatsUsed: activeSeats },
      });

      res.status(200).json({ member: updated });
    } catch (err) {
      handleRouteError(res, err, "team/update-status");
    }
  },
);

export default router;
