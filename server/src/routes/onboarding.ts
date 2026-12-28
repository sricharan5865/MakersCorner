import { Router, type Request, type Response } from "express";
import type { UserRole } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { handleRouteError, resolveCandidateProfileId, resolveOrganizationId } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import { notifyUser } from "../services/notificationService";

const router = Router();
const EMPLOYER_OPS = ["RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"] as UserRole[];

router.get("/me", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ tasks: [], documents: [], progress: 0 });
      return;
    }
    const [tasks, documents] = await Promise.all([
      prisma.onboardingTask.findMany({
        where: { candidateId },
        include: { organization: { select: { name: true } }, application: { select: { job: { select: { title: true } } } } },
        orderBy: { createdAt: "asc" },
        take: 200,
      }),
      prisma.documentRequest.findMany({
        where: { candidateId },
        include: { organization: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
    ]);
    const done = tasks.filter((t) => t.status === "COMPLETED").length;
    const progress = tasks.length > 0 ? Math.round((done / tasks.length) * 100) : 0;
    const byApp = new Map<string, { total: number; done: number }>();
    for (const t of tasks) {
      const entry = byApp.get(t.applicationId) ?? { total: 0, done: 0 };
      entry.total += 1;
      if (t.status === "COMPLETED") entry.done += 1;
      byApp.set(t.applicationId, entry);
    }
    const progressByApplication: Record<string, number> = {};
    for (const [appId, entry] of byApp.entries()) {
      progressByApplication[appId] = entry.total > 0 ? Math.round((entry.done / entry.total) * 100) : 0;
    }
    res.status(200).json({ tasks, documents, progress, progressByApplication });
  } catch (err) {
    handleRouteError(res, err, "onboarding/me");
  }
});

router.get("/org", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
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
    const tasks = await prisma.onboardingTask.findMany({
      where: orgId ? { organizationId: orgId } : undefined,
      include: {
        candidate: {
          select: {
            id: true,
            headline: true,
            city: true,
            user: { select: { fullName: true, email: true } },
          },
        },
        application: { select: { id: true, stage: true, job: { select: { title: true } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 300,
    });
    res.status(200).json({ tasks });
  } catch (err) {
    handleRouteError(res, err, "onboarding/org");
  }
});

router.post("/:applicationId/tasks", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = z.object({
    title: z.string().trim().min(2).max(200),
    ownerRole: z.enum(["CANDIDATE", "HR", "IT"]).default("CANDIDATE"),
    dueDate: z.string().trim().max(40).refine(
      (v) => {
        if (!v) return true;
        const ts = Date.parse(v);
        if (Number.isNaN(ts)) return false;
        const todayUtc = new Date();
        todayUtc.setUTCHours(0, 0, 0, 0);
        return ts >= todayUtc.getTime();
      },
      "dueDate must be a valid today-or-future date",
    ).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid task payload" });
    return;
  }
  try {
    const app = await prisma.application.findUnique({
      where: { id: String(req.params.applicationId) },
      include: {
        job: { select: { organizationId: true, title: true } },
        candidate: { select: { userId: true } },
      },
    });
    if (!app) {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    if (req.user!.role !== "SUPER_ADMIN" && app.job.organizationId !== req.user!.organizationId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    if (!["Hired", "Joined", "Offer Released", "Offer Extended"].includes(app.stage)) {
      res.status(400).json({ error: "Onboarding tasks can only be created for offered or hired applications" });
      return;
    }
    const task = await prisma.onboardingTask.create({
      data: {
        applicationId: app.id,
        candidateId: app.candidateId,
        organizationId: app.job.organizationId,
        title: parsed.data.title,
        ownerRole: parsed.data.ownerRole,
        dueDate: parsed.data.dueDate || null,
      },
    });
    if (parsed.data.ownerRole === "CANDIDATE" && app.candidate?.userId) {
      void notifyUser(app.candidate.userId, {
        organizationId: app.job.organizationId,
        category: "ONBOARDING",
        title: `New onboarding task: ${parsed.data.title}`,
        detail: `Please complete this onboarding task for ${app.job.title}.`,
        to: "/candidate/onboarding",
      });
    }
    res.status(201).json({ task });
  } catch (err) {
    handleRouteError(res, err, "onboarding/create-task");
  }
});

router.patch("/tasks/:taskId", requireAuth, async (req: Request, res: Response) => {
  const parsed = z.object({
    status: z.enum(["PENDING", "IN_PROGRESS", "COMPLETED"]),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid task status" });
    return;
  }
  try {
    const task = await prisma.onboardingTask.findUnique({
      where: { id: String(req.params.taskId) },
      include: {
        candidate: { select: { userId: true } },
        application: { select: { stage: true } },
      },
    });
    if (!task) {
      res.status(404).json({ error: "Onboarding task not found" });
      return;
    }
    if (["Rejected", "Withdrawn"].includes(task.application.stage)) {
      res.status(400).json({
        error: `Cannot update onboarding tasks for an application in "${task.application.stage}" stage`,
      });
      return;
    }
    const isOwner = req.user!.role === "CANDIDATE" && task.candidate.userId === req.user!.id;
    const isOrg = EMPLOYER_ROLES.has(req.user!.role) && task.organizationId === req.user!.organizationId;
    if (req.user!.role !== "SUPER_ADMIN" && !isOwner && !isOrg) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    // Enforce task ownerRole on the server as well as the UI (Bug #4).
    if (req.user!.role === "CANDIDATE" && task.ownerRole !== "CANDIDATE") {
      res.status(403).json({ error: `Only ${task.ownerRole} can update this onboarding task` });
      return;
    }
    if (EMPLOYER_ROLES.has(req.user!.role) && req.user!.role === "INTERVIEWER") {
      res.status(403).json({ error: "Interviewers cannot update onboarding tasks" });
      return;
    }
    if (EMPLOYER_ROLES.has(req.user!.role) && task.ownerRole === "CANDIDATE") {
      res.status(403).json({ error: "Only the candidate can complete this onboarding task" });
      return;
    }
    const updated = await prisma.onboardingTask.update({
      where: { id: task.id },
      data: {
        status: parsed.data.status,
        completedAt: parsed.data.status === "COMPLETED" ? new Date() : null,
      },
    });
    res.status(200).json({ task: updated });
  } catch (err) {
    handleRouteError(res, err, "onboarding/update-task");
  }
});

export default router;
