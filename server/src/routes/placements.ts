import { Router, type Request, type Response } from "express";
import prisma from "../lib/prisma";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";

const router = Router();

const PLACEMENT_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "COMPANY_ADMIN",
  "SUPER_ADMIN",
] as const;

function parseCtcToLakhs(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, "").trim();
  const match = cleaned.match(/(\d+(?:\.\d+)?)\s*(lpa|lac|lakh|l|cr|crore|k)?/i);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = (match[2] || "").toLowerCase();
  if (unit === "cr" || unit === "crore") return value * 100;
  if (unit === "k") return value / 100;
  if (unit.startsWith("l")) return value;
  // Bare numbers >= 10000 are treated as annual INR rupees
  return value >= 10000 ? value / 100000 : value;
}

interface PlacementRecord {
  id: string;
  applicationId: string | null;
  offerId: string | null;
  candidateId: string | null;
  candidateName: string;
  candidateEmail: string;
  jobId: string | null;
  jobTitle: string;
  department: string;
  location: string;
  organizationName: string;
  stage: string;
  currentCtc: string;
  offeredCtc: string;
  ctcHikePct: number | null;
  joiningDate: string;
  timeToHireDays: number | null;
  placedAt: string;
}

async function buildPlacementData(req: Request) {
  const user = req.user!;
  const isSuperAdmin = user.role === "SUPER_ADMIN";
  const orgId = user.organizationId;

  const appWhere = isSuperAdmin
    ? { stage: { in: ["Hired", "Joined"] } }
    : { stage: { in: ["Hired", "Joined"] }, job: { organizationId: orgId! } };

  const offerWhere = isSuperAdmin
    ? { status: "Accepted" }
    : { status: "Accepted", organizationId: orgId! };

  const [hiredApps, acceptedOffers] = await Promise.all([
    prisma.application.findMany({
      where: appWhere,
      include: {
        job: {
          select: {
            id: true,
            title: true,
            department: true,
            location: true,
            organization: { select: { id: true, name: true } },
          },
        },
        candidate: {
          select: {
            id: true,
            currentCtc: true,
            expectedCtc: true,
            city: true,
            user: { select: { fullName: true, email: true } },
          },
        },
        offers: {
          where: { status: "Accepted" },
          orderBy: { updatedAt: "desc" },
          take: 1,
        },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.offer.findMany({
      where: offerWhere,
      include: {
        job: {
          select: {
            id: true,
            title: true,
            department: true,
            location: true,
            organization: { select: { id: true, name: true } },
          },
        },
        candidate: {
          select: {
            id: true,
            currentCtc: true,
            expectedCtc: true,
            city: true,
            user: { select: { fullName: true, email: true } },
          },
        },
        organization: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
  ]);

  const seenAppIds = new Set<string>();
  const seenOfferIds = new Set<string>();
  const placements: PlacementRecord[] = [];

  for (const app of hiredApps) {
    seenAppIds.add(app.id);
    const offer = app.offers[0] ?? null;
    if (offer) seenOfferIds.add(offer.id);

    const currentLakhs = parseCtcToLakhs(app.candidate.currentCtc);
    const offeredRaw = offer?.compensation || app.candidate.expectedCtc || "";
    const offeredLakhs = parseCtcToLakhs(offeredRaw);
    const ctcHikePct =
      currentLakhs && offeredLakhs && currentLakhs > 0
        ? Math.round(((offeredLakhs - currentLakhs) / currentLakhs) * 1000) / 10
        : null;

    const tthDays =
      Math.round(
        Math.max(
          0,
          (app.updatedAt.getTime() - app.createdAt.getTime()) / 86_400_000,
        ) * 10,
      ) / 10;

    placements.push({
      id: app.id,
      applicationId: app.id,
      offerId: offer?.id ?? null,
      candidateId: app.candidate.id,
      candidateName: app.candidate.user.fullName,
      candidateEmail: app.candidate.user.email,
      jobId: app.job.id,
      jobTitle: app.job.title,
      department: app.job.department || "General",
      location: app.job.location || app.candidate.city || "Remote",
      organizationName: app.job.organization.name,
      stage: app.stage,
      currentCtc: app.candidate.currentCtc || "",
      offeredCtc: offeredRaw,
      ctcHikePct,
      joiningDate: offer?.joiningDate || "",
      timeToHireDays: tthDays,
      placedAt: app.updatedAt.toISOString(),
    });
  }

  for (const offer of acceptedOffers) {
    if (offer.applicationId && seenAppIds.has(offer.applicationId)) continue;
    if (seenOfferIds.has(offer.id)) continue;

    const currentCtc = offer.candidate?.currentCtc || "";
    const currentLakhs = parseCtcToLakhs(currentCtc);
    const offeredLakhs = parseCtcToLakhs(offer.compensation);
    const ctcHikePct =
      currentLakhs && offeredLakhs && currentLakhs > 0
        ? Math.round(((offeredLakhs - currentLakhs) / currentLakhs) * 1000) / 10
        : null;

    placements.push({
      id: offer.id,
      applicationId: offer.applicationId ?? null,
      offerId: offer.id,
      candidateId: offer.candidateId ?? null,
      candidateName: offer.candidate?.user.fullName || offer.candidateName,
      candidateEmail: offer.candidate?.user.email || "",
      jobId: offer.jobId ?? null,
      jobTitle: offer.job?.title || offer.roleTitle,
      department: offer.job?.department || "General",
      location: offer.job?.location || offer.candidate?.city || "Remote",
      organizationName:
        offer.job?.organization.name || offer.organization.name,
      stage: "Offer Accepted",
      currentCtc,
      offeredCtc: offer.compensation,
      ctcHikePct,
      joiningDate: offer.joiningDate,
      timeToHireDays: null,
      placedAt: offer.updatedAt.toISOString(),
    });
  }

  const now = new Date();
  const currentMonthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const monthlyPlacements = placements.filter((p) =>
    p.placedAt.startsWith(currentMonthKey),
  ).length;

  const hikeValues = placements
    .map((p) => p.ctcHikePct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgCtcHikePct =
    hikeValues.length > 0
      ? Math.round(
          (hikeValues.reduce((sum, v) => sum + v, 0) / hikeValues.length) * 10,
        ) / 10
      : null;

  const tthValues = placements
    .map((p) => p.timeToHireDays)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgTimeToHireDays =
    tthValues.length > 0
      ? Math.round(
          (tthValues.reduce((sum, v) => sum + v, 0) / tthValues.length) * 10,
        ) / 10
      : null;

  const deptMap = new Map<string, { count: number; hikes: number[] }>();
  const monthMap = new Map<string, number>();

  for (const p of placements) {
    const dept = p.department || "General";
    const entry = deptMap.get(dept) ?? { count: 0, hikes: [] };
    entry.count += 1;
    if (p.ctcHikePct !== null) entry.hikes.push(p.ctcHikePct);
    deptMap.set(dept, entry);

    const monthKey = p.placedAt.slice(0, 7);
    monthMap.set(monthKey, (monthMap.get(monthKey) ?? 0) + 1);
  }

  const departmentBreakdown = Array.from(deptMap.entries())
    .map(([department, entry]) => ({
      department,
      count: entry.count,
      avgCtcHikePct:
        entry.hikes.length > 0
          ? Math.round(
              (entry.hikes.reduce((s, v) => s + v, 0) / entry.hikes.length) * 10,
            ) / 10
          : null,
    }))
    .sort((a, b) => b.count - a.count);

  const monthlyTrend = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([month, count]) => ({ month, count }));

  return {
    totalPlacements: placements.length,
    monthlyPlacements,
    avgCtcHikePct,
    avgTimeToHireDays,
    departmentBreakdown,
    monthlyTrend,
    placements,
  };
}

function ensureOrgScope(req: Request, res: Response): boolean {
  const user = req.user!;
  if (user.role === "SUPER_ADMIN") return true;
  if (!user.organizationId || user.organizationId.startsWith("demo-")) {
    res.status(403).json({ error: "Organization membership is required" });
    return false;
  }
  return true;
}

router.get(
  "/",
  requireAuth,
  requireRole(...PLACEMENT_ROLES),
  async (req: Request, res: Response) => {
    if (!ensureOrgScope(req, res)) return;
    try {
      const data = await buildPlacementData(req);
      res.status(200).json(data);
    } catch (err) {
      handleRouteError(res, err, "placements/list");
    }
  },
);

router.get(
  "/analytics",
  requireAuth,
  requireRole(...PLACEMENT_ROLES),
  async (req: Request, res: Response) => {
    if (!ensureOrgScope(req, res)) return;
    try {
      const data = await buildPlacementData(req);
      res.status(200).json(data);
    } catch (err) {
      handleRouteError(res, err, "placements/analytics");
    }
  },
);

export default router;
