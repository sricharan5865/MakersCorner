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

export async function notifyUser(userId: string, payload: NotificationPayload): Promise<void> {
  try {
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
    notificationChanges.emit(userId);
  } catch (err) {
    console.warn("[notificationService] notifyUser failed:", err instanceof Error ? err.message : err);
  }
}

export async function notifyUsers(userIds: string[], payload: NotificationPayload): Promise<void> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;
  try {
    await prisma.notification.createMany({
      data: uniqueIds.map((userId) => ({
        userId,
        organizationId: payload.organizationId ?? null,
        category: payload.category ?? "SYSTEM",
        title: payload.title.slice(0, 180),
        detail: (payload.detail ?? "").slice(0, 500),
        to: payload.to ?? "/",
      })),
    });
    for (const userId of uniqueIds) notificationChanges.emit(userId);
  } catch (err) {
    console.warn("[notificationService] notifyUsers failed:", err instanceof Error ? err.message : err);
  }
}

export async function notifyOrgRoles(
  organizationId: string,
  roles: UserRole[],
  payload: NotificationPayload,
): Promise<void> {
  try {
    const users = await prisma.user.findMany({
      where: { organizationId, isActive: true, role: { in: roles } },
      select: { id: true },
    });
    await notifyUsers(
      users.map((u) => u.id),
      { ...payload, organizationId },
    );
  } catch (err) {
    console.warn("[notificationService] notifyOrgRoles failed:", err instanceof Error ? err.message : err);
  }
}

export async function notifySuperAdmins(payload: NotificationPayload): Promise<void> {
  try {
    const admins = await prisma.user.findMany({
      where: { role: "SUPER_ADMIN", isActive: true },
      select: { id: true },
    });
    await notifyUsers(
      admins.map((a) => a.id),
      payload,
    );
  } catch (err) {
    console.warn("[notificationService] notifySuperAdmins failed:", err instanceof Error ? err.message : err);
  }
}
