import type { UserRole } from "@prisma/client";

/**
 * Every non-candidate, non-platform-admin role belongs to an organization.
 * Kept in one place so the routers cannot drift apart.
 */
export const EMPLOYER_ROLES: ReadonlySet<string> = new Set([
  "RECRUITER",
  "HIRING_MANAGER",
  "INTERVIEWER",
  "COMPANY_ADMIN",
]);

/** Roles that may manage platform-wide settings (no organization scope). */
export const PLATFORM_ADMIN_ROLES: ReadonlySet<string> = new Set(["SUPER_ADMIN"]);

/** Roles that may manage an organization's seats and AI configuration. */
export const ORG_ADMIN_ROLES: ReadonlySet<string> = new Set([
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
]);

export function isEmployerRole(role: string): boolean {
  return EMPLOYER_ROLES.has(role);
}

/** Rank used to stop a lower-privileged admin from modifying a stronger one. */
const ROLE_RANK: Record<string, number> = {
  CANDIDATE: 1,
  INTERVIEWER: 2,
  RECRUITER: 3,
  HIRING_MANAGER: 4,
  COMPANY_ADMIN: 5,
  SUPER_ADMIN: 6,
};

export function roleRank(role: string): number {
  return ROLE_RANK[role] ?? 0;
}

export type { UserRole };
