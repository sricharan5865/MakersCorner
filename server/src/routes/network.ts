import { Router, type RequestHandler, type Request } from "express"
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { z } from "zod"
import prisma from "../lib/prisma"
import { requireAuth, type AuthUserPayload } from "../middleware/auth"
import { handleRouteError } from "../lib/routeHelpers"
import { notifyOrgRoles, notifyUser } from "../services/notificationService"
import {
  activePrograms,
  id,
  registerProgram,
  programReview,
  NetworkError,
  reviewConversion,
  fitSkills,
  visibleJob,
} from "../lib/networkPrograms"

const router = Router()
router.use(requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "no-store")
  next()
})
type Actor = AuthUserPayload
function api(
  fn: (actor: Actor, req: Request) => Promise<unknown>,
): RequestHandler {
  return async (req, res) => {
    try {
      res.json(await fn(req.user!, req))
    } catch (e) {
      if (e instanceof NetworkError) {
        res.status(e.status).json({ error: e.message })
        return
      }
      if (e instanceof z.ZodError) {
        res
          .status(400)
          .json({ error: e.issues[0]?.message || "Check your input." })
        return
      }
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      ) {
        res
          .status(409)
          .json({ error: "This record or payment reference already exists." })
        return
      }
      handleRouteError(res, e, "network")
    }
  }
}
function admin(a: Actor) {
  if (a.role !== "SUPER_ADMIN")
    throw new NetworkError("Administrator access required.", 403)
}
function owner(a: Actor) {
  if (a.role !== "COMPANY_ADMIN" || !a.organizationId)
    throw new NetworkError(
      "Only the organization administrator manages programs.",
      403,
    )
  return a.organizationId
}
async function person(a: Actor) {
  if (a.role !== "CANDIDATE")
    throw new NetworkError("Candidate access required.", 403)
  const profile = await prisma.candidateProfile.findUnique({
    where: { userId: a.id },
    select: { id: true, skills: true },
  })
  if (!profile)
    throw new NetworkError("Finish setting up your candidate profile first.")
  return profile
}
const programSelect = {
  id: true,
  kind: true,
  status: true,
  description: true,
  reviewNote: true,
  acceptedAt: true,
  termsVersion: true,
  candidateReward: true,
  employerReward: true,
  payoutReference: true,
  organization: { select: { name: true } },
  groups: {
    select: {
      id: true,
      name: true,
      segment: true,
      code: true,
      active: true,
      createdAt: true,
      _count: { select: { members: true, openings: true, leads: true } },
    },
    orderBy: { createdAt: "desc" as const },
  },
} satisfies Prisma.NetworkProgramSelect
const groupSelect = {
  id: true,
  name: true,
  segment: true,
  program: { select: { kind: true, organization: { select: { name: true } } } },
}
const code = z.string().uuid()
const message = z.string().trim().min(3).max(1200)
const nonPartner = { ...activePrograms, kind: { in: ["Campus", "Agency"] } }
const activeGroup = { active: true, program: nonPartner }
async function ownGroup(a: Actor, groupId: string) {
  const organizationId = owner(a)
  const g = await prisma.networkGroup.findFirst({
    where: { id: groupId, program: { ...activePrograms, organizationId } },
    select: { ...groupSelect, active: true, code: true },
  })
  if (!g) throw new NetworkError("Group unavailable.", 404)
  return g
}

router.get(
  "/programs",
  api(async (a) => {
    const org = a.role === "SUPER_ADMIN" ? {} : { organizationId: owner(a) }
    return prisma.networkProgram.findMany({
      where: org,
      select: programSelect,
      orderBy: { acceptedAt: "desc" },
      take: 200,
    })
  }),
)
router.post(
  "/programs",
  api(async (a, r) => {
    const organizationId = owner(a),
      { kind, description } = registerProgram.parse(r.body)
    const data = {
      kind,
      organizationId,
      description,
      termsVersion: "network-v1",
      acceptedBy: a.id,
    }
    return prisma.networkProgram.create({ data, select: { id: true } })
  }),
)
router.post(
  "/programs/:id/review",
  api(async (a, r) => {
    admin(a)
    const req = programReview.parse(r.body),
      programId = id.parse(r.params.id)
    return prisma.$transaction(async (tx) => {
      const p = await tx.networkProgram.findUnique({
        where: { id: programId },
        select: { organizationId: true, kind: true, acceptedBy: true },
      })
      if (!p || p.acceptedBy === a.id)
        throw new NetworkError("An independent review is required.")
      const commission = p.kind === "Partner" && req.decision === "Active"
      if (
        commission &&
        (req.candidateReward == null || req.employerReward == null)
      )
        throw new NetworkError("Set both signup rewards before activation.")
      await tx.networkProgram.update({
        where: { id: programId },
        data: {
          status: req.decision,
          reviewNote: req.note,
          reviewedBy: a.id,
          reviewedAt: new Date(),
          ...(commission
            ? {
                candidateReward: req.candidateReward,
                employerReward: req.employerReward,
              }
            : {}),
        },
      })
      await tx.auditLog.create({
        data: {
          actorId: a.id,
          organizationId: p.organizationId,
          action: "NETWORK_REVIEW",
          targetType: "NetworkProgram",
          targetId: programId,
          metadata: req,
        },
      })
      return { ok: true }
    })
  }),
)
router.put(
  "/programs/:id/payout",
  api(async (a, r) => {
    const { reference } = z
      .object({
        reference: z
          .string()
          .trim()
          .min(4)
          .max(90)
          .regex(/^[\w.-]+$/),
      })
      .parse(r.body)
    if (/^\d+$/.test(reference))
      throw new NetworkError(
        "Use a payment provider alias. Never enter bank or card details.",
      )
    const organizationId = owner(a)
    const result = await prisma.networkProgram.updateMany({
      where: {
        id: id.parse(r.params.id),
        kind: "Partner",
        organizationId,
        ...activePrograms,
      },
      data: { payoutReference: reference },
    })
    if (!result.count)
      throw new NetworkError("Partner program unavailable.", 404)
    return { ok: true }
  }),
)
router.post(
  "/programs/:id/groups",
  api(async (a, r) => {
    const organizationId = owner(a),
      programId = id.parse(r.params.id)
    const fields = z
      .object({
        name: z.string().trim().min(2).max(100),
        segment: z.string().trim().max(120),
      })
      .parse(r.body)
    const active = await prisma.networkProgram.findFirst({
      where: { ...activePrograms, id: programId, organizationId },
    })
    if (!active) throw new NetworkError("An approved program is required.", 403)
    return prisma.networkGroup.create({
      data: { ...fields, programId },
      select: { id: true },
    })
  }),
)
router.post(
  "/groups/:id/rotate",
  api(async (a, r) => {
    const g = await ownGroup(a, id.parse(r.params.id))
    return prisma.networkGroup.update({
      where: { id: g.id },
      data: { code: randomUUID() },
      select: { id: true },
    })
  }),
)
router.post(
  "/groups/:id/jobs",
  api(async (a, r) => {
    const g = await ownGroup(a, id.parse(r.params.id))
    if (!g.active || g.program.kind === "Partner")
      throw new NetworkError("This group cannot publish jobs.")
    const { jobIds, minimumMatch } = z
      .object({
        jobIds: z.array(id).min(1).max(100),
        minimumMatch: z.number().int().min(0).max(100),
      })
      .parse(r.body)
    const active = await prisma.job.findMany({
      where: {
        ...visibleJob(new Date()),
        id: { in: jobIds },
        ...(g.program.kind === "Agency" ? { organizationId: owner(a) } : {}),
      },
      select: { id: true },
    })
    if (active.length !== new Set(jobIds).size)
      throw new NetworkError(
        "One or more jobs are closed or not available to this group.",
      )
    return prisma.networkOpening.createMany({
      data: active.map((j) => ({ jobId: j.id, groupId: g.id, minimumMatch })),
      skipDuplicates: true,
    })
  }),
)
router.delete(
  "/groups/:id/jobs/:job",
  api(async (a, r) => {
    const g = await ownGroup(a, id.parse(r.params.id))
    return prisma.networkOpening.deleteMany({
      where: { groupId: g.id, jobId: id.parse(r.params.job) },
    })
  }),
)
router.get(
  "/jobs",
  api(async (a, r) => {
    const g = await ownGroup(a, id.parse(r.query.groupId))
    if (g.program.kind === "Partner")
      throw new NetworkError("A hiring group is required.")
    const search = z
      .string()
      .trim()
      .max(100)
      .parse(r.query.search ?? "")
    return prisma.job.findMany({
      where: {
        ...visibleJob(new Date()),
        ...(g.program.kind === "Agency" ? { organizationId: owner(a) } : {}),
        title: { contains: search, mode: "insensitive" },
        networkOpenings: { none: { groupId: g.id } },
      },
      take: 80,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        title: true,
        location: true,
        organization: { select: { name: true } },
      },
    })
  }),
)
router.get(
  "/join/:code",
  api(async (a, r) => {
    await person(a)
    const g = await prisma.networkGroup.findFirst({
      where: { ...activeGroup, code: code.parse(r.params.code) },
      select: groupSelect,
    })
    if (!g) throw new NetworkError("This invitation is no longer active.", 404)
    return g
  }),
)
const availability = z.string().trim().min(2).max(90)
router.post(
  "/join",
  api(async (a, r) => {
    const applicant = await person(a)
    const fields = z
      .object({ code, availability, consent: z.literal(true) })
      .parse(r.body)
    const g = await prisma.networkGroup.findFirst({
      where: { ...activeGroup, code: fields.code },
      select: { id: true },
    })
    if (!g) throw new NetworkError("This invitation is no longer active.", 404)
    return prisma.networkEnrollment.create({
      data: {
        candidateId: applicant.id,
        groupId: g.id,
        availability: fields.availability,
      },
      select: { id: true },
    })
  }),
)
router.get(
  "/mine",
  api(async (a) => {
    const applicant = await person(a)
    return prisma.networkEnrollment.findMany({
      where: { candidateId: applicant.id },
      orderBy: { consentAt: "desc" },
      select: {
        id: true,
        status: true,
        availability: true,
        confirmedAt: true,
        group: { select: groupSelect },
      },
    })
  }),
)
router.put(
  "/mine/:id",
  api(async (a, r) => {
    const { availability: updated } = z.object({ availability }).parse(r.body)
    const applicant = await person(a)
    return prisma.networkEnrollment.updateMany({
      where: { id: id.parse(r.params.id), candidateId: applicant.id },
      data: { availability: updated, confirmedAt: new Date() },
    })
  }),
)
router.delete(
  "/mine/:id",
  api(async (a, r) => {
    const applicant = await person(a)
    return prisma.networkEnrollment.deleteMany({
      where: { id: id.parse(r.params.id), candidateId: applicant.id },
    })
  }),
)
router.post(
  "/groups/:id/members",
  api(async (a, r) => {
    const g = await ownGroup(a, id.parse(r.params.id))
    const { members, decision } = z
      .object({
        members: z.array(id).min(1).max(200),
        decision: z.enum(["Approve", "Remove"]),
      })
      .parse(r.body)
    const where = { groupId: g.id, id: { in: members } }
    return decision === "Remove"
      ? prisma.networkEnrollment.deleteMany({ where })
      : prisma.networkEnrollment.updateMany({
          where: { ...where, status: "Requested" },
          data: { status: "Approved" },
        })
  }),
)

// The same projection feeds both views. Restrict candidate accounts to their own
// enrollment and restrict coordination data to jobs shared with this group.
router.get(
  "/groups/:id",
  api(async (a, r) => {
    const groupId = id.parse(r.params.id)
    const mine = a.role === "CANDIDATE" ? await person(a) : null
    if (!mine) owner(a)
    const now = new Date()
    const group = await prisma.networkGroup.findFirst({
      where: {
        id: groupId,
        active: true,
        program: {
          ...nonPartner,
          ...(!mine ? { organizationId: owner(a) } : {}),
        },
        ...(mine
          ? { members: { some: { candidateId: mine.id, status: "Approved" } } }
          : {}),
      },
      select: {
        ...groupSelect,
        openings: {
          orderBy: { createdAt: "desc" },
          select: {
            minimumMatch: true,
            job: {
              select: {
                id: true,
                title: true,
                skills: true,
                status: true,
                openings: true,
                applicationDeadline: true,
                location: true,
                organization: { select: { name: true, status: true } },
              },
            },
          },
        },
      },
    })
    if (!group) throw new NetworkError("Group unavailable.", 404)
    const jobIds = group.openings.map((x) => x.job.id)
    const people = await prisma.networkEnrollment.findMany({
      where: {
        groupId,
        ...(mine ? { candidateId: mine.id } : {}),
        candidate: { user: { isActive: true } },
      },
      orderBy: { consentAt: "desc" },
      take: 500,
      select: {
        id: true,
        status: true,
        consentAt: true,
        availability: true,
        confirmedAt: true,
        candidate: {
          select: {
            skills: true,
            headline: true,
            user: { select: { fullName: true } },
            applications: {
              where: { jobId: { in: jobIds } },
              select: {
                jobId: true,
                stage: true,
                updatedAt: true,
                interviews: {
                  where: { scheduledAt: { gte: now }, status: "SCHEDULED" },
                  orderBy: { scheduledAt: "asc" },
                  take: 1,
                  select: { scheduledAt: true },
                },
                offers: {
                  where: {
                    status: { in: ["Accepted", "Declined", "Offer Released"] },
                  },
                  orderBy: { updatedAt: "desc" },
                  take: 1,
                  select: { status: true, joiningDate: true },
                },
              },
            },
          },
        },
      },
    })
    const openings = group.openings.map(({ minimumMatch, job }) => ({
      id: job.id,
      title: job.title,
      company: job.organization.name,
      location: job.location,
      minimumMatch,
      skills: job.skills,
      open:
        job.status === "ACTIVE" &&
        job.openings > 0 &&
        ["ACTIVE", "TRIAL"].includes(job.organization.status) &&
        (!job.applicationDeadline || job.applicationDeadline > now),
    }))
    return {
      ...group,
      openings,
      people: people.map(({ candidate, ...m }) => {
        const base = { ...m, name: candidate.user.fullName }
        if (m.status !== "Approved")
          return { ...base, headline: "", skills: [], matches: [] }
        const applications = new Map(
          candidate.applications.map((x) => [x.jobId, x]),
        )
        return {
          ...base,
          headline: candidate.headline,
          skills: candidate.skills,
          matches: openings.map((job) => {
            const app = applications.get(job.id)
            const fit = fitSkills(candidate.skills, job.skills)
            return {
              ...fit,
              jobId: job.id,
              eligible:
                job.minimumMatch === 0 ||
                (fit.match !== null && fit.match >= job.minimumMatch),
              stage: app?.stage ?? null,
              interview: app?.interviews[0]?.scheduledAt ?? null,
              offer: app?.offers[0]?.status ?? null,
              joining:
                app?.offers[0]?.status === "Accepted"
                  ? app.offers[0].joiningDate
                  : null,
            }
          }),
        }
      }),
    }
  }),
)

router.get(
  "/conversions",
  api(async (a) => {
    const isAdmin = a.role === "SUPER_ADMIN"
    return prisma.partnerConversion.findMany({
      where: isAdmin
        ? {}
        : {
            group: {
              program: {
                organizationId: owner(a),
                kind: "Partner",
                ...activePrograms,
              },
            },
          },
      select: {
        id: true,
        createdAt: true,
        groupId: true,
        audience: true,
        status: true,
        rewardPaise: true,
        paidAt: true,
        paymentRef: true,
        decision: true,
        group: {
          select: {
            name: true,
            program: {
              select: {
                organization: { select: { name: true } },
                ...(isAdmin ? { payoutReference: true } : {}),
              },
            },
          },
        },
        ...(isAdmin
          ? {
              user: {
                select: {
                  email: true,
                  organization: { select: { name: true, status: true } },
                },
              },
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 1000,
    })
  }),
)
router.post(
  "/conversions/:id",
  api(async (a, r) => {
    admin(a)
    const fields = z
      .object({
        action: z.enum(["Approve", "Reject", "Paid"]),
        reason: message,
        reference: z.string().trim().max(140).optional(),
      })
      .parse(r.body)
    const org = await prisma.$transaction((tx) =>
      reviewConversion(
        tx,
        a.id,
        id.parse(r.params.id),
        fields.action,
        fields.reason,
        fields.reference,
      ),
    )
    void notifyOrgRoles(org, ["COMPANY_ADMIN"], {
      category: "REFERRAL",
      title: "Partner referral updated",
      detail:
        fields.action === "Paid"
          ? "A payment receipt was recorded."
          : "Your referral has been reviewed.",
      to: "/employer/network",
    })
    return { ok: true }
  }),
)

const caseFields = {
  id: true,
  category: true,
  subject: true,
  conversionId: true,
  status: true,
  createdAt: true,
  replies: {
    orderBy: { createdAt: "asc" as const },
    select: { body: true, fromAdmin: true, createdAt: true },
  },
}
router.get(
  "/cases",
  api(async (a) => {
    return prisma.networkCase.findMany({
      where: a.role === "SUPER_ADMIN" ? {} : { ownerId: a.id },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        ...caseFields,
        ...(a.role === "SUPER_ADMIN"
          ? { owner: { select: { fullName: true, email: true } } }
          : {}),
      },
    })
  }),
)
router.post(
  "/cases",
  api(async (a, r) => {
    if (a.role === "SUPER_ADMIN")
      throw new NetworkError("Open cases from a member account.", 403)
    const { category, subject, body, conversionId } = z
      .object({
        category: z.enum(["Support", "Incident", "Dispute"]),
        subject: z.string().trim().min(3).max(160),
        body: message,
        conversionId: id.optional(),
      })
      .parse(r.body)
    const dispute = category === "Dispute"
    if (
      dispute &&
      (!conversionId ||
        !(await prisma.partnerConversion.findFirst({
          where: {
            id: conversionId,
            group: { program: { organizationId: owner(a) } },
          },
        })))
    ) {
      throw new NetworkError("Choose your own referral to open a dispute.")
    }
    return prisma.networkCase.create({
      data: {
        category,
        subject,
        ownerId: a.id,
        conversionId: dispute ? conversionId : null,
        status: category === "Support" ? "Open" : "Escalated",
        replies: { create: { body, fromAdmin: false } },
      },
      select: { id: true },
    })
  }),
)
router.post(
  "/cases/:id",
  api(async (a, r) => {
    const isAdmin = a.role === "SUPER_ADMIN"
    const { body, status } = z
      .object({
        body: message,
        status: z.enum(["Open", "Escalated", "Resolved"]).optional(),
      })
      .parse(r.body)
    const item = await prisma.networkCase.findFirst({
      where: {
        id: id.parse(r.params.id),
        ...(isAdmin ? {} : { ownerId: a.id }),
      },
    })
    if (!item) throw new NetworkError("Case not found.", 404)
    const updated = await prisma.networkCase.update({
      where: { id: item.id },
      select: { id: true },
      data: {
        status: isAdmin
          ? (status ?? item.status)
          : item.status === "Escalated"
            ? "Escalated"
            : "Open",
        updatedAt: new Date(),
        replies: { create: { body, fromAdmin: isAdmin } },
      },
    })
    if (isAdmin)
      void notifyUser(item.ownerId, {
        title: "Support replied",
        detail: item.subject,
        category: "SYSTEM",
        to: "/",
      })
    return updated
  }),
)

export default router
