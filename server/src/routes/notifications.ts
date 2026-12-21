import { Router, type Request, type Response } from "express";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth } from "../middleware/auth";

import { notificationChanges } from "../services/notificationChanges";

const router = Router();

router.get("/changes", requireAuth, (req, res) => {
  const userId = req.user!.id;
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  res.write(": connected\n\n");
  const notify = () => { res.write("data: refresh\n\n"); };
  notificationChanges.on(userId, notify);
  const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 25000);
  const renew = setTimeout(() => res.end(), 300000);
  res.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(renew);
    notificationChanges.off(userId, notify);
  });
});

type NotificationItem = {
  id: string;
  title: string;
  detail: string;
  time: string;
  to: string;
  createdAt: string;
  isRead?: boolean;
  persisted?: boolean;
  category?: string;
};

function relativeTime(date: Date): string {
  // Rounding made "in 11 hours" read as "Tomorrow" (#111).
  const diffMs = date.getTime() - Date.now();
  if (Math.abs(diffMs) < 86_400_000) {
    return "Today";
  }
  const diffDays = diffMs > 0 ? Math.floor(diffMs / 86_400_000) : Math.ceil(diffMs / 86_400_000);
  if (diffDays === 1) return "Tomorrow";
  if (diffDays > 1) return `in ${diffDays} days`;
  if (diffDays === -1) return "Yesterday";
  return `${Math.abs(diffDays)} days ago`;
}

// UTC day boundary keeps "today" stable regardless of server locale (#111).
function startOfToday(): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

async function candidateNotifications(userId: string): Promise<NotificationItem[]> {
  const profile = await prisma.candidateProfile.findUnique({
    where: { userId },
    select: { id: true, skills: true },
  });

  if (!profile) {
    return [
      {
        id: "profile-missing",
        title: "Complete your candidate profile",
        detail: "Add your skills and experience to appear in employer searches",
        time: "Now",
        to: "/candidate/profile",
        createdAt: new Date().toISOString(),
      },
    ];
  }

  const now = new Date();
  const since = new Date(now.getTime() - 14 * 86_400_000);
  const skills = profile.skills.filter(Boolean);

  const [interviews, offers, applications, matchingRoles] = await Promise.all([
    prisma.interview.findMany({
      where: { candidateId: profile.id, status: "SCHEDULED", scheduledAt: { gte: now } },
      orderBy: { scheduledAt: "asc" },
      take: 3,
      select: { id: true, roundType: true, company: true, role: true, scheduledAt: true, format: true },
    }),
    prisma.offer.findMany({
      where: { candidateId: profile.id, status: { in: ["Pending Approval", "Offer Released"] } },
      orderBy: { updatedAt: "desc" },
      take: 2,
      select: { id: true, roleTitle: true, compensation: true, status: true, updatedAt: true },
    }),
    prisma.application.findMany({
      where: { candidateId: profile.id, updatedAt: { gte: since } },
      orderBy: { updatedAt: "desc" },
      take: 3,
      select: {
        id: true,
        stage: true,
        updatedAt: true,
        job: { select: { title: true, organization: { select: { name: true } } } },
      },
    }),
    skills.length
      ? prisma.job.count({
          where: {
            status: "ACTIVE",
            // Count only live tenants' roles, not suspended ones (#111).
            organization: { status: { in: ["ACTIVE", "TRIAL"] } },
            createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) },
            skills: { hasSome: skills },
          },
        })
      : Promise.resolve(0),
  ]);

  const items: NotificationItem[] = [];

  for (const interview of interviews) {
    items.push({
      id: `interview-${interview.id}`,
      title: `${interview.roundType} · ${interview.company}`,
      detail: `${interview.role} · ${interview.scheduledAt.toLocaleString()} · ${interview.format}`,
      time: relativeTime(interview.scheduledAt),
      to: "/candidate/interviews",
      createdAt: interview.scheduledAt.toISOString(),
    });
  }

  for (const offer of offers) {
    items.push({
      id: `offer-${offer.id}`,
      title: offer.status === "Offer Released" ? "Offer awaiting your response" : "Offer in preparation",
      detail: `${offer.roleTitle} · ${offer.compensation}`,
      time: relativeTime(offer.updatedAt),
      to: "/candidate/offers",
      createdAt: offer.updatedAt.toISOString(),
    });
  }

  for (const application of applications) {
    items.push({
      id: `application-${application.id}`,
      title: `Application update: ${application.job.title}`,
      detail: `Now at ${application.stage} · ${application.job.organization.name}`,
      time: relativeTime(application.updatedAt),
      to: "/candidate/applications",
      createdAt: application.updatedAt.toISOString(),
    });
  }

  if (matchingRoles > 0) {
    items.push({
      id: "new-matching-roles",
      title: `${matchingRoles} new role${matchingRoles === 1 ? "" : "s"} match your skills`,
      detail: `Posted in the last 7 days across live openings`,
      time: "This week",
      to: "/candidate/jobs",
      createdAt: now.toISOString(),
    });
  }

  return items;
}

async function employerNotifications(organizationId: string): Promise<NotificationItem[]> {
  const now = new Date();
  const dayStart = startOfToday();
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const weekAhead = new Date(now.getTime() + 7 * 86_400_000);
  const slaCutoff = new Date(now.getTime() - 48 * 3_600_000);

  const [awaitingReview, todaysInterviews, pendingOffers, overdueFeedback, closingJobs] = await Promise.all([
    prisma.application.count({
      where: { job: { organizationId }, stage: "Applied" },
    }),
    prisma.interview.count({
      where: {
        organizationId,
        status: "SCHEDULED",
        scheduledAt: { gte: dayStart, lt: dayEnd },
      },
    }),
    prisma.offer.count({ where: { organizationId, status: "Pending Approval" } }),
    prisma.interview.count({
      where: {
        organizationId,
        status: { in: ["SCHEDULED", "COMPLETED"] },
        scheduledAt: { lt: slaCutoff },
        feedbacks: { none: {} },
      },
    }),
    prisma.job.findMany({
      where: {
        organizationId,
        status: "ACTIVE",
        applicationDeadline: { gte: now, lte: weekAhead },
      },
      orderBy: { applicationDeadline: "asc" },
      take: 3,
      select: { id: true, title: true, applicationDeadline: true },
    }),
  ]);

  const items: NotificationItem[] = [];

  if (awaitingReview > 0) {
    items.push({
      id: "applications-awaiting-review",
      title: `${awaitingReview} application${awaitingReview === 1 ? "" : "s"} awaiting review`,
      detail: "Move candidates forward from the Applied stage",
      time: "Now",
      to: "/employer/pipeline",
      createdAt: now.toISOString(),
    });
  }

  if (todaysInterviews > 0) {
    items.push({
      id: "interviews-today",
      title: `${todaysInterviews} interview${todaysInterviews === 1 ? "" : "s"} scheduled today`,
      detail: "Check panel availability and meeting links",
      time: "Today",
      to: "/employer/interviews",
      createdAt: now.toISOString(),
    });
  }

  if (pendingOffers > 0) {
    items.push({
      id: "offers-pending-approval",
      title: `${pendingOffers} offer${pendingOffers === 1 ? "" : "s"} awaiting approval`,
      detail: "Release or revoke pending offers",
      time: "Now",
      to: "/employer/offers",
      createdAt: now.toISOString(),
    });
  }

  if (overdueFeedback > 0) {
    items.push({
      id: "interviews-overdue-feedback",
      title: `${overdueFeedback} interview${overdueFeedback === 1 ? "" : "s"} overdue for feedback (>48h)`,
      detail: "Nudge panelists to submit scorecards to keep hiring moving",
      time: "SLA alert",
      to: "/employer/interviews",
      createdAt: now.toISOString(),
    });
  }

  for (const job of closingJobs) {
    if (!job.applicationDeadline) continue;
    items.push({
      id: `deadline-${job.id}`,
      title: `Deadline ${relativeTime(job.applicationDeadline).toLowerCase()}: ${job.title}`,
      detail: "Applications close soon for this requisition",
      time: relativeTime(job.applicationDeadline),
      to: "/employer/jobs",
      createdAt: job.applicationDeadline.toISOString(),
    });
  }

  return items;
}

async function adminNotifications(): Promise<NotificationItem[]> {
  const now = new Date();
  const [pendingOrgs, suspendedOrgs, newUsers] = await Promise.all([
    prisma.organization.count({ where: { status: "PENDING_APPROVAL" } }),
    prisma.organization.count({ where: { status: "SUSPENDED" } }),
    prisma.user.count({ where: { createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } } }),
  ]);

  const items: NotificationItem[] = [];

  if (pendingOrgs > 0) {
    items.push({
      id: "orgs-pending-approval",
      title: `${pendingOrgs} organization${pendingOrgs === 1 ? "" : "s"} pending approval`,
      detail: "Approve or reject new employer signups",
      time: "Now",
      to: "/admin/organizations",
      createdAt: now.toISOString(),
    });
  }

  if (suspendedOrgs > 0) {
    items.push({
      id: "orgs-suspended",
      title: `${suspendedOrgs} organization${suspendedOrgs === 1 ? "" : "s"} suspended`,
      detail: "Review suspended tenants and their access",
      time: "Now",
      to: "/admin/organizations",
      createdAt: now.toISOString(),
    });
  }

  if (newUsers > 0) {
    items.push({
      id: "new-users",
      title: `${newUsers} new account${newUsers === 1 ? "" : "s"} this week`,
      detail: "Review recent signups across all portals",
      time: "This week",
      to: "/admin/users",
      createdAt: now.toISOString(),
    });
  }

  return items;
}

router.get("/", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const [persistedRows, unreadCount, computedItems] = await Promise.all([
      prisma.notification.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        take: 15,
      }),
      prisma.notification.count({
        where: { userId: user.id, isRead: false },
      }),
      user.role === "CANDIDATE"
        ? candidateNotifications(user.id)
        : user.role === "SUPER_ADMIN"
          ? adminNotifications()
          : user.organizationId
            ? employerNotifications(user.organizationId)
            : Promise.resolve([]),
    ]);

    const persistedItems: NotificationItem[] = persistedRows.map((n) => ({
      id: n.id,
      title: n.title,
      detail: n.detail,
      time: relativeTime(n.createdAt),
      to: n.to,
      createdAt: n.createdAt.toISOString(),
      isRead: n.isRead,
      persisted: true,
      category: n.category,
    }));

    const items = [...persistedItems, ...computedItems];
    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    res.status(200).json({
      notifications: items.slice(0, 15),
      unreadCount,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleRouteError(res, err, "notifications/list");
  }
});

router.patch("/:id/read", requireAuth, async (req: Request, res: Response) => {
  try {
    const notifId = String(req.params.id);
    const updated = await prisma.notification.updateMany({
      where: { id: notifId, userId: req.user!.id },
      data: { isRead: true },
    });
    res.status(200).json({ ok: true, updated: updated.count });
  } catch (err) {
    handleRouteError(res, err, "notifications/read");
  }
});

router.post("/read-all", requireAuth, async (req: Request, res: Response) => {
  try {
    const updated = await prisma.notification.updateMany({
      where: { userId: req.user!.id, isRead: false },
      data: { isRead: true },
    });
    res.status(200).json({ ok: true, updated: updated.count });
  } catch (err) {
    handleRouteError(res, err, "notifications/read-all");
  }
});

export default router;
