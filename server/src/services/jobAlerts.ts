import { matchesSearchLocation } from "../lib/searchLocation";
import prisma from "../lib/prisma";
import { notifyUsers } from "./notificationService";

type AlertCriteria = { keywords: string; location: string; workMode: string | null };
type AlertJob = { title: string; department: string; skills: string[]; location: string; workMode: string; organization: { name: string } };

function normalize(value: string) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu, " ").trim();
}

export function matchesJobAlert(alert: AlertCriteria, job: AlertJob): boolean {
  const terms = Array.from(new Set(normalize(alert.keywords).split(" ").filter(Boolean)));
  const text = normalize([
    job.title,
    job.department,
    job.organization.name,
    job.location,
    job.workMode,
    ...job.skills,
  ].join(" "));
  const mode = (value: string) => normalize(value.split("·")[0]).replace(/\s/g, "");
  return terms.length > 0 && terms.every((term) => text.includes(term)) &&
    matchesSearchLocation(alert.location, job.location, job.workMode) &&
    (!alert.workMode || mode(job.workMode) === mode(alert.workMode));
}

/** Send an in-app notification once per candidate when a matching job is published. */
export async function notifyMatchingJobAlerts(jobId: string): Promise<void> {
  try {
    const job = await prisma.job.findFirst({
      where: { id: jobId, status: "ACTIVE", organization: { status: { in: ["ACTIVE", "TRIAL"] } },
        OR: [{ applicationDeadline: null }, { applicationDeadline: { gte: new Date() } }] },
      select: { id: true, organizationId: true, title: true, department: true, skills: true, location: true, workMode: true, organization: { select: { name: true } } },
    });
    if (!job) return;
    const alerts = await prisma.jobAlert.findMany({
      where: { isActive: true },
      select: { keywords: true, location: true, workMode: true, candidate: { select: { userId: true } } },
    });
    const userIds = [...new Set(alerts.filter((alert) => matchesJobAlert(alert, job)).map((alert) => alert.candidate.userId))];
    if (!userIds.length) return;
    const to = `/jobs/${job.id}`;
    const existing = await prisma.notification.findMany({
      where: { userId: { in: userIds }, category: "JOB_ALERT", to }, select: { userId: true },
    });
    const notified = new Set(existing.map((item) => item.userId));
    await notifyUsers(userIds.filter((id) => !notified.has(id)), {
      organizationId: job.organizationId, category: "JOB_ALERT", title: `Job alert: ${job.title}`,
      detail: `A matching role is available in ${job.location || "your job marketplace"}.`, to,
    });
  } catch (err) {
    console.warn("[jobAlerts] Notification dispatch failed:", err instanceof Error ? err.message : err);
  }
}
