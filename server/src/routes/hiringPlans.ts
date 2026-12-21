import { Router } from "express";
import prisma from "../lib/prisma";
import { calculateHiringPlan, hiringPlanInput } from "../lib/hiringPlan";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();
router.use(requireAuth, requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"));

router.get("/", async (req, res) => {
  const organizationId = req.user!.organizationId;
  if (!organizationId) { res.status(400).json({ error: "Organization required" }); return; }
  try {
    const jobs = await prisma.job.findMany({
      where: { organizationId }, select: {
        id: true, title: true, hiringPlan: true, applications: { select: { stage: true } },
      }, orderBy: { updatedAt: "desc" },
    });
    res.json({ jobs: jobs.map((job) => {
      const hires = job.applications.filter((application) => ["Hired", "Joined"].includes(application.stage)).length;
      return { id: job.id, title: job.title, hires, plan: job.hiringPlan,
        calculation: job.hiringPlan ? calculateHiringPlan(job.hiringPlan, hires) : null };
    }) });
  } catch (err) { handleRouteError(res, err, "hiring plans"); }
});

router.put("/:jobId", async (req, res) => {
  const parsed = hiringPlanInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  const organizationId = req.user!.organizationId;
  if (!organizationId) { res.status(400).json({ error: "Organization required" }); return; }
  try {
    const job = await prisma.job.findFirst({
      where: { id: String(req.params.jobId), organizationId },
      select: { id: true, applications: { select: { stage: true } } },
    });
    if (!job) { res.status(404).json({ error: "Job not found" }); return; }
    const plan = await prisma.hiringPlan.upsert({
      where: { jobId: job.id }, create: { jobId: job.id, ...parsed.data }, update: parsed.data,
    });
    const hires = job.applications.filter((application) => ["Hired", "Joined"].includes(application.stage)).length;
    res.json({ plan, calculation: calculateHiringPlan(plan, hires) });
  } catch (err) { handleRouteError(res, err, "save hiring plan"); }
});

export default router;
