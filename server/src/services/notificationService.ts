import type { UserRole } from "@prisma/client";
import { notificationChanges } from "./notificationChanges";
import prisma from "../lib/prisma";

export interface NotificationPayload {
  title: string;
  detail?: string;
  to?: string;
  category?: string;
  organizationId?: string | null;
}

export async function notifyUser(
  userId: string,
  payload: NotificationPayload,
  opts?: { throwOnError?: boolean },
): Promise<void> {
  try {
    const pref = await prisma.notificationPreference.findUnique({
      where: { userId },
      select: { inAppEnabled: true },
    });
    if (pref && pref.inAppEnabled === false) return;
    await prisma.notification.create({
      data: {
        userId,
        organizationId: payload.organizationId ?? null,
        category: payload.category ?? "SYSTEM",
        title: payload.title.slice(0, 180),
        detail: (payload.detail ?? "").slice(0, 500),
        to: payload.to ?? "/",
      },
    });
    notificationChanges.emit(userId, payload.category || "SYSTEM");
  } catch (err) {
    console.warn("[notificationService] notifyUser failed:", err instanceof Error ? err.message : err);
    if (opts?.throwOnError) throw err;
  }
}

export async function notifyUsers(
  userIds: string[],
  payload: NotificationPayload,
  opts?: { throwOnError?: boolean },
): Promise<void> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;
  try {
    const disabledPrefs = await prisma.notificationPreference.findMany({
      where: { userId: { in: uniqueIds }, inAppEnabled: false },
      select: { userId: true },
      take: Math.min(uniqueIds.length, 5000),
    });
    const disabledSet = new Set(disabledPrefs.map((p) => p.userId));
    const allowedIds = uniqueIds.filter((id) => !disabledSet.has(id));
    if (allowedIds.length === 0) return;
    await prisma.notification.createMany({
      data: allowedIds.map((userId) => ({
        userId,
        organizationId: payload.organizationId ?? null,
        category: payload.category ?? "SYSTEM",
        title: payload.title.slice(0, 180),
        detail: (payload.detail ?? "").slice(0, 500),
        to: payload.to ?? "/",
      })),
    });
    for (const userId of allowedIds) notificationChanges.emit(userId, payload.category || "SYSTEM");
  } catch (err) {
    console.warn("[notificationService] notifyUsers failed:", err instanceof Error ? err.message : err);
    if (opts?.throwOnError) throw err;
  }
}

export async function notifyOrgRoles(
  organizationId: string,
  roles: UserRole[],
  payload: NotificationPayload,
  opts?: { throwOnError?: boolean },
): Promise<void> {
  try {
    const users = await prisma.user.findMany({
      where: { organizationId, isActive: true, role: { in: roles } },
      select: { id: true },
      take: 1000,
    });
    await notifyUsers(
      users.map((u) => u.id),
      { ...payload, organizationId },
      opts,
    );
  } catch (err) {
    console.warn("[notificationService] notifyOrgRoles failed:", err instanceof Error ? err.message : err);
    if (opts?.throwOnError) throw err;
  }
}

export async function notifySuperAdmins(
  payload: NotificationPayload,
  opts?: { throwOnError?: boolean },
): Promise<void> {
  try {
    const admins = await prisma.user.findMany({
      where: { role: "SUPER_ADMIN", isActive: true },
      select: { id: true },
      take: 200,
    });
    await notifyUsers(
      admins.map((a) => a.id),
      payload,
      opts,
    );
  } catch (err) {
    console.warn("[notificationService] notifySuperAdmins failed:", err instanceof Error ? err.message : err);
    if (opts?.throwOnError) throw err;
  }
}
