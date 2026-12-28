import { Router, type Request, type Response } from "express";
import type { UserRole } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { handleRouteError, resolveOrganizationId } from "../lib/routeHelpers";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();
const EMPLOYER_OR_ADMIN = [...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[];
const EMPLOYER_OPS = ["RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"] as UserRole[];

router.get("/", requireAuth, requireRole(...EMPLOYER_OR_ADMIN), async (req: Request, res: Response) => {
  try {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = req.user!.organizationId
      ? await resolveOrganizationId(req.user!.organizationId)
      : isSuperAdmin
        ? null
        : await resolveOrganizationId(null);
    if (!orgId && !isSuperAdmin) {
      res.status(403).json({ error: "Organization membership required" });
      return;
    }
    const org = orgId
      ? await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } })
      : null;
    const pools = await prisma.talentPool.findMany({
      where: orgId ? { organizationId: orgId } : undefined,
      include: {
        members: {
          orderBy: { createdAt: "desc" },
          include: {
            candidate: {
              select: {
                id: true,
                headline: true,
                city: true,
                skills: true,
                noticePeriod: true,
                privacyJson: true,
                applications: {
                  where: orgId ? { job: { organizationId: orgId } } : undefined,
                  select: { id: true },
                  take: 1,
                },
                messageThreads: {
                  where: orgId ? { organizationId: orgId } : undefined,
                  select: { id: true },
                  take: 1,
                },
                user: { select: { fullName: true, email: req.user!.role !== "INTERVIEWER" } },
              },
            },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
    });
    const sanitizedPools =
      req.user!.role === "SUPER_ADMIN"
        ? pools
        : pools.map((pool) => ({
            ...pool,
            members: pool.members
              .filter(
                (m) =>
                  (m.candidate.applications?.length ?? 0) > 0 ||
                  (m.candidate.messageThreads?.length ?? 0) > 0 ||
                  isCandidateDiscoverableToOrg(m.candidate.privacyJson, org?.name, {
                    requireDirectView: true,
                  }),
              )
              .map(
                ({
                  candidate: {
                    privacyJson: _p,
                    applications: _a,
                    messageThreads: _t,
                    ...cand
                  },
                  ...rest
                }) => ({
                  ...rest,
                  candidate: cand,
                }),
              ),
          }));
    res.status(200).json({ pools: sanitizedPools });
  } catch (err) {
    handleRouteError(res, err, "talent-pools/list");
  }
});

router.post("/", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = z.object({
    name: z.string().trim().min(2).max(100),
    description: z.string().max(400).default(""),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Pool name is required" });
    return;
  }
  try {
    const orgId = await resolveOrganizationId(req.user!.organizationId);
    if (!orgId) {
      res.status(403).json({ error: "Organization membership required" });
      return;
    }
    const pool = await prisma.talentPool.create({
      data: {
        organizationId: orgId,
        name: parsed.data.name,
        description: parsed.data.description,
        createdById: req.user!.id,
      },
      include: { members: true },
    });
    res.status(201).json({ pool });
  } catch (err) {
    handleRouteError(res, err, "talent-pools/create");
  }
});

router.post("/:id/members", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = z.object({
    candidateId: z.string().min(1).max(200),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    note: z.string().max(1000).default(""),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid member payload" });
    return;
  }
  try {
    const pool = await prisma.talentPool.findUnique({ where: { id: String(req.params.id) } });
    if (!pool) {
      res.status(404).json({ error: "Talent pool not found" });
      return;
    }
    if (req.user!.role !== "SUPER_ADMIN" && pool.organizationId !== req.user!.organizationId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const [org, candidate] = await Promise.all([
      prisma.organization.findUnique({ where: { id: pool.organizationId }, select: { name: true } }),
      prisma.candidateProfile.findUnique({
        where: { id: parsed.data.candidateId },
        select: {
          id: true,
          privacyJson: true,
          applications: {
            where: { job: { organizationId: pool.organizationId } },
            select: { id: true },
            take: 1,
          },
          messageThreads: {
            where: { organizationId: pool.organizationId },
            select: { id: true },
            take: 1,
          },
        },
      }),
    ]);
    if (!candidate) {
      res.status(404).json({ error: "Candidate not found" });
      return;
    }
    const hasOrgLink =
      (candidate.applications?.length ?? 0) > 0 ||
      (candidate.messageThreads?.length ?? 0) > 0;
    if (
      req.user!.role !== "SUPER_ADMIN" &&
      !hasOrgLink &&
      !isCandidateDiscoverableToOrg(candidate.privacyJson, org?.name, { requireDirectView: true })
    ) {
      res.status(403).json({ error: "Candidate privacy settings restrict adding this profile" });
      return;
    }
    const member = await prisma.talentPoolMember.upsert({
      where: { poolId_candidateId: { poolId: pool.id, candidateId: parsed.data.candidateId } },
      update: { tags: parsed.data.tags, note: parsed.data.note },
      create: {
        poolId: pool.id,
        candidateId: parsed.data.candidateId,
        tags: parsed.data.tags,
        note: parsed.data.note,
        addedById: req.user!.id,
      },
    });
    res.status(201).json({ member });
  } catch (err) {
    handleRouteError(res, err, "talent-pools/add-member");
  }
});

router.delete("/:id/members/:candidateId", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  try {
    const pool = await prisma.talentPool.findUnique({ where: { id: String(req.params.id) } });
    if (!pool) {
      res.status(404).json({ error: "Talent pool not found" });
      return;
    }
    if (req.user!.role !== "SUPER_ADMIN" && pool.organizationId !== req.user!.organizationId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    await prisma.talentPoolMember.deleteMany({
      where: { poolId: pool.id, candidateId: String(req.params.candidateId) },
    });
    res.status(200).json({ ok: true });
  } catch (err) {
    handleRouteError(res, err, "talent-pools/remove-member");
  }
});

export default router;
