import { Router } from "express";
import prisma from "../lib/prisma";
import { calculateHiringPlan, hiringPlanInput } from "../lib/hiringPlan";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();
router.use(requireAuth, requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"));

router.get("/", async (req, res) => {
  const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
  const requestedOrgId = typeof req.query.organizationId === "string" && req.query.organizationId.trim()
    ? req.query.organizationId.trim()
    : null;
  const organizationId = isSuperAdmin
    ? (requestedOrgId ?? (req.user!.organizationId || undefined))
    : req.user!.organizationId;
  if (!isSuperAdmin && !organizationId) { res.status(403).json({ error: "Organization membership is required" }); return; }
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "50"), 10) || 50));
  const skip = (page - 1) * limit;
  const where = organizationId ? { organizationId } : undefined;
  try {
    const [jobs, total] = await Promise.all([
      prisma.job.findMany({
        where,
        select: {
          id: true,
          title: true,
          hiringPlan: true,
          _count: { select: { applications: { where: { stage: { in: ["Hired", "Joined"] } } } } },
        },
        orderBy: { updatedAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.job.count({ where }),
    ]);
    res.json({
      jobs: jobs.map((job) => {
        const hires = job._count.applications;
        return {
          id: job.id,
          title: job.title,
          hires,
          plan: job.hiringPlan,
          calculation: job.hiringPlan ? calculateHiringPlan(job.hiringPlan, hires) : null,
        };
      }),
      page,
      limit,
      total,
    });
  } catch (err) { handleRouteError(res, err, "hiring plans"); }
});

router.put("/:jobId", async (req, res) => {
  const parsed = hiringPlanInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
  const organizationId = req.user!.organizationId;
  if (!isSuperAdmin && !organizationId) { res.status(403).json({ error: "Organization membership is required" }); return; }
  try {
    const job = await prisma.job.findFirst({
      where: isSuperAdmin
        ? { id: String(req.params.jobId) }
        : { id: String(req.params.jobId), organizationId: organizationId! },
      select: {
        id: true,
        _count: { select: { applications: { where: { stage: { in: ["Hired", "Joined"] } } } } },
      },
    });
    if (!job) { res.status(404).json({ error: "Job not found" }); return; }
    const plan = await prisma.hiringPlan.upsert({
      where: { jobId: job.id }, create: { jobId: job.id, ...parsed.data }, update: parsed.data,
    });
    const hires = job._count.applications;
    res.json({ plan, calculation: calculateHiringPlan(plan, hires) });
  } catch (err) { handleRouteError(res, err, "save hiring plan"); }
});

export default router;
