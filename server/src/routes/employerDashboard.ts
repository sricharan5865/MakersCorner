import { Prisma } from "@prisma/client";
import { Router } from "express";
import { prismaRead } from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();

router.get("/", requireAuth, requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"), async (req, res) => {
  const organizationId = req.user!.role === "SUPER_ADMIN" ? undefined : (req.user!.organizationId ?? null);
  if (organizationId === null || organizationId === "") {
    res.status(403).json({ error: "Organization membership is required" });
    return;
  }
  const jobs = { organizationId };
  const applications = { job: jobs };
  const candidates: Prisma.CandidateProfileWhereInput = organizationId ? {
    OR: [{ applications: { some: applications } }, { messageThreads: { some: { organizationId } } }],
  } : {};
  const interviews: Prisma.InterviewWhereInput = organizationId ? {
    OR: [{ organizationId }, { application: applications }, { slot: { availability: { organizationId } } }],
  } : {};
  try {
    const now = new Date();
    const snapshot = await prismaRead.$transaction(
      async (tx) => {
        const openJobs = await tx.job.count({
          where: {
            ...jobs,
            status: "ACTIVE",
            openings: { gt: 0 },
            OR: [
              { applicationDeadline: null },
              { applicationDeadline: { gt: now } },
            ],
          },
        });
        const candidateCount = await tx.candidateProfile.count({ where: candidates });
        const applicationCount = await tx.application.count({ where: applications });
        const interviewCount = await tx.interview.count({ where: interviews });
        const chartJobs = await tx.job.findMany({
          where: jobs,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 6,
          select: { title: true, _count: { select: { applications: true } } },
        });
        const recent = await tx.candidateProfile.findMany({
          where: candidates,
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: 4,
          select: {
            id: true,
            headline: true,
            updatedAt: true,
            user: { select: { fullName: true } },
            applications: {
              where: applications,
              orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
              take: 1,
              select: { id: true, stage: true, matchScore: true, job: { select: { title: true } } },
            },
          },
        });
        const historyRows = await tx.applicationStatusHistory.findMany({
          where: { application: applications },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 6,
          select: {
            id: true,
            applicationId: true,
            fromStage: true,
            toStage: true,
            actorId: true,
            note: true,
            createdAt: true,
            application: {
              select: {
                candidateId: true,
                candidate: { select: { user: { select: { fullName: true } } } },
                job: { select: { title: true } },
              },
            },
          },
        });
        const actorIds = [...new Set(historyRows.map((h) => h.actorId).filter((id): id is string => Boolean(id)))];
        const actors = actorIds.length > 0
          ? await tx.user.findMany({
              where: { id: { in: actorIds } },
              select: { id: true, fullName: true },
            })
          : [];
        const stages = await tx.$queryRaw<{ shortlisted: number; offers: number; hires: number }[]>`
          SELECT count(*) FILTER (WHERE lower(trim(a.stage)) = 'shortlisted')::int AS shortlisted,
                 count(*) FILTER (WHERE lower(trim(a.stage)) IN ('offer','offer extended','offer released'))::int AS offers,
                 count(*) FILTER (WHERE lower(trim(a.stage)) IN ('hired','joined'))::int AS hires
          FROM "Application" a JOIN "Job" j ON j.id = a."jobId"
          ${organizationId ? Prisma.sql`WHERE j."organizationId" = ${organizationId}` : Prisma.empty}`;

        return { openJobs, candidateCount, applicationCount, interviewCount, chartJobs, recent, historyRows, actors, stages };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const actorMap = new Map(snapshot.actors.map((a) => [a.id, a.fullName]));
    const recentActivity = snapshot.historyRows.length > 0
      ? snapshot.historyRows.map((h) => ({
          id: h.id,
          candidateId: h.application.candidateId,
          applicationId: h.applicationId,
          name: h.application.candidate.user.fullName,
          jobTitle: h.application.job.title,
          fromStage: h.fromStage,
          toStage: h.toStage,
          actorName: h.actorId ? (actorMap.get(h.actorId) ?? null) : null,
          note: h.note,
          timestamp: h.createdAt.toISOString(),
        }))
      : snapshot.recent.map((c) => ({
          id: `fallback-${c.id}`,
          candidateId: c.id,
          applicationId: c.applications[0]?.id ?? "",
          name: c.user.fullName,
          jobTitle: c.applications[0]?.job.title || c.headline || "Candidate",
          fromStage: null,
          toStage: c.applications[0]?.stage || "New",
          actorName: null,
          note: "",
          timestamp: c.updatedAt.toISOString(),
        }));

    res.json({
      openJobs: snapshot.openJobs,
      candidateCount: snapshot.candidateCount,
      applicationCount: snapshot.applicationCount,
      interviewCount: snapshot.interviewCount,
      ...snapshot.stages[0],
      jobs: snapshot.chartJobs.map((job) => ({ title: job.title, applicants: job._count.applications })),
      recentCandidates: snapshot.recent.map((c) => ({
        id: c.id,
        name: c.user.fullName,
        role: c.headline || c.applications[0]?.job.title || "Candidate",
        stage: c.applications[0]?.stage || "New",
        match: typeof c.applications[0]?.matchScore === "number" ? c.applications[0].matchScore : null,
      })),
      recentActivity,
    });
  } catch (error) {
    handleRouteError(res, error, "employer/dashboard");
  }
});
export default router;
