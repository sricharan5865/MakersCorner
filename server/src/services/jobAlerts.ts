import { matchesSearchLocation } from "../lib/searchLocation";
import prisma from "../lib/prisma";
import { notifyUsers } from "./notificationService";
import { normalizeWhatsAppPhone, sendWhatsAppMessage } from "./whatsappService";

type AlertCriteria = { keywords: string; location: string; workMode: string | null };
type AlertJob = { title: string; department: string; skills: string[]; location: string; workMode: string; organization: { name: string } };

function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#.]+/gu, " ")
    .split(" ")
    .map((tok) => tok.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean)
    .join(" ");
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
  const tokens = new Set(text.split(" ").filter(Boolean));
  return terms.length > 0 && terms.every((term) => tokens.has(term)) &&
    matchesSearchLocation(alert.location, job.location, job.workMode) &&
    (!alert.workMode || mode(job.workMode) === mode(alert.workMode));
}

function hasWhatsAppOptIn(privacyJson: unknown): boolean {
  if (!privacyJson || typeof privacyJson !== "object" || Array.isArray(privacyJson)) {
    return false;
  }
  const prefs = privacyJson as {
    dpdpConsents?: { allowWhatsAppOutreach?: boolean };
  };
  return prefs.dpdpConsents?.allowWhatsAppOutreach === true;
}

/** Send an in-app notification (and opt-in WhatsApp alert) once per candidate when a matching job is published. */
export async function notifyMatchingJobAlerts(jobId: string): Promise<void> {
  try {
    const job = await prisma.job.findFirst({
      where: {
        id: jobId,
        status: "ACTIVE",
        organization: { status: { in: ["ACTIVE", "TRIAL"] } },
        OR: [{ applicationDeadline: null }, { applicationDeadline: { gte: new Date() } }],
      },
      select: {
        id: true,
        organizationId: true,
        title: true,
        department: true,
        skills: true,
        location: true,
        workMode: true,
        organization: { select: { name: true } },
      },
    });
    if (!job) return;
    const alerts = await prisma.jobAlert.findMany({
      where: { isActive: true },
      select: {
        keywords: true,
        location: true,
        workMode: true,
        candidate: {
          select: {
            id: true,
            userId: true,
            phone: true,
            privacyJson: true,
            user: { select: { fullName: true } },
          },
        },
      },
      take: 5000,
    });
    const matchedAlerts = alerts.filter((alert) => matchesJobAlert(alert, job));
    const userIds = [...new Set(matchedAlerts.map((alert) => alert.candidate.userId))];
    if (!userIds.length) return;
    const to = `/jobs/${job.id}`;
    const existing = await prisma.notification.findMany({
      where: { userId: { in: userIds }, category: "JOB_ALERT", to },
      select: { userId: true },
      take: Math.min(userIds.length, 5000),
    });
    const notified = new Set(existing.map((item) => item.userId));
    const freshUserIds = userIds.filter((id) => !notified.has(id));
    await notifyUsers(freshUserIds, {
      organizationId: job.organizationId,
      category: "JOB_ALERT",
      title: `Job alert: ${job.title}`,
      detail: `A matching role is available in ${job.location || "your job marketplace"}.`,
      to,
    });

    // Candidate R12: Dispatch WhatsApp job alerts for opted-in candidates when configured.
    const waConfig = await prisma.whatsAppConfig
      .findUnique({
        where: { organizationId: job.organizationId },
        select: { mode: true, phoneNumberId: true, accessToken: true },
      })
      .catch(() => null);
    const waProviderReady = Boolean(
      waConfig && (waConfig.mode === "MOCK" || (waConfig.phoneNumberId && waConfig.accessToken)),
    );
    if (!waProviderReady) return;

    const freshSet = new Set(freshUserIds);
    const seenPhones = new Set<string>();
    for (const alert of matchedAlerts) {
      if (!freshSet.has(alert.candidate.userId)) continue;
      if (!hasWhatsAppOptIn(alert.candidate.privacyJson)) continue;
      const normPhone = normalizeWhatsAppPhone(alert.candidate.phone || "");
      if (normPhone.length < 8 || seenPhones.has(normPhone)) continue;
      seenPhones.add(normPhone);

      try {
        const body = `Hi ${alert.candidate.user.fullName || "there"}, a new role matching your job alert is live: ${job.title} at ${job.organization.name} (${job.location || job.workMode || "Flexible"}). View & apply in MakersCorner.`;
        await sendWhatsAppMessage({
          organizationId: job.organizationId,
          toPhone: normPhone,
          messageType: "TEXT",
          body,
        });
      } catch (waErr) {
        console.warn(
          "[jobAlerts] WhatsApp alert dispatch skipped:",
          waErr instanceof Error ? waErr.message : waErr,
        );
      }
    }
  } catch (err) {
    console.warn("[jobAlerts] Notification dispatch failed:", err instanceof Error ? err.message : err);
  }
}
