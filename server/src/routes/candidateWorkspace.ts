import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import prisma from "../lib/prisma";
import { ensureCandidateProfileId, handleRouteError, resolveCandidateProfileId } from "../lib/routeHelpers";
import { externalApplicationInput, externalStage, savedSearchInput } from "../lib/candidateWorkflowInputs";
import { careerPlanInput } from "../lib/careerPlan";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();
router.use(requireAuth, requireRole("CANDIDATE"));

async function candidateIdFor(req: Request, res: Response, create = false) {
  const id = await (create ? ensureCandidateProfileId(req.user!) : resolveCandidateProfileId(req.user!));
  if (!id) res.status(404).json({ error: "Candidate profile not found" });
  return id;
}

router.get("/saved-searches", async (req, res) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) { res.json({ searches: [] }); return; }
    const searches = await prisma.candidateSavedSearch.findMany({
      where: { candidateId }, orderBy: { updatedAt: "desc" }, take: 200,
    });
    res.json({ searches });
  } catch (err) { handleRouteError(res, err, "saved searches"); }
});

router.post("/saved-searches", async (req, res) => {
  const parsed = savedSearchInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  try {
    const candidateId = await candidateIdFor(req, res, true);
    if (!candidateId) return;
    const search = await prisma.candidateSavedSearch.create({ data: { candidateId, ...parsed.data } });
    res.status(201).json({ search });
  } catch (err) { handleRouteError(res, err, "save search"); }
});

router.delete("/saved-searches/:id", async (req, res) => {
  try {
    const candidateId = await candidateIdFor(req, res);
    if (!candidateId) return;
    const result = await prisma.candidateSavedSearch.deleteMany({ where: { id: String(req.params.id), candidateId } });
    if (!result.count) { res.status(404).json({ error: "Saved search not found" }); return; }
    res.json({ ok: true });
  } catch (err) { handleRouteError(res, err, "delete saved search"); }
});

router.get("/external-applications", async (req, res) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) { res.json({ applications: [] }); return; }
    const applications = await prisma.externalApplication.findMany({
      where: { candidateId }, orderBy: { updatedAt: "desc" }, take: 500,
    });
    res.json({ applications });
  } catch (err) { handleRouteError(res, err, "external applications"); }
});

router.post("/external-applications", async (req, res) => {
  const parsed = externalApplicationInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  try {
    const candidateId = await candidateIdFor(req, res, true);
    if (!candidateId) return;
    const application = await prisma.externalApplication.create({ data: { candidateId, ...parsed.data } });
    res.status(201).json({ application });
  } catch (err) { handleRouteError(res, err, "add external application"); }
});

router.patch("/external-applications/:id", async (req, res) => {
  const parsed = externalStage.safeParse(req.body?.stage);
  if (!parsed.success) { res.status(400).json({ error: "Invalid application stage" }); return; }
  try {
    const candidateId = await candidateIdFor(req, res);
    if (!candidateId) return;
    const result = await prisma.externalApplication.updateMany({
      where: { id: String(req.params.id), candidateId }, data: { stage: parsed.data },
    });
    if (!result.count) { res.status(404).json({ error: "External application not found" }); return; }
    res.json({ ok: true });
  } catch (err) { handleRouteError(res, err, "update external application"); }
});

router.delete("/external-applications/:id", async (req, res) => {
  try {
    const candidateId = await candidateIdFor(req, res);
    if (!candidateId) return;
    const result = await prisma.externalApplication.deleteMany({ where: { id: String(req.params.id), candidateId } });
    if (!result.count) { res.status(404).json({ error: "External application not found" }); return; }
    res.json({ ok: true });
  } catch (err) { handleRouteError(res, err, "remove external application"); }
});

router.get("/referrals", async (req, res) => {
  try {
    const referrals = await prisma.referral.findMany({
      where: { referrerEmail: { equals: req.user!.email, mode: "insensitive" } },
      select: { id: true, jobId: true, candidateName: true, referralCode: true, status: true, bonusAmount: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const jobs = await prisma.job.findMany({
      where: { id: { in: referrals.flatMap((item) => item.jobId ? [item.jobId] : []) } },
      select: { id: true, title: true, organization: { select: { name: true } } },
      take: 200,
    });
    const jobMap = new Map(jobs.map((job) => [job.id, job]));
    res.json({ referrals: referrals.map((item) => ({ ...item, job: item.jobId ? jobMap.get(item.jobId) ?? null : null })) });
  } catch (err) { handleRouteError(res, err, "candidate referrals"); }
});

router.post("/referrals", async (req, res) => {
  const parsed = z.object({
    jobId: z.string().min(1).max(200),
    candidateName: z.string().trim().min(1).max(160),
    candidateEmail: z.string().trim().email().max(254),
  }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  try {
    const [job, user] = await Promise.all([
      prisma.job.findFirst({
        where: { id: parsed.data.jobId, status: "ACTIVE", openings: { gt: 0 },
          organization: { status: { in: ["ACTIVE", "TRIAL"] } },
          OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: new Date() } }] },
        select: { id: true, organizationId: true },
      }),
      prisma.user.findUnique({ where: { id: req.user!.id }, select: { fullName: true, email: true } }),
    ]);
    if (!job || !user) { res.status(404).json({ error: "Job or candidate not found" }); return; }
    const email = parsed.data.candidateEmail.toLowerCase();
    if (email === user.email.toLowerCase()) { res.status(400).json({ error: "Enter another candidate's email." }); return; }
    const existing = await prisma.referral.findFirst({
      where: {
        organizationId: job.organizationId,
        jobId: job.id,
        candidateEmail: { equals: email, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (existing) { res.status(409).json({ error: "This candidate has already been referred for this role." }); return; }
    await prisma.referral.create({ data: {
      organizationId: job.organizationId, jobId: job.id, referrerName: user.fullName,
      referrerEmail: user.email.toLowerCase(), candidateName: parsed.data.candidateName, candidateEmail: email,
      referralCode: `REF-${randomUUID().slice(0, 8).toUpperCase()}`, status: "SUBMITTED",
    } });
    res.status(201).json({ ok: true });
  } catch (err) { handleRouteError(res, err, "create candidate referral"); }
});

router.get("/career-plan", async (req, res) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) { res.json({ plan: null }); return; }
    const plan = await prisma.careerPlan.findUnique({
      where: { candidateId }, include: { updates: { orderBy: { createdAt: "desc" }, take: 30 } },
    });
    res.json({ plan });
  } catch (err) { handleRouteError(res, err, "career plan"); }
});

router.put("/career-plan", async (req, res) => {
  const parsed = careerPlanInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  try {
    const candidateId = await candidateIdFor(req, res, true);
    if (!candidateId) return;
    const plan = await prisma.$transaction(async (tx) => {
      const candidate = await tx.candidateProfile.findUniqueOrThrow({ where: { id: candidateId }, select: { skills: true } });
      await tx.careerPlan.upsert({
        where: { candidateId }, create: { candidateId, ...parsed.data }, update: parsed.data,
      });
      await tx.careerPlanUpdate.create({ data: {
        candidateId, completed: parsed.data.milestones.filter((item) => item.done).length,
        total: parsed.data.milestones.length, skills: candidate.skills,
      } });
      return tx.careerPlan.findUniqueOrThrow({
        where: { candidateId }, include: { updates: { orderBy: { createdAt: "desc" }, take: 30 } },
      });
    });
    res.json({ plan });
  } catch (err) { handleRouteError(res, err, "save career plan"); }
});

export default router;
