import type { Prisma } from "@prisma/client"
import { z } from "zod"

export const programKind = z.enum(["Agency", "Campus", "Partner"])
export const registerProgram = z.object({
  kind: programKind,
  description: z.string().trim().min(12).max(600),
  accepted: z.literal(true),
})
export const id = z.string().trim().min(1).max(100)
export const programReview = z.object({
  decision: z.enum(["Active", "Rejected", "Suspended"]),
  note: z.string().trim().min(3).max(500),
  candidateReward: z.number().int().nonnegative().max(100000000).optional(),
  employerReward: z.number().int().nonnegative().max(100000000).optional(),
})
export const activePrograms = {
  status: "Active",
  organization: { status: { in: ["ACTIVE", "TRIAL"] } },
} satisfies Prisma.NetworkProgramWhereInput
export const visibleJob = (now: Date) =>
  ({
    status: "ACTIVE",
    openings: { gt: 0 },
    organization: { status: { in: ["ACTIVE", "TRIAL"] } },
    OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: now } }],
  }) satisfies Prisma.JobWhereInput

export function fitSkills(have: string[], need: string[]) {
  const set = new Set(have.map((x) => x.trim().toLowerCase()))
  const skills = [
    ...new Set(need.map((x) => x.trim().toLowerCase()).filter(Boolean)),
  ]
  const gaps = skills.filter((x) => !set.has(x))
  return {
    match: skills.length
      ? Math.round(((skills.length - gaps.length) * 100) / skills.length)
      : null,
    gaps,
  }
}

export async function attributeRegistration(
  tx: Prisma.TransactionClient,
  code: string | undefined,
  user: { id: string; email: string },
  audience: "candidate" | "employer",
) {
  if (!code) return
  const group = await tx.networkGroup.findFirst({
    where: {
      code,
      active: true,
      program: { ...activePrograms, kind: "Partner" },
    },
    select: {
      id: true,
      program: {
        select: {
          organizationId: true,
          acceptedBy: true,
          candidateReward: true,
          employerReward: true,
          organization: {
            select: {
              users: {
                where: { email: { equals: user.email, mode: "insensitive" } },
                take: 1,
                select: { id: true },
              },
            },
          },
        },
      },
    },
  })
  if (
    !group ||
    group.program.acceptedBy === user.id ||
    group.program.organization.users.length
  )
    return
  const rewardPaise =
    audience === "candidate"
      ? group.program.candidateReward
      : group.program.employerReward
  if (rewardPaise == null) return
  // A signup is a lead. Only a separate, audited admin decision can release a reward.
  await tx.partnerConversion.createMany({
    data: [{ groupId: group.id, userId: user.id, audience, rewardPaise }],
    skipDuplicates: true,
  })
}

export class NetworkError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}
export async function reviewConversion(
  tx: Prisma.TransactionClient,
  adminId: string,
  conversionId: string,
  action: "Approve" | "Reject" | "Paid",
  reason: string,
  reference?: string,
) {
  const item = await tx.partnerConversion.findFirst({
    where: { id: conversionId, group: { program: activePrograms } },
    include: {
      user: {
        select: { isActive: true, organization: { select: { status: true } } },
      },
      group: {
        select: {
          program: { select: { organizationId: true, payoutReference: true } },
        },
      },
    },
  })
  if (!item) throw new NetworkError("Referral not found.", 404)
  if (
    action === "Approve" &&
    (!item.user?.isActive ||
      (item.audience === "employer" &&
        item.user.organization?.status !== "ACTIVE"))
  ) {
    throw new NetworkError(
      "Check that the referred account and employer are active first.",
    )
  }
  const paid = action === "Paid"
  if (paid && (!reference?.trim() || !item.group.program.payoutReference))
    throw new NetworkError(
      "A payout destination reference and a payment receipt are required.",
    )
  const change = await tx.partnerConversion.updateMany({
    where: { id: item.id, status: paid ? "Approved" : "Submitted" },
    data: paid
      ? { status: "Paid", paymentRef: reference, paidAt: new Date() }
      : {
          status: action === "Approve" ? "Approved" : "Rejected",
          reviewedAt: new Date(),
          decision: reason,
        },
  })
  if (!change.count)
    throw new NetworkError(
      "This referral has already changed. Refresh the list.",
      409,
    )
  await tx.auditLog.create({
    data: {
      actorId: adminId,
      organizationId: item.group.program.organizationId,
      action: "PARTNER_" + action.toUpperCase(),
      targetType: "PartnerConversion",
      targetId: item.id,
      metadata: { reason, rewardPaise: item.rewardPaise },
    },
  })
  return item.group.program.organizationId
}
