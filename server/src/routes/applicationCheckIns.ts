import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { checkInRequestInput, checkInResponseInput, checkInResponseMatches } from "../lib/candidateWorkflowInputs";
import { handleRouteError } from "../lib/routeHelpers";
import { EMPLOYER_ROLES } from "../lib/roles";
import { requireAuth } from "../middleware/auth";
import { notifyOrgRoles, notifyUser } from "../services/notificationService";

const router = Router();
router.use(requireAuth);

async function loadApplication(req: Request, res: Response) {
  const application = await prisma.application.findUnique({
    where: { id: String(req.params.id) },
    select: {
      id: true, stage: true, candidateId: true,
      candidate: { select: { userId: true } },
      job: { select: { organizationId: true, title: true } },
      checkIn: true,
    },
  });
  if (!application) { res.status(404).json({ error: "Application not found" }); return null; }
  const user = req.user!;
  const candidate = user.role === "CANDIDATE" && application.candidate.userId === user.id;
  const employer =
    EMPLOYER_ROLES.has(user.role) &&
    user.role !== "INTERVIEWER" &&
    Boolean(user.organizationId) &&
    application.job.organizationId === user.organizationId;
  if (!candidate && !employer && user.role !== "SUPER_ADMIN") {
    res.status(403).json({ error: "Application unavailable" }); return null;
  }
  return { application, candidate, employer: employer || user.role === "SUPER_ADMIN" };
}

router.get("/:id", async (req, res) => {
  try {
    const access = await loadApplication(req, res);
    if (access) res.json({ checkIn: access.application.checkIn });
  } catch (err) { handleRouteError(res, err, "application check-in"); }
});

router.post("/:id/request", async (req, res) => {
  const parsed = checkInRequestInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  try {
    const access = await loadApplication(req, res);
    if (!access) return;
    if (!access.employer) { res.status(403).json({ error: "Employer action required" }); return; }
    if (["Withdrawn", "Rejected", "Joined"].includes(access.application.stage) || access.application.checkIn) {
      res.status(409).json({ error: "A check-in cannot be requested for this application." }); return;
    }
    const checkIn = await prisma.applicationCheckIn.create({
      data: { applicationId: access.application.id, ...parsed.data },
    });
    await notifyUser(access.application.candidate.userId, {
      category: "APPLICATION", title: "Application check-in requested",
      detail: access.application.job.title, to: `/candidate/applications?applicationId=${access.application.id}`,
    });
    res.status(201).json({ checkIn });
  } catch (err) { handleRouteError(res, err, "request application check-in"); }
});

router.put("/:id/response", async (req, res) => {
  const parsed = checkInResponseInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  try {
    const access = await loadApplication(req, res);
    if (!access) return;
    if (!access.candidate) { res.status(403).json({ error: "Candidate response required" }); return; }
    const { application } = access;
    if (!application.checkIn || application.checkIn.reviewedAt ||
      ["Withdrawn", "Rejected", "Joined"].includes(application.stage)) {
      res.status(409).json({ error: "This check-in is unavailable for editing." }); return;
    }
    if (!checkInResponseMatches(application.checkIn.requestedFields, parsed.data)) {
      res.status(400).json({ error: "Complete each requested field." }); return;
    }
    const result = await prisma.applicationCheckIn.updateMany({
      where: { applicationId: application.id, reviewedAt: null },
      data: { responseJson: parsed.data, respondedAt: new Date() },
    });
    if (!result.count) { res.status(409).json({ error: "This check-in has already been reviewed." }); return; }
    await notifyOrgRoles(application.job.organizationId, ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"], {
      category: "APPLICATION", title: "Candidate check-in received", detail: application.job.title,
      to: `/employer/candidates/${application.candidateId}?applicationId=${application.id}`,
    });
    const checkIn = await prisma.applicationCheckIn.findUnique({ where: { applicationId: application.id } });
    res.json({ checkIn });
  } catch (err) { handleRouteError(res, err, "respond to application check-in"); }
});

router.put("/:id/review", async (req, res) => {
  const parsed = z.object({ reviewNote: z.string().trim().max(1000).default("") }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid review note" }); return; }
  try {
    const access = await loadApplication(req, res);
    if (!access) return;
    if (!access.employer) { res.status(403).json({ error: "Employer action required" }); return; }
    const result = await prisma.applicationCheckIn.updateMany({
      where: { applicationId: access.application.id, respondedAt: { not: null }, reviewedAt: null },
      data: { reviewedAt: new Date(), reviewNote: parsed.data.reviewNote },
    });
    if (!result.count) { res.status(409).json({ error: "No unreviewed response is available." }); return; }
    await notifyUser(access.application.candidate.userId, {
      category: "APPLICATION", title: "Application check-in reviewed",
      detail: access.application.job.title, to: `/candidate/applications?applicationId=${access.application.id}`,
    });
    const checkIn = await prisma.applicationCheckIn.findUnique({ where: { applicationId: access.application.id } });
    res.json({ checkIn });
  } catch (err) { handleRouteError(res, err, "review application check-in"); }
});

export default router;
