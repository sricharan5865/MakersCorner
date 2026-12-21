import { Router } from "express"
import type { UserRole } from "@prisma/client"
import bcrypt from "bcryptjs"
import { z } from "zod"
import { prisma } from "../lib/prisma"
import { requireAuth, requireRole } from "../middleware/auth"
import { EMPLOYER_ROLES } from "../lib/roles"
import { handleRouteError } from "../lib/routeHelpers"
import { assertSafeServiceUrl, UnsafeUrlError } from "../lib/urlSafety"
import { scoreCandidateForJob } from "../services/intelligenceEngine"
import { invalidateAISettingsCache } from "../services/aiProvider"
import { notifyOrgRoles, notifyUser } from "../services/notificationService"
import { sendDirectEmail } from "../services/emailAutomation"
import { getDomainEventMetrics } from "../lib/events"
import { getOutboxStats } from "../lib/outboxWorker"

const router = Router()

router.get("/organizations", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1)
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
            select: { id: true, fullName: true, email: true, role: true },
            take: 10,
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
    const existing = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, status: true } })
    if (!existing) return res.status(404).json({ error: "Organization not found" })
    if (existing.status === "REJECTED") {
      return res.status(400).json({ error: "Rejected organizations cannot be approved directly" })
    }
    const org = await prisma.organization.update({
      where: { id: orgId },
      data: { status: "ACTIVE", rejectionReason: null },
    })
    await prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: "EMPLOYER_APPROVED",
        targetType: "Organization",
        targetId: org.id,
        metadata: { orgName: org.name },
      },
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
      .catch(() => undefined)
    res.json({ organization: org })
  } catch (err) {
    handleRouteError(res, err, "admin/approve-organization")
  }
})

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
      const updatedOrg = await tx.organization.update({
        where: { id: orgId },
        data: { status: "REJECTED", rejectionReason: reason },
      })
      await tx.user.updateMany({
        where: { organizationId: orgId },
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
      return updatedOrg
    })
    void notifyOrgRoles(org.id, ["COMPANY_ADMIN"], {
      category: "ORGANIZATION",
      title: "Organization application rejected",
      detail: `${org.name}: ${reason}`,
      to: "/employer/settings",
    })
    void prisma.user
      .findMany({
        where: { organizationId: org.id, role: "COMPANY_ADMIN" },
        select: { email: true, fullName: true },
      })
      .then((admins) =>
        Promise.all(
          admins.map((a) =>
            sendDirectEmail({
              organizationId: null,
              toEmail: a.email,
              subject: `Update on ${org.name} verification`,
              body: `Hi ${a.fullName},\n\nYour organization verification for "${org.name}" was not approved at this time.\n\nReason: ${reason}\n\nPlease reply to this email if you believe this is an error.`,
              templateKey: "org_rejected",
            }),
          ),
        ),
      )
      .catch(() => undefined)
    res.json({ organization: org })
  } catch (err) {
    handleRouteError(res, err, "admin/reject-organization")
  }
})

router.post("/organizations", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const parsed = z.object({
      name: z.string().min(2),
      industry: z.string().default("Technology"),
      plan: z.enum(["GROWTH", "SCALE", "ENTERPRISE"]).default("SCALE"),
      seatsTotal: z.number().int().positive().default(50),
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
            select: { id: true, fullName: true, email: true, role: true },
            take: 10,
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
    }).safeParse(req.body)

    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid organization update payload" })
    }

    const existing = await prisma.organization.findUnique({ where: { id: orgId } })
    if (!existing) {
      return res.status(404).json({ error: "Organization not found" })
    }

    const updated = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({
        where: { id: orgId },
        data: parsed.data,
        include: {
          users: {
            select: { id: true, fullName: true, email: true, role: true },
            take: 10,
          },
          _count: { select: { users: true, jobs: true } },
        },
      })

      if (parsed.data.status === "SUSPENDED" || parsed.data.status === "REJECTED") {
        await tx.user.updateMany({
          where: { organizationId: orgId },
          data: { isActive: false, tokenVersion: { increment: 1 } },
        })
        await tx.job.updateMany({
          where: { organizationId: orgId, status: "ACTIVE" },
          data: { status: "PAUSED" },
        })
      }

      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "ORGANIZATION_UPDATED",
          targetType: "Organization",
          targetId: orgId,
          metadata: { orgName: org.name, updates: parsed.data },
        },
      })

      return org
    })

    res.json({ organization: updated })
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
    await prisma.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: orgId },
        data: { status: "SUSPENDED" },
      })
      await tx.user.updateMany({
        where: { organizationId: orgId },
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
    })

    res.json({ ok: true, id: orgId, suspended: true })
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
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1)
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50))
    const skip = (page - 1) * limit
    const q = typeof req.query.q === "string" ? req.query.q.trim() : ""

    const where = q
      ? {
          OR: [
            { fullName: { contains: q, mode: "insensitive" as const } },
            { email: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : undefined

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
      const existing = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, isActive: true, organizationId: true },
      })
      if (!existing) {
        throw Object.assign(new Error("User not found"), { statusCode: 404 })
      }
      if (existing.role === "SUPER_ADMIN" && existing.isActive && !parsed.data.isActive) {
        const activeAdmins = await tx.user.count({
          where: { role: "SUPER_ADMIN", isActive: true },
        })
        if (activeAdmins <= 1) {
          throw Object.assign(new Error("Cannot suspend the last active super admin"), { statusCode: 400 })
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
    res.json({ user: updated })
  } catch (err) {
    handleRouteError(res, err, "admin/update-user-status")
  }
})

router.get("/audit-logs", requireAuth, requireRole("SUPER_ADMIN"), async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1)
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50))
    const skip = (page - 1) * limit
    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.auditLog.count(),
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
      ...(isSuperAdmin ? {} : { job: { organizationId: orgId! } }),
    }

    const [
      jobs,
      applications,
      offers,
      interviewsCount,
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
        select: {
          id: true,
          location: true,
          status: true,
          _count: { select: { applications: true } },
        },
      }),
      prisma.application.findMany({
        where: appWhere,
        select: {
          id: true,
          jobId: true,
          stage: true,
          matchScore: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.offer.findMany({
        where: offerWhere,
        select: { id: true, status: true },
      }),
      prisma.interview.count({ where: interviewWhere }),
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
        include: {
          job: true,
          candidate: {
            include: {
              user: { select: { fullName: true, email: true } },
              resumeChunks: {
                select: { section: true, text: true, embedding: true },
                take: 10,
              },
            },
          },
          interviews: {
            include: {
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
        take: 100,
      }),
    ])

    const activeJobs = jobs.filter((j) => j.status === "ACTIVE").length
    const scoredApps = applications.filter((a) => typeof a.matchScore === "number" && a.matchScore > 0)
    const avgAiScore = scoredApps.length > 0
      ? Math.round((scoredApps.reduce((sum, a) => sum + a.matchScore, 0) / scoredApps.length) * 10) / 10
      : null

    const hiredApps = applications.filter((a) => ["hired", "joined"].includes(a.stage.toLowerCase()))
    const avgTimeToHireDays = hiredApps.length > 0
      ? Math.round(
          (hiredApps.reduce((sum, a) => sum + Math.max(0, (a.updatedAt.getTime() - a.createdAt.getTime()) / (1000 * 60 * 60 * 24)), 0) /
            hiredApps.length) *
            10,
        ) / 10
      : null

    const acceptedOffers = offers.filter((o) => o.status.toLowerCase() === "accepted").length
    const offerAcceptanceRate = offers.length > 0
      ? Math.round((acceptedOffers / offers.length) * 1000) / 10
      : null

    const stageCount = (names: string[]) =>
      applications.filter((a) => names.includes(a.stage.toLowerCase())).length

    const funnel = [
      { stage: "Applied", count: applications.length },
      { stage: "AI Screened", count: scoredApps.length },
      { stage: "Shortlisted", count: stageCount(["shortlisted", "screening", "assessment"]) },
      { stage: "Interviewed", count: interviewsCount },
      { stage: "Offer Released", count: offers.length },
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
        totalOffers: offers.length,
        acceptedOffers,
        totalInterviews: interviewsCount,
        totalResumes: resumesCount,
        totalCandidates: candidatesCount,
        totalOrganizations: organizationsCount,
      },
      funnel,
      locations,
      agentActivity: {
        jobsCreated: jobs.length,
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
      safeWebhookUrl = assertSafeServiceUrl(parsed.data.webhookUrl, { label: "Webhook URL" }).url
    } catch (err) {
      if (err instanceof UnsafeUrlError) {
        return res.status(400).json({ error: err.message })
      }
      throw err
    }

    const rawKey = parsed.data.apiKey?.trim() ?? ""
    const hasCredentials = rawKey.length >= 6 || Boolean(existing.apiKeyHint)
    if (parsed.data.connect !== false && !hasCredentials) {
      return res.status(400).json({
        error: "A valid API Key or OAuth Client Secret (at least 6 characters) is required to connect.",
      })
    }

    const nextHint = rawKey.length >= 6 ? `••••${rawKey.slice(-4)}` : existing.apiKeyHint
    const shouldConnect = parsed.data.connect !== false && hasCredentials

    const updated = await prisma.platformIntegration.update({
      where: { id: existing.id },
      data: {
        webhookUrl: safeWebhookUrl,
        apiKeyHint: nextHint,
        syncCadence: parsed.data.syncCadence,
        status: shouldConnect ? "Connected" : existing.status,
        lastSyncAt: shouldConnect ? new Date() : existing.lastSyncAt,
      },
    })

    await prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: shouldConnect ? "INTEGRATION_CONNECTED" : "INTEGRATION_CONFIGURED",
        targetType: "PlatformIntegration",
        targetId: updated.id,
        metadata: { name: updated.name, status: updated.status },
      },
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

    const updated = await prisma.platformIntegration.update({
      where: { id: existing.id },
      data: {
        status: "Available",
        apiKeyHint: null,
        lastSyncAt: null,
      },
    })

    await prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: "INTEGRATION_DISCONNECTED",
        targetType: "PlatformIntegration",
        targetId: updated.id,
        metadata: { name: updated.name },
      },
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
    })
    if (connected.length === 0) {
      return res.json({ synced: 0, failed: 0, message: "No integrations are currently configured." })
    }

    const now = new Date()
    let synced = 0
    let failed = 0
    for (const item of connected) {
      if (!item.webhookUrl) {
        failed += 1
        continue
      }
      try {
        const safe = assertSafeServiceUrl(item.webhookUrl, { label: "Webhook URL" })
        const probe = await fetch(safe.url, {
          method: "HEAD",
          redirect: "manual",
          signal: AbortSignal.timeout(3000),
        })
        if (probe.ok) {
          await prisma.platformIntegration.update({
            where: { id: item.id },
            data: { lastSyncAt: now },
          })
          synced += 1
        } else {
          failed += 1
        }
      } catch {
        failed += 1
      }
    }

    await prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: "INTEGRATIONS_SYNCED",
        targetType: "PlatformIntegration",
        targetId: "global",
        metadata: { syncedCount: synced, failedCount: failed },
      },
    })

    res.json({
      synced,
      failed,
      lastSyncAt: now.toISOString(),
      message:
        failed > 0
          ? `Verified ${synced} webhook(s); ${failed} unreachable.`
          : `Verified ${synced} integration webhook(s).`,
    })
  } catch (err) {
    handleRouteError(res, err, "admin/sync-integrations")
  }
})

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
  requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])),
  async (_req, res) => {
    try {
      const globalSettings = await prisma.aISettings.findFirst({
        where: { organizationId: null },
        select: { agentKillSwitch: true, monthlySpendCapUsd: true, pausedAgents: true },
      })
      res.status(200).json({
        control: {
          agentKillSwitch: globalSettings?.agentKillSwitch ?? false,
          monthlySpendCapUsd: globalSettings?.monthlySpendCapUsd ?? 500,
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

      const existing = await prisma.aISettings.findFirst({ where: { organizationId: null } })
      const updated = existing
        ? await prisma.aISettings.update({
            where: { id: existing.id },
            data: {
              ...(agentKillSwitch !== undefined ? { agentKillSwitch } : {}),
              ...(monthlySpendCapUsd !== undefined ? { monthlySpendCapUsd } : {}),
              ...(pausedAgents !== undefined ? { pausedAgents } : {}),
            },
            select: { agentKillSwitch: true, monthlySpendCapUsd: true, pausedAgents: true },
          })
        : await prisma.aISettings.create({
            data: {
              organizationId: null,
              agentKillSwitch: agentKillSwitch ?? false,
              monthlySpendCapUsd: monthlySpendCapUsd ?? 500,
              pausedAgents: pausedAgents ?? [],
            },
            select: { agentKillSwitch: true, monthlySpendCapUsd: true, pausedAgents: true },
          })

      invalidateAISettingsCache(null)

      await prisma.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: "AGENT_CONTROL_UPDATED",
          targetType: "AISettings",
          targetId: existing?.id ?? "global",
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
      const [activeUsers, inactiveUsers, totalOrgs, pendingOrgs, auditLogs24h, recentLogs] = await Promise.all([
        prisma.user.count({ where: { isActive: true } }),
        prisma.user.count({ where: { isActive: false } }),
        prisma.organization.count(),
        prisma.organization.count({ where: { status: "PENDING_APPROVAL" } }),
        prisma.auditLog.count({ where: { createdAt: { gte: since24h } } }),
        prisma.auditLog.findMany({
          orderBy: { createdAt: "desc" },
          take: 8,
          select: { id: true, action: true, targetType: true, createdAt: true },
        }),
      ])
      res.status(200).json({
        security: {
          activeUsers,
          inactiveUsers,
          totalOrgs,
          pendingOrgs,
          auditLogs24h,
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

export default router
