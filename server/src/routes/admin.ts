import crypto from "node:crypto"
import { Router } from "express"
import type { UserRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { z } from "zod"
import { prisma } from "../lib/prisma"
import { requireAuth, requireRole } from "../middleware/auth"
import { EMPLOYER_ROLES } from "../lib/roles"
import { handleRouteError } from "../lib/routeHelpers"
import { decryptSecret, encryptSecret } from "../lib/secrets"
import { assertSafeServiceUrlResolved, pinnedRequest, UnsafeUrlError } from "../lib/urlSafety"
import { scoreCandidateForJob } from "../services/intelligenceEngine"
import { getMonthlyAiUsage, invalidateAISettingsCache } from "../services/aiProvider"
import { notifyOrgRoles, notifyUser } from "../services/notificationService"
import { sendDirectEmail } from "../services/emailAutomation"
import { getDomainEventMetrics } from "../lib/events"
import { getOutboxStats } from "../lib/outboxWorker"
import { closeUserNotificationStreams } from "./notifications"

const router = Router()

router.get("/organizations", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const page = Math.min(10000, Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1))
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50))
    const skip = (page - 1) * limit
    const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
    const statusParam = typeof req.query.status === "string" ? req.query.status.trim() : ""

    const where = {
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" as const } },
              { industry: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
      ...(statusParam && ["PENDING_APPROVAL", "ACTIVE", "TRIAL", "SUSPENDED", "REJECTED"].includes(statusParam)
        ? { status: statusParam as "PENDING_APPROVAL" | "ACTIVE" | "TRIAL" | "SUSPENDED" | "REJECTED" }
        : {}),
    }

    const [organizations, total] = await Promise.all([
      prisma.organization.findMany({
        where,
        include: {
          users: {
            where: { role: "COMPANY_ADMIN" },
            select: { id: true, fullName: true, email: true, role: true },
            take: 1,
          },
          _count: { select: { users: true, jobs: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.organization.count({ where }),
    ])
    res.json({ organizations, page, limit, total })
  } catch (err) {
    handleRouteError(res, err, "admin/list-organizations")
  }
})

router.patch("/organizations/:id/approve", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const orgId = String(req.params.id)
    const org = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`
      const existing = await tx.organization.findUnique({ where: { id: orgId }, select: { id: true, status: true } })
      if (!existing) {
        throw Object.assign(new Error("Organization not found"), { statusCode: 404 })
      }
      if (existing.status === "REJECTED") {
        throw Object.assign(new Error("Rejected organizations cannot be approved directly"), { statusCode: 400 })
      }
      const updated = await tx.organization.update({
        where: { id: orgId },
        data: { status: "ACTIVE", rejectionReason: null },
      })
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "EMPLOYER_APPROVED",
          targetType: "Organization",
          targetId: updated.id,
          metadata: { orgName: updated.name },
        },
      })
      return updated
    })
    void notifyOrgRoles(org.id, ["COMPANY_ADMIN"], {
      category: "ORGANIZATION",
      title: "Organization approved",
      detail: `${org.name} is now active. You can post jobs and invite your hiring team.`,
      to: "/employer",
    })
    void prisma.user
      .findMany({
        where: { organizationId: org.id, role: "COMPANY_ADMIN", isActive: true },
        select: { email: true, fullName: true },
        take: 100,
      })
      .then((admins) =>
        Promise.all(
          admins.map((a) =>
            sendDirectEmail({
              organizationId: null,
              toEmail: a.email,
              subject: `${org.name} is approved on MakersCorner`,
              body: `Hi ${a.fullName},\n\nGreat news! Your organization "${org.name}" has been approved and is now active on MakersCorner. You can now post jobs, search talent, and invite your team.`,
              templateKey: "org_approved",
            }),
          ),
        ),
      )
      .catch((err) => {
        console.warn("[admin] Failed to send org approval emails:", err);
      })
    res.json({ organization: org })
  } catch (err) {
    handleRouteError(res, err, "admin/approve-organization")
  }
})

async function notifySuspendedOrgCandidates(orgId: string, orgName: string): Promise<number> {
  try {
    const activeApps = await prisma.application.findMany({
      where: {
        job: { organizationId: orgId },
        stage: { notIn: ["Rejected", "Withdrawn", "Hired", "Joined"] },
      },
      select: {
        id: true,
        job: { select: { title: true } },
        candidate: { select: { userId: true } },
      },
      take: 200,
    })
    const seen = new Set<string>()
    for (const app of activeApps) {
      if (!app.candidate.userId || seen.has(app.candidate.userId)) continue
      seen.add(app.candidate.userId)
      void notifyUser(app.candidate.userId, {
        organizationId: orgId,
        category: "APPLICATION",
        title: `Employer temporarily paused: ${orgName}`,
        detail: `Your application for ${app.job.title} is on hold while ${orgName} is under platform review.`,
        to: "/candidate/applications",
      })
    }
    return seen.size
  } catch {
    return 0
  }
}

router.patch("/organizations/:id/reject", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const orgId = String(req.params.id)
    const parsed = z.object({ reason: z.string().max(500).optional() }).safeParse(req.body ?? {})
    const reason = parsed.success ? parsed.data.reason?.trim() || "Rejected by platform admin" : "Rejected by platform admin"
    const org = await prisma.$transaction(async (tx) => {
      const existingOrg = await tx.organization.findUnique({ where: { id: orgId } })
      if (!existingOrg) {
        throw Object.assign(new Error("Organization not found"), { statusCode: 404 })
      }
      if (existingOrg.status === "REJECTED") {
        throw Object.assign(new Error("Organization is already rejected"), { statusCode: 400 })
      }
      const affectedUsers = await tx.user.findMany({
        where: { organizationId: orgId, role: { not: "SUPER_ADMIN" } },
        select: { id: true },
        take: 5000,
      })
      const updatedOrg = await tx.organization.update({
        where: { id: orgId },
        data: { status: "REJECTED", rejectionReason: reason },
      })
      await tx.user.updateMany({
        where: { organizationId: orgId, role: { not: "SUPER_ADMIN" } },
        data: { isActive: false, tokenVersion: { increment: 1 } },
      })
      await tx.job.updateMany({
        where: { organizationId: orgId, status: "ACTIVE" },
        data: { status: "PAUSED" },
      })
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "EMPLOYER_REJECTED",
          targetType: "Organization",
          targetId: updatedOrg.id,
          metadata: { orgName: updatedOrg.name, reason },
        },
      })
      return { updatedOrg, affectedUserIds: affectedUsers.map((u) => u.id) }
    })
    for (const uid of org.affectedUserIds) {
      closeUserNotificationStreams(uid)
    }
    const rejectedOrg = org.updatedOrg
    void notifyOrgRoles(rejectedOrg.id, ["COMPANY_ADMIN"], {
      category: "ORGANIZATION",
      title: "Organization application rejected",
      detail: `${rejectedOrg.name}: ${reason}`,
      to: "/employer/settings",
    })
    void prisma.user
      .findMany({
        where: { organizationId: rejectedOrg.id, role: "COMPANY_ADMIN" },
        select: { email: true, fullName: true },
        take: 100,
      })
      .then((admins) =>
        Promise.all(
          admins.map((a) =>
            sendDirectEmail({
              organizationId: null,
              toEmail: a.email,
              subject: `Update on ${rejectedOrg.name} verification`,
              body: `Hi ${a.fullName},\n\nYour organization verification for "${rejectedOrg.name}" was not approved at this time.\n\nReason: ${reason}\n\nPlease reply to this email if you believe this is an error.`,
              templateKey: "org_rejected",
            }),
          ),
        ),
      )
      .catch((err) => {
        console.warn("[admin] Failed to send org rejection emails:", err);
      })
    void notifySuspendedOrgCandidates(rejectedOrg.id, rejectedOrg.name)
    res.json({ organization: rejectedOrg })
  } catch (err) {
    handleRouteError(res, err, "admin/reject-organization")
  }
})

router.post("/organizations", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const parsed = z.object({
      name: z.string().min(2).max(160),
      industry: z.string().max(120).default("Technology"),
      plan: z.enum(["GROWTH", "SCALE", "ENTERPRISE"]).default("SCALE"),
      seatsTotal: z.number().int().positive().max(100000).default(50),
      adminName: z.string().trim().max(120).optional(),
      adminEmail: z.string().trim().email().max(254).optional(),
      adminPassword: z
        .string()
        .min(8, "Password must be at least 8 characters")
        .refine((pw) => Buffer.byteLength(pw, "utf8") <= 72, {
          message: "Password is too long (max 72 bytes)",
        })
        .optional(),
    }).safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid organization payload" })
    }
    const { name, industry, plan, seatsTotal, adminName, adminEmail, adminPassword } = parsed.data
    if (Boolean(adminEmail) !== Boolean(adminPassword)) {
      return res.status(400).json({ error: "Both adminEmail and adminPassword are required when provisioning an org admin" })
    }
    const hasAdmin = Boolean(adminEmail && adminPassword)
    const passwordHash = hasAdmin ? await bcrypt.hash(adminPassword!, 10) : null

    const org = await prisma.$transaction(async (tx) => {
      const createdOrg = await tx.organization.create({
        data: {
          name: name.trim(),
          industry,
          plan,
          seatsTotal,
          seatsUsed: hasAdmin ? 1 : 0,
          status: "ACTIVE",
        },
      })

      if (hasAdmin && passwordHash) {
        await tx.user.create({
          data: {
            email: adminEmail!.toLowerCase().trim(),
            passwordHash,
            fullName: adminName?.trim() || `${name.trim()} Admin`,
            role: "COMPANY_ADMIN",
            organizationId: createdOrg.id,
            isActive: true,
          },
        })
      }

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "ORGANIZATION_PROVISIONED",
          targetType: "Organization",
          targetId: createdOrg.id,
          metadata: { orgName: createdOrg.name, plan: createdOrg.plan, adminEmail: adminEmail ?? null },
        },
      })

      return tx.organization.findUniqueOrThrow({
        where: { id: createdOrg.id },
        include: {
          users: {
            where: { role: "COMPANY_ADMIN" },
            select: { id: true, fullName: true, email: true, role: true },
            take: 1,
          },
          _count: { select: { users: true, jobs: true } },
        },
      })
    })

    res.status(201).json({ organization: org })
  } catch (err) {
    handleRouteError(res, err, "admin/create-organization")
  }
})

router.patch("/organizations/:id", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const orgId = String(req.params.id)
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      industry: z.string().trim().min(1).max(100).optional(),
      plan: z.enum(["GROWTH", "SCALE", "ENTERPRISE"]).optional(),
      seatsTotal: z.number().int().positive().max(100000).optional(),
      creditsCap: z.number().int().nonnegative().max(10000000).optional(),
      region: z.string().trim().min(2).max(60).optional(),
      status: z.enum(["PENDING_APPROVAL", "ACTIVE", "TRIAL", "SUSPENDED", "REJECTED"]).optional(),
      reactivateUsers: z.boolean().optional(),
    }).safeParse(req.body)

    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid organization update payload" })
    }

    const { reactivateUsers, ...orgUpdateData } = parsed.data

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`
      const current = await tx.organization.findUnique({ where: { id: orgId } })
      if (!current) {
        throw Object.assign(new Error("Organization not found"), { statusCode: 404 })
      }
      if (
        current.status === "REJECTED" &&
        (orgUpdateData.status === "ACTIVE" || orgUpdateData.status === "TRIAL")
      ) {
        throw Object.assign(
          new Error("Rejected organizations cannot be activated directly"),
          { statusCode: 400 },
        )
      }
      const org = await tx.organization.update({
        where: { id: orgId },
        data: orgUpdateData,
        include: {
          users: {
            where: { role: "COMPANY_ADMIN" },
            select: { id: true, fullName: true, email: true, role: true },
            take: 1,
          },
          _count: { select: { users: true, jobs: true } },
        },
      })

      let affectedUserIds: string[] = []
      let deactivatedUsersCount = 0
      if (orgUpdateData.status === "SUSPENDED" || orgUpdateData.status === "REJECTED") {
        const affected = await tx.user.findMany({
          where: { organizationId: orgId, role: { not: "SUPER_ADMIN" } },
          select: { id: true },
          take: 5000,
        })
        affectedUserIds = affected.map((u) => u.id)
        await tx.user.updateMany({
          where: { organizationId: orgId, role: { not: "SUPER_ADMIN" } },
          data: { isActive: false, tokenVersion: { increment: 1 } },
        })
        await tx.job.updateMany({
          where: { organizationId: orgId, status: "ACTIVE" },
          data: { status: "PAUSED" },
        })
      } else if (
        current.status === "SUSPENDED" &&
        (orgUpdateData.status === "ACTIVE" || orgUpdateData.status === "TRIAL")
      ) {
        if (reactivateUsers) {
          await tx.user.updateMany({
            where: { organizationId: orgId, role: { not: "SUPER_ADMIN" }, isActive: false },
            data: { isActive: true },
          })
          const activeSeats = await tx.user.count({
            where: { organizationId: orgId, isActive: true },
          })
          await tx.organization.update({
            where: { id: orgId },
            data: { seatsUsed: activeSeats },
          })
        } else {
          deactivatedUsersCount = await tx.user.count({
            where: { organizationId: orgId, role: { not: "SUPER_ADMIN" }, isActive: false },
          })
        }
      }

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "ORGANIZATION_UPDATED",
          targetType: "Organization",
          targetId: orgId,
          metadata: { orgName: org.name, updates: orgUpdateData, ...(reactivateUsers ? { reactivateUsers: true } : {}) },
        },
      })

      return { org, affectedUserIds, deactivatedUsersCount }
    })

    for (const uid of result.affectedUserIds) {
      closeUserNotificationStreams(uid)
    }
    if (orgUpdateData.status === "SUSPENDED" || orgUpdateData.status === "REJECTED") {
      void notifySuspendedOrgCandidates(result.org.id, result.org.name)
    }
    res.json({
      organization: result.org,
      ...(result.deactivatedUsersCount > 0
        ? { deactivatedUsersCount: result.deactivatedUsersCount }
        : {}),
    })
  } catch (err) {
    handleRouteError(res, err, "admin/update-organization")
  }
})

router.delete("/organizations/:id", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const orgId = String(req.params.id)
    const existing = await prisma.organization.findUnique({ where: { id: orgId } })
    if (!existing) {
      res.status(404).json({ error: "Organization not found" })
      return
    }

    // Soft delete: a hard delete cascaded through users, jobs, applications
    // and offers, destroying hiring history with no way back.
    const affectedUserIds = await prisma.$transaction(async (tx) => {
      const affected = await tx.user.findMany({
        where: { organizationId: orgId, role: { not: "SUPER_ADMIN" } },
        select: { id: true },
        take: 5000,
      })
      await tx.organization.update({
        where: { id: orgId },
        data: { status: "SUSPENDED" },
      })
      await tx.user.updateMany({
        where: { organizationId: orgId, role: { not: "SUPER_ADMIN" } },
        data: { isActive: false, tokenVersion: { increment: 1 } },
      })
      await tx.job.updateMany({
        where: { organizationId: orgId, status: "ACTIVE" },
        data: { status: "PAUSED" },
      })
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "ORGANIZATION_DELETED",
          targetType: "Organization",
          targetId: orgId,
          metadata: { orgName: existing.name, mode: "SOFT_DELETE", status: "SUSPENDED" },
        },
      })
      return affected.map((u) => u.id)
    })

    for (const uid of affectedUserIds) {
      closeUserNotificationStreams(uid)
    }
    const impactedCandidates = await notifySuspendedOrgCandidates(orgId, existing.name)
    res.json({ ok: true, id: orgId, suspended: true, impactedCandidates })
  } catch (err) {
    handleRouteError(res, err, "admin/delete-organization")
  }
})

router.post("/organizations/:id/credits", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const parsed = z.object({ addCredits: z.number().int().positive().max(10_000_000).default(5000) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: "Invalid credits payload" })
    const orgId = String(req.params.id)
    const org = await prisma.$transaction(async (tx) => {
      const updated = await tx.organization.update({
        where: { id: orgId },
        data: { creditsCap: { increment: parsed.data.addCredits } },
      })
      // Quota changes must be auditable.
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "ORGANIZATION_CREDITS_ADDED",
          targetType: "Organization",
          targetId: orgId,
          metadata: {
            addCredits: parsed.data.addCredits,
            creditsCap: updated.creditsCap,
            actorEmail: req.user!.email,
          },
        },
      })
      return updated
    })
    void notifyOrgRoles(orgId, ["COMPANY_ADMIN"], {
      category: "BILLING",
      title: `Bonus credits added (+${parsed.data.addCredits.toLocaleString()})`,
      detail: `Your organization credit cap is now ${org.creditsCap.toLocaleString()}.`,
      to: "/employer/billing",
    })
    res.json({ organization: org })
  } catch (err) {
    handleRouteError(res, err, "admin/add-credits")
  }
})

router.get("/users", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const page = Math.min(10000, Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1))
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50))
    const skip = (page - 1) * limit
    const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
    const roleFilter = typeof req.query.role === "string" ? req.query.role.trim().toUpperCase() : ""
    const orgIdFilter = typeof req.query.orgId === "string" ? req.query.orgId.trim() : ""
    const VALID_ROLES = new Set<string>([
      "SUPER_ADMIN",
      "COMPANY_ADMIN",
      "RECRUITER",
      "HIRING_MANAGER",
      "INTERVIEWER",
      "CANDIDATE",
    ])

    if (roleFilter && roleFilter !== "STAFF" && !VALID_ROLES.has(roleFilter)) {
      return res.status(400).json({ error: `Invalid role filter: ${roleFilter}` })
    }

    const where = {
      ...(q
        ? {
            OR: [
              { fullName: { contains: q, mode: "insensitive" as const } },
              { email: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
      ...(roleFilter === "STAFF"
        ? { role: { not: "CANDIDATE" as UserRole } }
        : VALID_ROLES.has(roleFilter)
          ? { role: roleFilter as UserRole }
          : {}),
      ...(orgIdFilter ? { organizationId: orgIdFilter } : {}),
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          fullName: true,
          email: true,
          role: true,
          isActive: true,
          organization: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.user.count({ where }),
    ])
    res.json({ users, page, limit, total })
  } catch (err) {
    handleRouteError(res, err, "admin/list-users")
  }
})

router.patch("/users/:id/status", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const userId = String(req.params.id)
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: "isActive boolean is required" })
    if (userId === req.user!.id && !parsed.data.isActive) {
      return res.status(400).json({ error: "Cannot suspend your own active admin account" })
    }
    const { targetUser, updated } = await prisma.$transaction(async (tx) => {
      // Serialize super-admin deactivation and org seat-cap checks to prevent races.
      const existing = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, isActive: true, organizationId: true },
      })
      if (!existing) {
        throw Object.assign(new Error("User not found"), { statusCode: 404 })
      }
      if (existing.organizationId) {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${existing.organizationId} FOR UPDATE`
      }
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`
      if (existing.role === "SUPER_ADMIN" && existing.isActive && !parsed.data.isActive) {
        const activeAdmins = await tx.user.count({
          where: { role: "SUPER_ADMIN", isActive: true },
        })
        if (activeAdmins <= 1) {
          throw Object.assign(new Error("Cannot suspend the last active super admin"), { statusCode: 400 })
        }
      }
      if (existing.organizationId && existing.role === "COMPANY_ADMIN" && existing.isActive && !parsed.data.isActive) {
        const activeOrgAdmins = await tx.user.count({
          where: { organizationId: existing.organizationId, role: "COMPANY_ADMIN", isActive: true },
        })
        if (activeOrgAdmins <= 1) {
          throw Object.assign(
            new Error("Cannot suspend the last active Company Admin of this organization"),
            { statusCode: 400 },
          )
        }
      }
      if (existing.organizationId && !existing.isActive && parsed.data.isActive && existing.role !== "CANDIDATE") {
        const [org, activeCount] = await Promise.all([
          tx.organization.findUnique({ where: { id: existing.organizationId }, select: { seatsTotal: true } }),
          tx.user.count({ where: { organizationId: existing.organizationId, isActive: true } }),
        ])
        if (org && org.seatsTotal > 0 && activeCount >= org.seatsTotal) {
          throw Object.assign(
            new Error(`Cannot reactivate user: organization seat limit (${org.seatsTotal}) reached.`),
            { statusCode: 400 },
          )
        }
      }
      const nextUser = await tx.user.update({
        where: { id: userId },
        data: {
          isActive: parsed.data.isActive,
          tokenVersion: { increment: 1 },
        },
        select: { id: true, fullName: true, email: true, role: true, isActive: true },
      })
      if (existing.organizationId && existing.isActive !== parsed.data.isActive) {
        const activeSeatCount = await tx.user.count({
          where: { organizationId: existing.organizationId, isActive: true },
        })
        await tx.organization.update({
          where: { id: existing.organizationId },
          data: { seatsUsed: activeSeatCount },
        })
      }
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: parsed.data.isActive ? "USER_ACCESS_RESTORED" : "USER_ACCESS_SUSPENDED",
          targetType: "User",
          targetId: nextUser.id,
          metadata: { email: nextUser.email },
        },
      })
      return { targetUser: existing, updated: nextUser }
    })
    void notifyUser(updated.id, {
      organizationId: targetUser.organizationId,
      category: "SECURITY",
      title: parsed.data.isActive ? "Account access restored" : "Account access suspended",
      detail: parsed.data.isActive
        ? "An administrator has restored access to your account."
        : "Your account access was suspended by a platform administrator.",
      to: targetUser.role === "CANDIDATE" ? "/candidate/settings" : "/employer/settings",
    })
    // Suspended users cannot log in to read an in-app notification, so always email them.
    void sendDirectEmail({
      organizationId: null,
      toEmail: updated.email,
      subject: parsed.data.isActive
        ? "Your MakersCorner account access has been restored"
        : "Your MakersCorner account has been suspended",
      body: parsed.data.isActive
        ? `Hi ${updated.fullName},\n\nAn administrator has restored access to your MakersCorner account. You can sign in again now.`
        : `Hi ${updated.fullName},\n\nYour MakersCorner account access has been suspended by a platform administrator. Please contact support if you believe this was done in error.`,
      templateKey: parsed.data.isActive ? "account_restored" : "account_suspended",
    }).catch((err) => {
      console.warn("[admin] Failed to send user status email:", err);
    })
    if (!parsed.data.isActive) {
      closeUserNotificationStreams(updated.id)
    }
    res.json({ user: updated })
  } catch (err) {
    handleRouteError(res, err, "admin/update-user-status")
  }
})

router.get("/audit-logs", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const page = Math.min(10000, Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1))
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50))
    const skip = (page - 1) * limit
    const action = typeof req.query.action === "string" ? req.query.action.trim() : ""
    const where = action && action !== "ALL" ? { action } : undefined
    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.auditLog.count({ where }),
    ])
    res.json({ logs, page, limit, total })
  } catch (err) {
    handleRouteError(res, err, "admin/list-audit-logs")
  }
})

router.get("/analytics", requireAuth, requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])), async (req, res) => {
  try {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN"
    const orgId = req.user!.organizationId
    if (!isSuperAdmin && !orgId) {
      return res.status(403).json({ error: "Organization scope required for analytics" })
    }

    const timeframe = String(req.query.timeframe ?? "30d")
    const days = timeframe === "year" ? 365 : timeframe === "quarter" ? 90 : 30
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

    const jobWhere = {
      ...(isSuperAdmin ? {} : { organizationId: orgId! }),
    }
    const appWhere = {
      createdAt: { gte: since },
      ...(isSuperAdmin ? {} : { job: { organizationId: orgId! } }),
    }
    const offerWhere = {
      createdAt: { gte: since },
      ...(isSuperAdmin ? {} : { organizationId: orgId! }),
    }
    const interviewWhere = {
      createdAt: { gte: since },
      ...(isSuperAdmin
        ? {}
        : {
            OR: [
              { organizationId: orgId! },
              { application: { job: { organizationId: orgId! } } },
            ],
          }),
    }

    const [
      jobs,
      jobsCreatedInPeriod,
      applications,
      offers,
      interviewsInPeriod,
      resumesCount,
      candidatesCount,
      organizationsCount,
      sourcedEmailsCount,
      orgConfig,
      orgHistoryCount,
      pipelineApps,
    ] = await Promise.all([
      prisma.job.findMany({
        where: jobWhere,
        take: 5000,
        select: {
          id: true,
          location: true,
          status: true,
          _count: {
            select: {
              applications: { where: { createdAt: { gte: since } } },
            },
          },
        },
      }),
      prisma.job.count({
        where: { ...jobWhere, createdAt: { gte: since } },
      }),
      prisma.application.findMany({
        where: appWhere,
        orderBy: { createdAt: "desc" },
        take: 5000,
        select: {
          id: true,
          jobId: true,
          stage: true,
          matchScore: true,
          createdAt: true,
          updatedAt: true,
          statusHistory: {
            where: { toStage: { in: ["Hired", "Joined"] } },
            orderBy: { createdAt: "asc" },
            take: 1,
            select: { createdAt: true },
          },
        },
      }),
      prisma.offer.findMany({
        where: offerWhere,
        take: 5000,
        select: { id: true, status: true },
      }),
      prisma.interview.findMany({
        where: { ...interviewWhere, status: { not: "CANCELLED" } },
        take: 5000,
        select: { id: true, applicationId: true },
      }),
      prisma.resumeVersion.count({
        where: {
          createdAt: { gte: since },
          ...(isSuperAdmin
            ? {}
            : { candidate: { applications: { some: { job: { organizationId: orgId! } } } } }),
        },
      }),
      prisma.candidateProfile.count(
        isSuperAdmin
          ? undefined
          : { where: { applications: { some: { job: { organizationId: orgId! } } } } },
      ),
      isSuperAdmin ? prisma.organization.count() : Promise.resolve(1),
      prisma.sourcedEmail.count({
        where: {
          createdAt: { gte: since },
          ...(isSuperAdmin ? {} : { organizationId: orgId! }),
        },
      }),
      prisma.algorithmConfig.findFirst({
        where: isSuperAdmin ? { organizationId: null } : { organizationId: orgId! },
      }),
      prisma.application.count({
        where: {
          stage: { in: ["Hired", "Joined"] },
          ...(isSuperAdmin ? {} : { job: { organizationId: orgId! } }),
        },
      }),
      prisma.application.findMany({
        where: {
          stage: { notIn: ["Rejected", "Withdrawn", "Hired", "Joined"] },
          ...(isSuperAdmin ? {} : { job: { organizationId: orgId! } }),
        },
        select: {
          id: true,
          stage: true,
          matchScore: true,
          createdAt: true,
          updatedAt: true,
          job: {
            select: {
              id: true,
              title: true,
              department: true,
              location: true,
              skills: true,
              experience: true,
              salaryMin: true,
              salaryMax: true,
              salaryDisplay: true,
              description: true,
              organizationId: true,
            },
          },
          candidate: {
            select: {
              id: true,
              skills: true,
              city: true,
              headline: true,
              summary: true,
              experienceJson: true,
              expectedCtc: true,
              currentCtc: true,
              noticePeriod: true,
              privacyJson: true,
              certifications: true,
            },
          },
          interviews: {
            select: {
              feedbacks: {
                select: {
                  technicalScore: true,
                  problemSolvingScore: true,
                  communicationScore: true,
                  cultureScore: true,
                  recommendation: true,
                },
              },
            },
          },
        },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
    ])

    const interviewsCount = interviewsInPeriod.length
    const distinctInterviewedCandidates = new Set(
      interviewsInPeriod.map((iv) => iv.applicationId ?? iv.id),
    ).size
    const releasedOffers = offers.filter((o) =>
      ["offer released", "accepted", "declined", "joined"].includes(o.status.toLowerCase()),
    )

    const activeJobs = jobs.filter((j) => j.status === "ACTIVE").length
    const scoredApps = applications.filter((a) => typeof a.matchScore === "number" && a.matchScore > 0)
    const avgAiScore = scoredApps.length > 0
      ? Math.round((scoredApps.reduce((sum, a) => sum + a.matchScore, 0) / scoredApps.length) * 10) / 10
      : null

    const hiredApps = applications.filter((a) => ["hired", "joined"].includes(a.stage.toLowerCase()))
    const avgTimeToHireDays = hiredApps.length > 0
      ? Math.round(
          (hiredApps.reduce((sum, a) => {
            const hiredAt = a.statusHistory[0]?.createdAt ?? a.updatedAt
            return sum + Math.max(0, (hiredAt.getTime() - a.createdAt.getTime()) / (1000 * 60 * 60 * 24))
          }, 0) /
            hiredApps.length) *
            10,
        ) / 10
      : null

    const acceptedOffers = releasedOffers.filter((o) =>
      ["accepted", "joined"].includes(o.status.toLowerCase()),
    ).length
    const offerAcceptanceRate = releasedOffers.length > 0
      ? Math.round((acceptedOffers / releasedOffers.length) * 1000) / 10
      : null

    const stageCount = (names: string[]) =>
      applications.filter((a) => names.includes(a.stage.toLowerCase())).length

    const funnel = [
      { stage: "Applied", count: applications.length },
      { stage: "AI Screened", count: scoredApps.length },
      { stage: "Shortlisted", count: stageCount(["shortlisted", "screening", "under review", "assessment"]) },
      { stage: "Interviewed", count: distinctInterviewedCandidates },
      { stage: "Offer Released", count: releasedOffers.length },
      { stage: "Joined", count: hiredApps.length },
    ]

    const jobLocationById = new Map<string, string>()
    const locationMap = new Map<string, { city: string; jobs: number; applications: number; hires: number }>()
    for (const job of jobs) {
      const city = job.location || "Remote"
      jobLocationById.set(job.id, city)
      const entry = locationMap.get(city) ?? { city, jobs: 0, applications: 0, hires: 0 }
      entry.jobs += 1
      entry.applications += job._count.applications
      locationMap.set(city, entry)
    }
    for (const app of hiredApps) {
      const city = jobLocationById.get(app.jobId) || "Remote"
      const entry = locationMap.get(city) ?? { city, jobs: 0, applications: 0, hires: 0 }
      entry.hires += 1
      locationMap.set(city, entry)
    }
    const locations = Array.from(locationMap.values())
      .sort((a, b) => b.applications - a.applications || b.jobs - a.jobs)
      .slice(0, 6)

    const pipelinePredictions = pipelineApps.map((app) => {
      const feedbacks = app.interviews.flatMap((iv) => iv.feedbacks)
      return scoreCandidateForJob(app.candidate, app.job, orgConfig, feedbacks, orgHistoryCount)
        .predictions
    })
    const predCount = pipelinePredictions.length
    const avgOfferAcceptanceProb =
      predCount > 0
        ? Math.round(
            pipelinePredictions.reduce((sum, p) => sum + p.offerAcceptanceProb, 0) / predCount,
          )
        : null
    const avgPredictedTthDays =
      predCount > 0
        ? Math.round(
            pipelinePredictions.reduce((sum, p) => sum + p.estimatedTthDays, 0) / predCount,
          )
        : null
    const highDropoutRiskCount = pipelinePredictions.filter(
      (p) => p.dropoutRisk.level === "High",
    ).length
    const predictionBasis =
      orgHistoryCount >= 10
        ? "Org Calibrated"
        : `Heuristic Baseline (${orgHistoryCount}/10 org records)`

    res.json({
      timeframe,
      kpis: {
        avgTimeToHireDays,
        offerAcceptanceRate,
        totalJobs: jobs.length,
        activeJobs,
        totalApplications: applications.length,
        avgAiScore,
        totalOffers: releasedOffers.length,
        acceptedOffers,
        totalInterviews: interviewsCount,
        totalResumes: resumesCount,
        totalCandidates: candidatesCount,
        totalOrganizations: organizationsCount,
      },
      funnel,
      locations,
      agentActivity: {
        jobsCreated: jobsCreatedInPeriod,
        resumesParsed: resumesCount,
        sourcedEmails: sourcedEmailsCount,
        interviewsScheduled: interviewsCount,
      },
      predictions: {
        avgOfferAcceptanceProb,
        avgPredictedTthDays,
        highDropoutRiskCount,
        predictionBasis,
      },
    })
  } catch (err) {
    handleRouteError(res, err, "admin/analytics")
  }
})

const DEFAULT_INTEGRATIONS = [
  {
    id: "int-1",
    name: "Darwinbox HRMS",
    category: "hris",
    description: "Enterprise HRMS sync for employee master, requisitions & payroll",
    authType: "OAuth 2.0 / MTLS",
    status: "Available",
  },
  {
    id: "int-2",
    name: "Keka HR",
    category: "hris",
    description: "Fast-growing Indian tech startup HR & attendance workflow sync",
    authType: "API Key + Webhook",
    status: "Available",
  },
  {
    id: "int-3",
    name: "RazorpayX Payroll",
    category: "hris",
    description: "Direct candidate reimbursements, signing bonuses & statutory PF/ESIC",
    authType: "Razorpay Connect",
    status: "Available",
  },
  {
    id: "int-4",
    name: "WhatsApp Business API",
    category: "messaging",
    description: "Meta verified Cloud API BSP connection for autonomous NVite campaigns",
    authType: "Meta Graph API v20",
    status: "Available",
  },
  {
    id: "int-5",
    name: "Slack Hiring Rooms",
    category: "messaging",
    description: "Instant candidate submission alerts and 1-click recruiter approvals",
    authType: "Slack Bot Token",
    status: "Available",
  },
  {
    id: "int-6",
    name: "Google Workspace & Meet",
    category: "calendar",
    description: "Automated panel calendar availability and video interview links",
    authType: "Google Service Account",
    status: "Available",
  },
  {
    id: "int-7",
    name: "Microsoft Teams & 365",
    category: "calendar",
    description: "Outlook calendar scheduling and automated MS Teams room links",
    authType: "Azure AD App",
    status: "Available",
  },
  {
    id: "int-8",
    name: "HackerEarth Assessments",
    category: "assessment",
    description: "Technical coding assessments, proctoring scores & report sync",
    authType: "HackerEarth API",
    status: "Available",
  },
]

router.get("/integrations", requireAuth, requireRole("SUPER_ADMIN"), async (_req, res) => {
  try {
    const existingCount = await prisma.platformIntegration.count()
    if (existingCount === 0) {
      await prisma.platformIntegration.createMany({
        data: DEFAULT_INTEGRATIONS,
        skipDuplicates: true,
      })
    }
    const integrations = await prisma.platformIntegration.findMany({
      orderBy: { id: "asc" },
      take: 100,
      omit: { apiKeyEncrypted: true },
    })
    res.json({ integrations })
  } catch (err) {
    handleRouteError(res, err, "admin/list-integrations")
  }
})

const configureIntegrationSchema = z.object({
  webhookUrl: z.string().trim().url("Valid webhook URL is required").max(2048),
  apiKey: z.string().trim().max(500).optional(),
  syncCadence: z.string().trim().min(1).max(60),
  connect: z.boolean().optional(),
})

router.put("/integrations/:id", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const existing = await prisma.platformIntegration.findUnique({ where: { id: req.params.id } })
    if (!existing) return res.status(404).json({ error: "Integration not found" })

    const parsed = configureIntegrationSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid integration payload" })
    }

    let safeWebhookUrl: string
    try {
      safeWebhookUrl = (await assertSafeServiceUrlResolved(parsed.data.webhookUrl, { label: "Webhook URL" })).url
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        return res.status(400).json({ error: err.message })
      }
      throw err
    }

    const rawKey = parsed.data.apiKey?.trim() ?? ""
    if (rawKey.startsWith("enc:v1:")) {
      return res.status(400).json({ error: "Invalid API key value" })
    }
    const hasCredentials = rawKey.length >= 6 || Boolean(existing.apiKeyHint)
    if (parsed.data.connect !== false && !hasCredentials) {
      return res.status(400).json({
        error: "A valid API Key or OAuth Client Secret (at least 6 characters) is required to connect.",
      })
    }

    const nextHint = rawKey.length >= 6 ? `••••${rawKey.slice(-4)}` : existing.apiKeyHint
    const nextEncrypted = rawKey.length >= 6 ? encryptSecret(rawKey) : existing.apiKeyEncrypted
    const shouldConnect = parsed.data.connect !== false && hasCredentials

    const updated = await prisma.$transaction(async (tx) => {
      const record = await tx.platformIntegration.update({
        where: { id: existing.id },
        data: {
          webhookUrl: safeWebhookUrl,
          apiKeyHint: nextHint,
          apiKeyEncrypted: nextEncrypted,
          syncCadence: parsed.data.syncCadence,
          status: shouldConnect ? "Connected" : existing.status,
          lastSyncAt: shouldConnect ? new Date() : existing.lastSyncAt,
        },
        omit: { apiKeyEncrypted: true },
      })

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: shouldConnect ? "INTEGRATION_CONNECTED" : "INTEGRATION_CONFIGURED",
          targetType: "PlatformIntegration",
          targetId: record.id,
          metadata: { name: record.name, status: record.status },
        },
      })

      return record
    })

    res.json({ integration: updated })
  } catch (err) {
    handleRouteError(res, err, "admin/configure-integration")
  }
})

router.post("/integrations/:id/disconnect", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const existing = await prisma.platformIntegration.findUnique({ where: { id: req.params.id } })
    if (!existing) return res.status(404).json({ error: "Integration not found" })

    const updated = await prisma.$transaction(async (tx) => {
      const record = await tx.platformIntegration.update({
        where: { id: existing.id },
        data: {
          status: "Available",
          apiKeyHint: null,
          apiKeyEncrypted: null,
          lastSyncAt: null,
        },
        omit: { apiKeyEncrypted: true },
      })

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "INTEGRATION_DISCONNECTED",
          targetType: "PlatformIntegration",
          targetId: record.id,
          metadata: { name: record.name },
        },
      })

      return record
    })

    res.json({ integration: updated })
  } catch (err) {
    handleRouteError(res, err, "admin/disconnect-integration")
  }
})

router.post("/integrations/sync", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const connected = await prisma.platformIntegration.findMany({
      where: { status: "Connected" },
      take: 100,
    })
    if (connected.length === 0) {
      return res.json({ synced: 0, failed: 0, results: [], message: "No integrations are currently configured." })
    }

    const now = new Date()
    let synced = 0
    let failed = 0
    const succeededIds: string[] = []
    const results: Array<{ id: string; name: string; ok: boolean; status?: number; error?: string }> = []

    for (const item of connected) {
      if (!item.webhookUrl) {
        failed += 1
        results.push({ id: item.id, name: item.name, ok: false, error: "Missing webhook URL" })
        continue
      }
      try {
        const safe = await assertSafeServiceUrlResolved(item.webhookUrl, { label: "Webhook URL" })
        const secret = decryptSecret(item.apiKeyEncrypted)
        const isSlack = `${item.id} ${item.name}`.toLowerCase().includes("slack")
        const payload = isSlack
          ? { text: `MakersCorner integration sync ping for ${item.name} (${item.id}) at ${now.toISOString()}` }
          : { event: "integration.sync", integrationId: item.id, timestamp: now.toISOString() }
        const body = JSON.stringify(payload)
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          ...(secret
            ? {
                "X-MakersCorner-Signature": `sha256=${crypto
                  .createHmac("sha256", secret)
                  .update(body)
                  .digest("hex")}`,
              }
            : {}),
        }
        const probe = await pinnedRequest(safe, {
          method: "POST",
          headers,
          body,
          timeoutMs: 5000,
        })
        if (probe.ok) {
          succeededIds.push(item.id)
          synced += 1
          results.push({ id: item.id, name: item.name, ok: true, status: probe.status })
        } else {
          failed += 1
          results.push({
            id: item.id,
            name: item.name,
            ok: false,
            status: probe.status,
            error: `HTTP ${probe.status}`,
          })
        }
      } catch (err) {
        failed += 1
        results.push({
          id: item.id,
          name: item.name,
          ok: false,
          error: err instanceof Error ? err.message : "Sync request failed",
        })
      }
    }

    await prisma.$transaction(async (tx) => {
      for (const id of succeededIds) {
        await tx.platformIntegration.update({
          where: { id },
          data: {
            lastSyncAt: now,
            eventsCount: { increment: 1 },
          },
        })
      }
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "INTEGRATIONS_SYNCED",
          targetType: "PlatformIntegration",
          targetId: "global",
          metadata: { syncedCount: synced, failedCount: failed },
        },
      })
    })

    res.json({
      synced,
      failed,
      results,
      lastSyncAt: now.toISOString(),
      message:
        failed > 0
          ? `Synced ${synced} integration(s); ${failed} failed.`
          : `Synced ${synced} integration(s).`,
    })
  } catch (err) {
    handleRouteError(res, err, "admin/sync-integrations")
  }
})

// GET /api/admin/ai-usage — Postgres-persisted monthly AI token & spend summary (IMP-002)
router.get(
  "/ai-usage",
  requireAuth,
  requireRole("SUPER_ADMIN", "COMPANY_ADMIN"),
  async (req, res) => {
    try {
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN"
      const orgId = isSuperAdmin
        ? typeof req.query.organizationId === "string" && req.query.organizationId.trim()
          ? req.query.organizationId.trim()
          : null
        : req.user!.organizationId

      if (!isSuperAdmin && !orgId) {
        return res.status(403).json({ error: "Organization scope required" })
      }

      const [usage, globalSettings, byProviderRows] = await Promise.all([
        getMonthlyAiUsage(orgId),
        prisma.aISettings.findFirst({
          where: { organizationId: null },
          orderBy: { createdAt: "asc" },
          select: { monthlySpendCapUsd: true },
        }),
        prisma.aiUsageLog.groupBy({
          by: ["provider"],
          where: {
            monthKey: new Date().toISOString().slice(0, 7),
            ...(orgId ? { organizationId: orgId } : {}),
          },
          _sum: {
            estimatedCostUsd: true,
            promptTokens: true,
            completionTokens: true,
          },
          _count: { id: true },
        }),
      ])

      const globalCapUsd =
        typeof globalSettings?.monthlySpendCapUsd === "number"
          ? globalSettings.monthlySpendCapUsd
          : null
      // Never compare org-scoped spend against the global platform cap (S-022).
      const monthlySpendCapUsd = isSuperAdmin && !orgId ? globalCapUsd : null
      const capPercent =
        monthlySpendCapUsd !== null && monthlySpendCapUsd > 0
          ? Math.round((usage.totalCostUsd / monthlySpendCapUsd) * 1000) / 10
          : null

      res.json({
        monthKey: usage.monthKey,
        totalCostUsd: usage.totalCostUsd,
        totalPromptTokens: usage.totalPromptTokens,
        totalCompletionTokens: usage.totalCompletionTokens,
        calls: usage.calls,
        monthlySpendCapUsd,
        capPercent,
        capScope: "GLOBAL",
        orgBudgetConfigured: false,
        byProvider: byProviderRows
          .map((row) => ({
            provider: row.provider,
            calls: row._count.id ?? 0,
            promptTokens: row._sum.promptTokens ?? 0,
            completionTokens: row._sum.completionTokens ?? 0,
            estimatedCostUsd: row._sum.estimatedCostUsd ?? 0,
          }))
          .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd),
      })
    } catch (err) {
      handleRouteError(res, err, "admin/ai-usage")
    }
  },
)

router.get("/agent-runs", requireAuth, requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])), async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, Number.parseInt(String(req.query.days ?? "7"), 10) || 7))
    const since = new Date(Date.now() - days * 86_400_000)
    // Platform admins see every run; employer portals see their own organization.
    const scope =
      req.user!.role === "SUPER_ADMIN"
        ? {}
        : { actor: { organizationId: req.user!.organizationId ?? "__unscoped__" } }

    const logs = await prisma.auditLog.findMany({
      where: { action: "AI_AGENT_RUN", createdAt: { gte: since }, ...scope },
      orderBy: { createdAt: "desc" },
      take: 500,
      include: { actor: { select: { fullName: true, email: true } } },
    })

    const runs = logs.map((log) => {
      const meta = (log.metadata ?? {}) as Record<string, unknown>
      return {
        id: log.id,
        agent: log.targetId,
        feature: typeof meta.feature === "string" ? meta.feature : "",
        status: meta.status === "error" ? "error" : "ok",
        durationMs: Number(meta.durationMs ?? 0) || 0,
        estimatedTokens: Number(meta.estimatedTokens ?? 0) || 0,
        actor: log.actor?.fullName ?? log.actor?.email ?? "System",
        createdAt: log.createdAt.toISOString(),
      }
    })

    const errorCount = runs.filter((run) => run.status === "error").length
    const totalDuration = runs.reduce((sum, run) => sum + run.durationMs, 0)
    const totalTokens = runs.reduce((sum, run) => sum + run.estimatedTokens, 0)

    const perAgent = new Map<string, { runs: number; errors: number; durationMs: number; tokens: number }>()
    for (const run of runs) {
      const entry = perAgent.get(run.agent) ?? { runs: 0, errors: 0, durationMs: 0, tokens: 0 }
      entry.runs += 1
      if (run.status === "error") entry.errors += 1
      entry.durationMs += run.durationMs
      entry.tokens += run.estimatedTokens
      perAgent.set(run.agent, entry)
    }

    const perDay = new Map<string, number>()
    for (let index = days - 1; index >= 0; index -= 1) {
      const day = new Date(Date.now() - index * 86_400_000)
      perDay.set(day.toISOString().slice(0, 10), 0)
    }
    for (const run of runs) {
      const key = run.createdAt.slice(0, 10)
      if (perDay.has(key)) perDay.set(key, (perDay.get(key) ?? 0) + 1)
    }

    res.json({
      windowDays: days,
      runs: runs.slice(0, 25),
      summary: {
        totalRuns: runs.length,
        errorCount,
        successRate: runs.length ? Math.round(((runs.length - errorCount) / runs.length) * 100) : null,
        avgDurationMs: runs.length ? Math.round(totalDuration / runs.length) : null,
        estimatedTokens: totalTokens,
      },
      byAgent: [...perAgent.entries()]
        .map(([agent, entry]) => ({
          agent,
          runs: entry.runs,
          errors: entry.errors,
          avgDurationMs: Math.round(entry.durationMs / entry.runs),
          estimatedTokens: entry.tokens,
        }))
        .sort((a, b) => b.runs - a.runs),
      daily: [...perDay.entries()].map(([date, count]) => ({ date, runs: count })),
    })
  } catch (err) {
    handleRouteError(res, err, "admin/agent-runs")
  }
})

// GET /api/admin/agents/control — Kill switch, spend cap & paused agents
router.get(
  "/agents/control",
  requireAuth,
  requireRole("COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req, res) => {
    try {
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN"
      const globalSettings = await prisma.aISettings.findFirst({
        where: { organizationId: null },
        orderBy: { createdAt: "asc" },
        select: { agentKillSwitch: true, monthlySpendCapUsd: true, pausedAgents: true },
      })
      res.status(200).json({
        control: {
          agentKillSwitch: globalSettings?.agentKillSwitch ?? false,
          ...(isSuperAdmin ? { monthlySpendCapUsd: globalSettings?.monthlySpendCapUsd ?? 500 } : {}),
          pausedAgents: globalSettings?.pausedAgents ?? [],
        },
      })
    } catch (err) {
      handleRouteError(res, err, "admin/agents/control:get")
    }
  },
)

const agentControlSchema = z.object({
  agentKillSwitch: z.boolean().optional(),
  monthlySpendCapUsd: z.number().finite().int().min(0).max(1_000_000).optional(),
  pausedAgents: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
})

// PUT /api/admin/agents/control — Persist global kill switch, spend cap & paused agents (SUPER_ADMIN only)
router.put(
  "/agents/control",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req, res) => {
    const parsed = agentControlSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid agent control settings" })
      return
    }
    try {
      const { agentKillSwitch, monthlySpendCapUsd, pausedAgents } = parsed.data

      const { targetId, updated } = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(739182041)`
        const existing = await tx.aISettings.findFirst({
          where: { organizationId: null },
          orderBy: { createdAt: "asc" },
        })
        const row = existing
          ? await tx.aISettings.update({
              where: { id: existing.id },
              data: {
                ...(agentKillSwitch !== undefined ? { agentKillSwitch } : {}),
                ...(monthlySpendCapUsd !== undefined ? { monthlySpendCapUsd } : {}),
                ...(pausedAgents !== undefined ? { pausedAgents } : {}),
              },
              select: { id: true, agentKillSwitch: true, monthlySpendCapUsd: true, pausedAgents: true },
            })
          : await tx.aISettings.create({
              data: {
                organizationId: null,
                agentKillSwitch: agentKillSwitch ?? false,
                monthlySpendCapUsd: monthlySpendCapUsd ?? 500,
                pausedAgents: pausedAgents ?? [],
              },
              select: { id: true, agentKillSwitch: true, monthlySpendCapUsd: true, pausedAgents: true },
            })
        return {
          targetId: row.id,
          updated: {
            agentKillSwitch: row.agentKillSwitch,
            monthlySpendCapUsd: row.monthlySpendCapUsd,
            pausedAgents: row.pausedAgents,
          },
        }
      })

      invalidateAISettingsCache(null)

      await prisma.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "AGENT_CONTROL_UPDATED",
          targetType: "AISettings",
          targetId,
          metadata: {
            agentKillSwitch: updated.agentKillSwitch,
            monthlySpendCapUsd: updated.monthlySpendCapUsd,
            pausedAgents: updated.pausedAgents,
          },
        },
      })

      res.status(200).json({ control: updated })
    } catch (err) {
      handleRouteError(res, err, "admin/agents/control:put")
    }
  },
)

// GET /api/admin/security — Live security posture metrics
router.get(
  "/security",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (_req, res) => {
    try {
      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000)
      const [
        activeUsers,
        inactiveUsers,
        totalOrgs,
        pendingOrgs,
        auditLogs24h,
        failedOutboxCount,
        failedAgentRuns24h,
        recentLogs,
        openJobReportsCount,
      ] = await Promise.all([
        prisma.user.count({ where: { isActive: true } }),
        prisma.user.count({ where: { isActive: false } }),
        prisma.organization.count(),
        prisma.organization.count({ where: { status: "PENDING_APPROVAL" } }),
        prisma.auditLog.count({ where: { createdAt: { gte: since24h } } }),
        prisma.domainEventOutbox.count({ where: { status: "FAILED" } }),
        prisma.auditLog.count({
          where: {
            action: "AI_AGENT_RUN",
            createdAt: { gte: since24h },
            metadata: { path: ["status"], equals: "error" },
          },
        }),
        prisma.auditLog.findMany({
          orderBy: { createdAt: "desc" },
          take: 8,
          select: { id: true, action: true, targetType: true, createdAt: true },
        }),
        prisma.jobReport.count({ where: { status: "OPEN" } }),
      ])
      res.status(200).json({
        security: {
          activeUsers,
          inactiveUsers,
          totalOrgs,
          pendingOrgs,
          auditLogs24h,
          failedOutboxCount,
          failedAgentRuns24h,
          openJobReportsCount,
          httpOnlyCookies: true,
          csrfOriginCheck: true,
          rateLimitingEnabled: true,
          recentLogs,
        },
      })
    } catch (err) {
      handleRouteError(res, err, "admin/security")
    }
  },
)

router.get(
  "/job-reports",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (_req, res) => {
    try {
      const rows = await prisma.jobReport.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
      })
      const jobIds = Array.from(new Set(rows.map((r) => r.jobId)))
      const jobs = jobIds.length
        ? await prisma.job.findMany({
            where: { id: { in: jobIds } },
            take: 100,
            select: {
              id: true,
              title: true,
              organizationId: true,
              organization: { select: { name: true } },
            },
          })
        : []
      const jobById = new Map(jobs.map((j) => [j.id, j]))

      const reports = rows.map((r) => {
        const job = jobById.get(r.jobId)
        return {
          id: r.id,
          jobId: r.jobId,
          jobTitle: job?.title ?? "Job Listing",
          orgName: job?.organization.name ?? "Organization",
          organizationId: job?.organizationId ?? null,
          reason: r.reason,
          details: r.details,
          createdAt: r.createdAt.toISOString(),
          status: r.status,
          resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
        }
      })
      res.json({ reports })
    } catch (err) {
      handleRouteError(res, err, "admin/job-reports")
    }
  },
)

router.patch(
  "/job-reports/:id",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req, res) => {
    const parsed = z
      .object({
        action: z.enum(["DISMISS", "PAUSE_JOB"]),
        note: z.string().trim().max(500).optional(),
      })
      .safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid moderation action" })
    }
    const reportId = String(req.params.id)
    const nextStatus = parsed.data.action === "PAUSE_JOB" ? "JOB_PAUSED" : "DISMISSED"
    try {
      const report = await prisma.jobReport.findUnique({
        where: { id: reportId },
      })
      if (!report) {
        return res.status(404).json({ error: "Job report not found" })
      }
      if (report.status !== "OPEN") {
        return res.status(409).json({ error: "This job report has already been resolved." })
      }
      if (parsed.data.action === "PAUSE_JOB") {
        const paused = await prisma.job.updateMany({
          where: { id: report.jobId },
          data: { status: "PAUSED" },
        })
        if (paused.count === 0) {
          return res.status(404).json({ error: "Reported job no longer exists." })
        }
      }
      await prisma.$transaction(async (tx) => {
        await tx.jobReport.update({
          where: { id: report.id },
          data: {
            status: nextStatus,
            resolutionNote: parsed.data.note || "",
            resolvedById: req.user!.id,
            resolvedAt: new Date(),
          },
        })
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "JOB_REPORT_RESOLVED",
            targetType: "Job",
            targetId: report.jobId,
            metadata: {
              reportId: report.id,
              resolution: nextStatus,
              note: parsed.data.note || "",
            },
          },
        })
      })
      res.json({
        ok: true,
        id: reportId,
        status: nextStatus,
      })
    } catch (err) {
      handleRouteError(res, err, "admin/resolve-job-report")
    }
  },
)

const DEFAULT_PLATFORM_POLICY = {
  flags: {
    autonomousMatching: true,
    whatsappOutreach: true,
    enforceSsoEnterprise: true,
    aiBiasGuardrails: true,
  },
  retentionDays: "365",
  defaultRegion: "ap-south-1 (Mumbai)",
}

const platformPolicySchema = z.object({
  flags: z.object({
    autonomousMatching: z.boolean(),
    whatsappOutreach: z.boolean(),
    enforceSsoEnterprise: z.boolean(),
    aiBiasGuardrails: z.boolean(),
  }),
  retentionDays: z.enum(["180", "365", "730"]),
  defaultRegion: z.string().trim().min(2).max(100),
})

router.get(
  "/policy",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (_req, res) => {
    try {
      const globalSettings = await prisma.aISettings.findFirst({
        where: { organizationId: null },
        orderBy: { createdAt: "asc" },
        select: { platformPolicyJson: true },
      })
      const raw = globalSettings?.platformPolicyJson
      const parsed = platformPolicySchema.safeParse(raw)
      res.json({ policy: parsed.success ? parsed.data : DEFAULT_PLATFORM_POLICY })
    } catch (err) {
      handleRouteError(res, err, "admin/get-policy")
    }
  },
)

router.put(
  "/policy",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req, res) => {
    const parsed = platformPolicySchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid policy payload" })
    }
    try {
      const targetId = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(739182041)`
        const existing = await tx.aISettings.findFirst({
          where: { organizationId: null },
          orderBy: { createdAt: "asc" },
        })
        const row = existing
          ? await tx.aISettings.update({
              where: { id: existing.id },
              data: { platformPolicyJson: parsed.data },
              select: { id: true },
            })
          : await tx.aISettings.create({
              data: { organizationId: null, platformPolicyJson: parsed.data },
              select: { id: true },
            })
        return row.id
      })
      await prisma.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "PLATFORM_POLICY_UPDATED",
          targetType: "AISettings",
          targetId,
          metadata: parsed.data,
        },
      })
      invalidateAISettingsCache(null)
      res.json({ policy: parsed.data })
    } catch (err) {
      handleRouteError(res, err, "admin/update-policy")
    }
  },
)

router.get(
  "/events/health",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (_req, res) => {
    try {
      const outbox = await getOutboxStats()
      res.json({ events: getDomainEventMetrics(), outbox })
    } catch (err) {
      handleRouteError(res, err, "admin/events-health")
    }
  },
)

// --- IMP-004: Human Approval Queue ---
router.get(
  "/approvals",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req, res) => {
    try {
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN"
      const orgId = req.user!.organizationId
      if (!isSuperAdmin && !orgId) {
        return res.status(403).json({ error: "Organization scope required" })
      }
      const statusParam = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : ""
      const allowedStatuses = new Set(["PENDING", "APPROVED", "REJECTED"])
      const where = {
        ...(isSuperAdmin
          ? typeof req.query.organizationId === "string" && req.query.organizationId.trim()
            ? { organizationId: req.query.organizationId.trim() }
            : {}
          : { organizationId: orgId! }),
        ...(statusParam && allowedStatuses.has(statusParam) ? { status: statusParam } : {}),
      }
      const approvals = await prisma.agentApproval.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 100,
      })
      res.json({ approvals })
    } catch (err) {
      handleRouteError(res, err, "admin/list-approvals")
    }
  },
)

const approvalScalarSchema = z.union([
  z.string().max(4000),
  z.number().finite(),
  z.boolean(),
  z.null(),
])

const approvalPayloadValueSchema = z.union([
  approvalScalarSchema,
  z.array(approvalScalarSchema).max(100),
  z
    .record(z.string().max(120), approvalScalarSchema)
    .refine((obj) => Object.keys(obj).length <= 50, {
      message: "Nested payload object has too many keys (max 50)",
    }),
])

const createApprovalSchema = z.object({
  organizationId: z.string().trim().min(1).max(120).optional(),
  agentName: z.string().trim().min(1).max(120),
  actionType: z.string().trim().min(1).max(120),
  targetType: z.string().trim().min(1).max(120),
  targetId: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(1000),
  payloadJson: z
    .record(z.string().max(120), approvalPayloadValueSchema)
    .refine((obj) => Object.keys(obj).length <= 100, {
      message: "payloadJson has too many keys (max 100)",
    })
    .optional(),
})

router.post(
  "/approvals",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req, res) => {
    const parsed = createApprovalSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid approval payload" })
    }
    try {
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN"
      const orgId = isSuperAdmin
        ? parsed.data.organizationId || req.user!.organizationId || ""
        : req.user!.organizationId || ""
      if (!orgId) {
        return res.status(isSuperAdmin ? 400 : 403).json({ error: "Valid organizationId is required" })
      }
      const approval = await prisma.$transaction(async (tx) => {
        const created = await tx.agentApproval.create({
          data: {
            organizationId: orgId,
            agentName: parsed.data.agentName,
            actionType: parsed.data.actionType,
            targetType: parsed.data.targetType,
            targetId: parsed.data.targetId,
            summary: parsed.data.summary,
            payloadJson: (parsed.data.payloadJson ?? {}) as object,
            status: "PENDING",
            requestedById: req.user!.id,
          },
        })
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: orgId,
            action: "AGENT_APPROVAL_CREATED",
            targetType: "AgentApproval",
            targetId: created.id,
            metadata: {
              agentName: created.agentName,
              actionType: created.actionType,
              targetType: created.targetType,
              targetId: created.targetId,
            },
          },
        })
        return created
      })
      res.status(201).json({ approval })
    } catch (err) {
      handleRouteError(res, err, "admin/create-approval")
    }
  },
)

const reviewApprovalSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  reviewNote: z.string().trim().max(1000).optional(),
})

router.patch(
  "/approvals/:id",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req, res) => {
    const parsed = reviewApprovalSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid approval review payload" })
    }
    const approvalId = String(req.params.id)
    try {
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN"
      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.agentApproval.findUnique({ where: { id: approvalId } })
        if (!existing) {
          throw Object.assign(new Error("Approval item not found"), { statusCode: 404 })
        }
        if (!isSuperAdmin && existing.organizationId !== req.user!.organizationId) {
          throw Object.assign(new Error("Forbidden"), { statusCode: 403 })
        }
        if (existing.status !== "PENDING") {
          throw Object.assign(new Error("This approval item has already been reviewed"), { statusCode: 409 })
        }
        const row = await tx.agentApproval.update({
          where: { id: approvalId },
          data: {
            status: parsed.data.status,
            reviewNote: parsed.data.reviewNote ?? "",
            reviewedById: req.user!.id,
            reviewedAt: new Date(),
          },
        })
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId: row.organizationId,
            action:
              parsed.data.status === "APPROVED"
                ? "AGENT_APPROVAL_APPROVED"
                : "AGENT_APPROVAL_REJECTED",
            targetType: "AgentApproval",
            targetId: row.id,
            metadata: {
              agentName: row.agentName,
              actionType: row.actionType,
              status: row.status,
              reviewNote: row.reviewNote,
            },
          },
        })
        return row
      })

      if (updated.requestedById) {
        void notifyUser(updated.requestedById, {
          organizationId: updated.organizationId,
          category: "SYSTEM",
          title: `Agent approval ${updated.status.toLowerCase()}`,
          detail: `${updated.agentName}: ${updated.summary}`,
          to: "/admin/agents",
        })
      }

      res.json({ approval: updated })
    } catch (err) {
      handleRouteError(res, err, "admin/review-approval")
    }
  },
)

// --- IMP-049: Prompt Registry ---
router.get(
  "/prompts",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req, res) => {
    try {
      const agentName = typeof req.query.agentName === "string" ? req.query.agentName.trim() : ""
      const prompts = await prisma.promptTemplate.findMany({
        where: agentName ? { agentName } : undefined,
        orderBy: [{ agentName: "asc" }, { version: "desc" }],
        take: 200,
      })
      res.json({ prompts })
    } catch (err) {
      handleRouteError(res, err, "admin/list-prompts")
    }
  },
)

const createPromptSchema = z.object({
  agentName: z.string().trim().min(1).max(120),
  systemPrompt: z.string().trim().min(1).max(20000),
  userTemplate: z.string().max(20000).optional(),
  notes: z.string().trim().max(1000).optional(),
  isActive: z.boolean().optional(),
})

router.post(
  "/prompts",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req, res) => {
    const parsed = createPromptSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid prompt template payload" })
    }
    try {
      const shouldActivate = parsed.data.isActive ?? true
      const prompt = await prisma.$transaction(async (tx) => {
        const agg = await tx.promptTemplate.aggregate({
          where: { agentName: parsed.data.agentName },
          _max: { version: true },
        })
        const nextVersion = (agg._max.version ?? 0) + 1
        if (shouldActivate) {
          await tx.promptTemplate.updateMany({
            where: { agentName: parsed.data.agentName, isActive: true },
            data: { isActive: false },
          })
        }
        const created = await tx.promptTemplate.create({
          data: {
            agentName: parsed.data.agentName,
            version: nextVersion,
            systemPrompt: parsed.data.systemPrompt,
            userTemplate: parsed.data.userTemplate ?? "",
            notes: parsed.data.notes ?? "",
            isActive: shouldActivate,
            createdById: req.user!.id,
          },
        })
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "PROMPT_TEMPLATE_CREATED",
            targetType: "PromptTemplate",
            targetId: created.id,
            metadata: {
              agentName: created.agentName,
              version: created.version,
              isActive: created.isActive,
            },
          },
        })
        return created
      })
      res.status(201).json({ prompt })
    } catch (err) {
      handleRouteError(res, err, "admin/create-prompt")
    }
  },
)

router.patch(
  "/prompts/:id/activate",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req, res) => {
    const promptId = String(req.params.id)
    try {
      const prompt = await prisma.$transaction(async (tx) => {
        const existing = await tx.promptTemplate.findUnique({ where: { id: promptId } })
        if (!existing) {
          throw Object.assign(new Error("Prompt template not found"), { statusCode: 404 })
        }
        await tx.promptTemplate.updateMany({
          where: { agentName: existing.agentName, id: { not: existing.id } },
          data: { isActive: false },
        })
        const activated = await tx.promptTemplate.update({
          where: { id: existing.id },
          data: { isActive: true },
        })
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "PROMPT_TEMPLATE_ACTIVATED",
            targetType: "PromptTemplate",
            targetId: activated.id,
            metadata: { agentName: activated.agentName, version: activated.version },
          },
        })
        return activated
      })
      res.json({ prompt })
    } catch (err) {
      handleRouteError(res, err, "admin/activate-prompt")
    }
  },
)

// --- IMP-009: Hash-Chained JSONL Audit Ledger Export ---
router.get(
  "/audit-logs/export",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (_req, res) => {
    try {
      const logs = await prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 1000,
      })
      const chronological = logs.reverse()

      // Anchor this export to the persisted chainHash of the row immediately
      // preceding the export window so exports link cryptographically (S-018).
      let chainStartPrevHash = "0".repeat(64)
      if (chronological.length > 0) {
        const first = chronological[0]
        const preceding = await prisma.auditLog.findFirst({
          where: {
            OR: [
              { createdAt: { lt: first.createdAt } },
              { createdAt: first.createdAt, id: { lt: first.id } },
            ],
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { chainHash: true },
        })
        if (preceding?.chainHash) {
          chainStartPrevHash = preceding.chainHash
        }
      }

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8")
      res.setHeader("Content-Disposition", 'attachment; filename="audit-ledger.jsonl"')
      res.setHeader("X-Content-Type-Options", "nosniff")

      let prevHash = chainStartPrevHash
      for (let i = 0; i < chronological.length; i += 1) {
        const log = chronological[i]
        const record = {
          id: log.id,
          actorId: log.actorId,
          organizationId: log.organizationId,
          action: log.action,
          targetType: log.targetType,
          targetId: log.targetId,
          metadata: log.metadata,
          createdAt: log.createdAt.toISOString(),
          prevHash,
        }
        const computedHash = crypto
          .createHash("sha256")
          .update(JSON.stringify(record))
          .digest("hex")
        const hash = log.chainHash || computedHash
        if (!log.chainHash) {
          await prisma.auditLog
            .update({
              where: { id: log.id },
              data: { chainHash: computedHash },
            })
            .catch((err) => {
              console.warn(
                "[admin/export-audit-logs] Failed to persist chainHash:",
                err instanceof Error ? err.message : err,
              )
            })
        }
        res.write(
          `${JSON.stringify({
            ...record,
            hash,
            ...(i === 0 ? { chainStartPrevHash } : {}),
          })}\n`,
        )
        prevHash = hash
      }
      res.end()
    } catch (err) {
      handleRouteError(res, err, "admin/export-audit-logs")
    }
  },
)

// --- IMP-070: Feature Flags ---
const featureFlagKeySchema = z.string().trim().regex(/^[a-zA-Z0-9._:-]{1,100}$/, "Invalid feature flag key")

router.get(
  "/feature-flags",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (_req, res) => {
    try {
      const flags = await prisma.featureFlag.findMany({
        orderBy: { key: "asc" },
        take: 200,
      })
      res.json({ flags })
    } catch (err) {
      handleRouteError(res, err, "admin/list-feature-flags")
    }
  },
)

const upsertFeatureFlagSchema = z.object({
  description: z.string().trim().max(500).optional(),
  enabled: z.boolean(),
  rolloutPercent: z.number().int().min(0).max(100).optional(),
  orgIds: z.array(z.string().trim().min(1).max(120)).max(500).optional(),
  roles: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
})

router.put(
  "/feature-flags/:key",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req, res) => {
    const keyParsed = featureFlagKeySchema.safeParse(req.params.key)
    if (!keyParsed.success) {
      return res.status(400).json({ error: keyParsed.error.issues[0]?.message || "Invalid feature flag key" })
    }
    const parsed = upsertFeatureFlagSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid feature flag payload" })
    }
    const key = keyParsed.data
    try {
      const flag = await prisma.$transaction(async (tx) => {
        const row = await tx.featureFlag.upsert({
          where: { key },
          update: {
            ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
            enabled: parsed.data.enabled,
            ...(parsed.data.rolloutPercent !== undefined ? { rolloutPercent: parsed.data.rolloutPercent } : {}),
            ...(parsed.data.orgIds !== undefined ? { orgIds: parsed.data.orgIds } : {}),
            ...(parsed.data.roles !== undefined ? { roles: parsed.data.roles } : {}),
            updatedById: req.user!.id,
          },
          create: {
            key,
            description: parsed.data.description ?? "",
            enabled: parsed.data.enabled,
            rolloutPercent: parsed.data.rolloutPercent ?? 100,
            orgIds: parsed.data.orgIds ?? [],
            roles: parsed.data.roles ?? [],
            updatedById: req.user!.id,
          },
        })
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "FEATURE_FLAG_UPSERTED",
            targetType: "FeatureFlag",
            targetId: key,
            metadata: { enabled: row.enabled, rolloutPercent: row.rolloutPercent },
          },
        })
        return row
      })
      res.json({ flag })
    } catch (err) {
      handleRouteError(res, err, "admin/upsert-feature-flag")
    }
  },
)

router.delete(
  "/feature-flags/:key",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req, res) => {
    const keyParsed = featureFlagKeySchema.safeParse(req.params.key)
    if (!keyParsed.success) {
      return res.status(400).json({ error: keyParsed.error.issues[0]?.message || "Invalid feature flag key" })
    }
    const key = keyParsed.data
    try {
      await prisma.$transaction(async (tx) => {
        await tx.featureFlag.delete({ where: { key } })
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            action: "FEATURE_FLAG_DELETED",
            targetType: "FeatureFlag",
            targetId: key,
            metadata: { key },
          },
        })
      })
      res.json({ ok: true, key })
    } catch (err) {
      handleRouteError(res, err, "admin/delete-feature-flag")
    }
  },
)

// --- IMP-063: Credit Ledger ---
router.get(
  "/credits/ledger",
  requireAuth,
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (req, res) => {
    try {
      const isSuperAdmin = req.user!.role === "SUPER_ADMIN"
      const orgId = isSuperAdmin
        ? typeof req.query.organizationId === "string" && req.query.organizationId.trim()
          ? req.query.organizationId.trim()
          : null
        : req.user!.organizationId
      if (!isSuperAdmin && !orgId) {
        return res.status(403).json({ error: "Organization scope required" })
      }
      const entries = await prisma.creditLedgerEntry.findMany({
        where: orgId ? { organizationId: orgId } : undefined,
        orderBy: { createdAt: "desc" },
        take: 200,
      })
      res.json({ entries })
    } catch (err) {
      handleRouteError(res, err, "admin/list-credit-ledger")
    }
  },
)

const creditLedgerEntrySchema = z.object({
  organizationId: z.string().trim().min(1).max(120),
  type: z.enum(["GRANT", "ADJUSTMENT", "REFUND", "CONSUME"]),
  amount: z.number().int().refine((n) => n !== 0 && Math.abs(n) <= 10_000_000, {
    message: "Amount must be a non-zero integer up to 10,000,000",
  }),
  reason: z.string().trim().min(1).max(500),
  referenceId: z.string().trim().max(120).optional(),
})

router.post(
  "/credits/ledger",
  requireAuth,
  requireRole("SUPER_ADMIN"),
  async (req, res) => {
    const parsed = creditLedgerEntrySchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid credit ledger payload" })
    }
    const { organizationId, type, amount, reason, referenceId } = parsed.data
    const delta =
      type === "CONSUME"
        ? -Math.abs(amount)
        : type === "GRANT" || type === "REFUND"
          ? Math.abs(amount)
          : amount
    try {
      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`
        const org = await tx.organization.findUnique({
          where: { id: organizationId },
          select: { id: true, creditsCap: true },
        })
        if (!org) {
          throw Object.assign(new Error("Organization not found"), { statusCode: 404 })
        }
        const balanceAfter = org.creditsCap + delta
        if (balanceAfter < 0) {
          throw Object.assign(new Error("Insufficient credit balance for this adjustment"), { statusCode: 400 })
        }
        await tx.organization.update({
          where: { id: organizationId },
          data: { creditsCap: balanceAfter },
        })
        const entry = await tx.creditLedgerEntry.create({
          data: {
            organizationId,
            type,
            amount: delta,
            balanceAfter,
            reason,
            referenceId: referenceId ?? "",
            actorId: req.user!.id,
          },
        })
        await tx.auditLog.create({
          data: {
            actorId: req.user!.id,
            organizationId,
            action: "CREDIT_LEDGER_ENTRY_CREATED",
            targetType: "Organization",
            targetId: organizationId,
            metadata: { entryId: entry.id, type, amount: delta, balanceAfter, reason },
          },
        })
        return { entry, creditsCap: balanceAfter }
      })
      res.status(201).json(result)
    } catch (err) {
      handleRouteError(res, err, "admin/create-credit-ledger-entry")
    }
  },
)

export default router
