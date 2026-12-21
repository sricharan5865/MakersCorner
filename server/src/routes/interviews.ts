import { Router, type Request, type Response } from "express";
import { InterviewStatus, Recommendation, SlotStatus } from "@prisma/client";
import { z } from "zod";
import prisma from "../lib/prisma";
import {
  handleRouteError,
  resolveActorId,
  resolveCandidateProfileId,
  resolveOrganizationId,
} from "../lib/routeHelpers";
import { EMPLOYER_ROLES } from "../lib/roles";
import { requireAuth, requireRole, type AuthUserPayload } from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { notifyOrgRoles, notifyUser } from "../services/notificationService";
import { generateInterviewIcs } from "../lib/ics";
import { TERMINAL_STAGES } from "../lib/stages";
import { applyApplicationStageTransition } from "../lib/stageTransitions";

const router = Router();

const bookSlotRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many slot booking attempts. Please try again later.",
  keyGenerator: (req) =>
    req.user?.id ? `book-slot:user:${req.user.id}` : `book-slot:ip:${getClientIp(req)}`,
});

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function minutesToTime(mins: number): string {
  // Do not wrap with % 24: a slot starting at 23:30 must end at 24:30, not
  // 00:30, otherwise the end time appears before the start (#58).
  const safe = Math.max(0, mins);
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function sliceTimeWindow(
  windowStart: string,
  windowEnd: string,
  slotDurationMins: number,
): Array<{ startTime: string; endTime: string; status: SlotStatus }> {
  const startM = timeToMinutes(windowStart);
  const endM = timeToMinutes(windowEnd);
  if (endM <= startM || slotDurationMins <= 0) return [];

  const slots: Array<{ startTime: string; endTime: string; status: SlotStatus }> = [];
  let cursor = startM;
  while (cursor + slotDurationMins <= endM) {
    slots.push({
      startTime: minutesToTime(cursor),
      endTime: minutesToTime(cursor + slotDurationMins),
      status: SlotStatus.AVAILABLE,
    });
    cursor += slotDurationMins;
  }
  return slots;
}

function mapInterviewStatus(raw: string): InterviewStatus | null {
  const normalized = raw.trim().toUpperCase().replace(/\s+/g, "_");
  if (normalized === "SCHEDULED") return InterviewStatus.SCHEDULED;
  if (normalized === "COMPLETED") return InterviewStatus.COMPLETED;
  if (normalized === "PENDING_RESCHEDULE") return InterviewStatus.PENDING_RESCHEDULE;
  if (normalized === "CANCELLED") return InterviewStatus.CANCELLED;
  return null;
}

function mapRecommendation(
  raw?: string | null,
): { value: Recommendation | null; valid: boolean } {
  if (!raw || !raw.trim()) return { value: null, valid: true };
  const normalized = raw.trim().toUpperCase().replace(/\s+/g, "_");
  if (normalized === "STRONG_HIRE") return { value: Recommendation.STRONG_HIRE, valid: true };
  if (normalized === "HIRE") return { value: Recommendation.HIRE, valid: true };
  if (normalized === "HOLD") return { value: Recommendation.HOLD, valid: true };
  if (normalized === "NO_HIRE") return { value: Recommendation.NO_HIRE, valid: true };
  return { value: null, valid: false };
}

// Organizations were all implicitly pinned to IST (#57). This is now
// configurable per deployment instead of hardcoded; a per-org column would be
// the next step.
const DEFAULT_TIMEZONE = process.env.DEFAULT_TIMEZONE || "Asia/Kolkata";

function timeZoneOffsetMinutes(timeZone: string, utcDate: Date): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(utcDate).reduce<Record<string, number>>(
    (acc, part) => {
      if (part.type !== "literal") acc[part.type] = Number(part.value);
      return acc;
    },
    {},
  );
  const asUtc = Date.UTC(
    parts.year,
    (parts.month || 1) - 1,
    parts.day || 1,
    parts.hour === 24 ? 0 : parts.hour || 0,
    parts.minute || 0,
    parts.second || 0,
  );
  return (asUtc - utcDate.getTime()) / 60_000;
}

function zonedTimeToUtc(
  dateStr: string,
  timeStr: string,
  timeZone: string,
): Date | null {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  if (
    !Number.isFinite(y) ||
    !Number.isFinite(m) ||
    !Number.isFinite(d) ||
    !Number.isFinite(hh) ||
    !Number.isFinite(mm)
  ) {
    return null;
  }

  const naiveUtc = Date.UTC(y, m - 1, d, hh, mm, 0);
  let offset = timeZoneOffsetMinutes(timeZone, new Date(naiveUtc));
  let timestamp = naiveUtc - offset * 60_000;
  // Second pass handles DST transitions correctly.
  offset = timeZoneOffsetMinutes(timeZone, new Date(timestamp));
  timestamp = naiveUtc - offset * 60_000;

  const result = new Date(timestamp);
  return Number.isNaN(result.getTime()) ? null : result;
}

function buildScheduledAt(
  scheduledAt?: string,
  date?: string,
  startTime?: string,
  timeZone = DEFAULT_TIMEZONE,
): Date | null {
  if (scheduledAt) {
    const parsed = new Date(scheduledAt);
    if (!Number.isNaN(parsed.getTime())) return parsed;
    return null;
  }
  if (date) {
    return zonedTimeToUtc(date, startTime || "10:00", timeZone);
  }
  return null;
}

const hhmmRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;

const publishAvailabilitySchema = z.object({
  interviewerName: z.string().min(1, "Interviewer name is required"),
  roleTitle: z.string().min(1, "Role title is required"),
  roundType: z.string().min(1).default("Technical Round"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  windowStart: z.string().regex(hhmmRegex, "windowStart must be HH:mm"),
  windowEnd: z.string().regex(hhmmRegex, "windowEnd must be HH:mm"),
  slotDurationMins: z.coerce.number().int().min(10).max(180).default(45),
  format: z.string().min(1).default("Google Meet Video Call"),
  organizationId: z.string().optional(),
});

const bookSlotSchema = z.object({
  slotId: z.string().min(1, "slotId is required"),
  applicationId: z.string().min(1, "Select an application to book this slot"),
  candidateName: z.string().optional(),
  bookedByCandidateName: z.string().optional(),
});

const createInterviewSchema = z.object({
  title: z.string().min(1, "Interview title is required").max(200),
  organizationId: z.string().optional(),
  candidateName: z.string().min(1, "Candidate name is required").max(120),
  candidateId: z.string().optional(),
  company: z.string().min(1, "Company name is required").max(160).optional(),
  role: z.string().min(1, "Role is required").max(160),
  roundType: z.string().min(1).max(120).default("Technical Round"),
  scheduledAt: z.string().optional(),
  date: z.string().optional(),
  startTime: z.string().optional(),
  durationMins: z.coerce.number().int().min(10).max(240).default(45),
  format: z.string().min(1).max(120).default("Google Meet Video Call"),
  meetingLink: z.string().max(500).default(""),
  panelMembers: z.array(z.string().max(120)).max(20).default([]),
  notes: z.string().max(4000).default(""),
  applicationId: z.string().optional(),
});

const updateStatusSchema = z.object({
  status: z.string().min(1, "Status is required"),
  scheduledAt: z.string().optional(),
  notes: z.string().max(4000).optional(),
});

const submitFeedbackSchema = z.object({
  reviewerName: z.string().max(120).optional(),
  reviewerRole: z.string().max(80).optional(),
  technical: z.coerce.number().int().min(1).max(5).optional(),
  problemSolving: z.coerce.number().int().min(1).max(5).optional(),
  communication: z.coerce.number().int().min(1).max(5).optional(),
  culture: z.coerce.number().int().min(1).max(5).optional(),
  cultureFit: z.coerce.number().int().min(1).max(5).optional(),
  technicalScore: z.coerce.number().int().min(1).max(5).optional(),
  problemSolvingScore: z.coerce.number().int().min(1).max(5).optional(),
  communicationScore: z.coerce.number().int().min(1).max(5).optional(),
  cultureScore: z.coerce.number().int().min(1).max(5).optional(),
  recommendation: z.string().max(40).optional(),
  strengths: z.string().max(2000).default(""),
  concerns: z.string().max(2000).default(""),
  summary: z.string().max(4000).default(""),
  sharedWithCandidate: z.boolean().default(false),
});

class SlotConflictError extends Error {
  constructor(message = "This time slot has already been booked") {
    super(message);
    this.name = "SlotConflictError";
  }
}

class SlotNotFoundError extends Error {
  constructor() {
    super("Time slot not found");
    this.name = "SlotNotFoundError";
  }
}

class PastSlotError extends Error {
  constructor(message = "Cannot book a time slot in the past") {
    super(message);
    this.name = "PastSlotError";
  }
}

async function isAuthorizedForInterview(
  user: AuthUserPayload,
  interview: {
    organizationId?: string | null;
    candidateId?: string | null;
    slotId: string | null;
    applicationId: string | null;
    candidateName: string;
    slot?: {
      bookedByCandidateId: string | null;
      availability?: { organizationId: string } | null;
    } | null;
    application?: {
      candidate: { userId: string };
      job: { organizationId: string };
    } | null;
  },
): Promise<boolean> {
  if (user.role === "SUPER_ADMIN") return true;

  if (user.role === "CANDIDATE") {
    const candidateProfileId = await resolveCandidateProfileId(user);
    return (
      (Boolean(candidateProfileId) &&
        (interview.candidateId === candidateProfileId ||
          interview.slot?.bookedByCandidateId === candidateProfileId)) ||
      interview.application?.candidate.userId === user.id
    );
  }

  if (EMPLOYER_ROLES.has(user.role) && user.organizationId) {
    const interviewOrgId =
      interview.organizationId ??
      interview.slot?.availability?.organizationId ??
      interview.application?.job?.organizationId ??
      null;
    return interviewOrgId === user.organizationId;
  }

  return false;
}

// GET /api/interviews — returns { interviews, availabilities, feedbacks }
router.get("/", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const isSuperAdmin = user.role === "SUPER_ADMIN";
    const isCandidate = user.role === "CANDIDATE";

    if (!isSuperAdmin && !isCandidate) {
      if (!EMPLOYER_ROLES.has(user.role) || !user.organizationId) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
    }

    let interviewWhere: Record<string, unknown> = {};
    let availabilityWhere: Record<string, unknown> = {};

    // Hoisted so the availability query below can filter the candidate's own
    // booked slots.
    let candidateIdForSlots: string | null = null;

    if (isCandidate) {
      const candidateId = await resolveCandidateProfileId(user);
      candidateIdForSlots = candidateId;
      const candidateOrConditions: Array<Record<string, unknown>> = [
        { application: { candidate: { userId: user.id } } },
      ];
      if (candidateId) {
        candidateOrConditions.push(
          { candidateId },
          { slot: { bookedByCandidateId: candidateId } },
        );
      }
      interviewWhere = { OR: candidateOrConditions };

      // Scope candidate availabilities to organizations the candidate has applied to (#2)
      const appliedApps = candidateId
        ? await prisma.application.findMany({
            where: { candidateId },
            select: { job: { select: { organizationId: true } } },
          })
        : [];
      const appliedOrgIds = Array.from(
        new Set(appliedApps.map((a) => a.job.organizationId)),
      );
      availabilityWhere =
        appliedOrgIds.length > 0
          ? { organizationId: { in: appliedOrgIds } }
          : { id: "__none__" };
    } else if (!isSuperAdmin && user.organizationId) {
      interviewWhere = {
        OR: [
          { organizationId: user.organizationId },
          { application: { job: { organizationId: user.organizationId } } },
          { slot: { availability: { organizationId: user.organizationId } } },
        ],
      };
      availabilityWhere = { organizationId: user.organizationId };
    }

    const [interviews, availabilities] = await Promise.all([
      prisma.interview.findMany({
        where: interviewWhere,
        include: {
          slot: { select: { id: true, availabilityId: true } },
        },
        orderBy: { scheduledAt: "asc" },
        take: 500,
      }),
      prisma.interviewerAvailability.findMany({
        where: availabilityWhere,
        include: {
          organization: { select: { id: true, name: true } },
          interviewer: { select: { id: true, role: true } },
          slots: {
            // Candidates only see bookable slots (and their own booking);
            // every other candidate's name used to be exposed here.
            ...(isCandidate && candidateIdForSlots
              ? {
                  where: {
                    OR: [
                      { status: SlotStatus.AVAILABLE },
                      { bookedByCandidateId: candidateIdForSlots },
                    ],
                  },
                }
              : {}),
            orderBy: { startTime: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const interviewIds = interviews.map((i) => i.id);
    const rawFeedbacks =
      interviewIds.length === 0
        ? []
        : await prisma.interviewFeedback.findMany({
            where: {
              interviewId: { in: interviewIds },
              ...(isCandidate
                ? {
                    OR: [
                      { sharedWithCandidate: true },
                      { reviewerId: user.id },
                    ],
                  }
                : {}),
            },
            orderBy: { submittedAt: "desc" },
          });

    // Blind scorecards (#172): INTERVIEWER only sees peer feedback on an interview
    // after submitting their own scorecard, preventing anchoring bias.
    const feedbacks =
      user.role === "INTERVIEWER"
        ? (() => {
            const submittedInterviewIds = new Set(
              rawFeedbacks.filter((f) => f.reviewerId === user.id).map((f) => f.interviewId),
            );
            return rawFeedbacks.filter(
              (f) => f.reviewerId === user.id || submittedInterviewIds.has(f.interviewId),
            );
          })()
        : rawFeedbacks;

    res.status(200).json({ interviews, availabilities, feedbacks });
  } catch (err) {
    handleRouteError(res, err, "interviews/list");
  }
});

// POST /api/interviews/availability — publish availability window & auto-slice TimeSlots
router.post(
  "/availability",
  requireAuth,
  requireRole(
    "RECRUITER",
    "HIRING_MANAGER",
    "INTERVIEWER",
    "COMPANY_ADMIN",
    "SUPER_ADMIN",
  ),
  async (req: Request, res: Response) => {
    const parsed = publishAvailabilitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid availability payload",
      });
      return;
    }

    const data = parsed.data;
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    if (!isSuperAdmin && !req.user!.organizationId) {
      res.status(403).json({
        error: "Organization membership is required to publish availability",
      });
      return;
    }

    const slicedSlots = sliceTimeWindow(
      data.windowStart,
      data.windowEnd,
      data.slotDurationMins,
    );

    if (slicedSlots.length === 0) {
      res.status(400).json({
        error: "Time window must fit at least one slot of the selected duration",
      });
      return;
    }

    try {
      const organizationId = isSuperAdmin
        ? await resolveOrganizationId(
            data.organizationId || req.user?.organizationId,
          )
        : req.user!.organizationId!;
      const interviewerId = await resolveActorId(req.user);

      if (!interviewerId) {
        res.status(401).json({ error: "Valid interviewer account required" });
        return;
      }

      const windowStartDate = buildScheduledAt(undefined, data.date, data.windowStart);
      if (!windowStartDate || windowStartDate.getTime() < Date.now()) {
        res.status(400).json({
          error: "Availability window start must be in the future",
        });
        return;
      }

      const existingSameDay = await prisma.interviewerAvailability.findMany({
        where: { interviewerId, date: data.date },
        select: { windowStart: true, windowEnd: true },
      });
      const hasOverlap = existingSameDay.some(
        (w) => data.windowStart < w.windowEnd && data.windowEnd > w.windowStart,
      );
      if (hasOverlap) {
        res.status(409).json({
          error: "This window overlaps with an existing availability window on the same date",
        });
        return;
      }

      const availability = await prisma.interviewerAvailability.create({
        data: {
          interviewerId,
          interviewerName: data.interviewerName.trim(),
          organizationId,
          roleTitle: data.roleTitle.trim(),
          roundType: data.roundType.trim(),
          date: data.date,
          windowStart: data.windowStart,
          windowEnd: data.windowEnd,
          slotDurationMins: data.slotDurationMins,
          format: data.format.trim(),
          slots: {
            create: slicedSlots,
          },
        },
        include: {
          organization: { select: { id: true, name: true } },
          interviewer: { select: { id: true, role: true } },
          slots: {
            orderBy: { startTime: "asc" },
          },
        },
      });

      res.status(201).json({ availability });
    } catch (err) {
      handleRouteError(res, err, "interviews/publish-availability");
    }
  },
);

// POST /api/interviews/book-slot — atomic slot booking + Interview creation
router.post("/book-slot", requireAuth, bookSlotRateLimiter, async (req: Request, res: Response) => {
  if (req.user!.role !== "CANDIDATE") {
    res.status(403).json({ error: "Only candidates can self-book interview slots" });
    return;
  }

  const parsed = bookSlotSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid book-slot payload",
    });
    return;
  }

  const data = parsed.data;
  const candidateName = (
    req.user?.fullName ||
    data.bookedByCandidateName ||
    data.candidateName ||
    "Candidate"
  ).trim();

  try {
    const candidateProfileId = await resolveCandidateProfileId(req.user!);

    const result = await prisma.$transaction(async (tx) => {
      const existingSlot = await tx.timeSlot.findUnique({
        where: { id: data.slotId },
        include: {
          availability: {
            include: {
              organization: { select: { name: true } },
            },
          },
        },
      });

      if (!existingSlot) {
        throw new SlotNotFoundError();
      }

      const avail = existingSlot.availability;
      if (!candidateProfileId) {
        throw new SlotNotFoundError();
      }

      // Serialize concurrent bookings per candidate so overlapping slots cannot both pass (F07).
      await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidateProfileId} FOR UPDATE`;

      // Booking must attach to an eligible (non-terminal) application, honoring explicit applicationId if provided (F04, F06).
      const bookedApplication = await tx.application.findFirst({
        where: {
          id: data.applicationId,
          candidateId: candidateProfileId,
          job: { organizationId: avail.organizationId },
          stage: { notIn: [...Array.from(TERMINAL_STAGES), "Rejected"] },
        },
        select: { id: true, stage: true },
        orderBy: { updatedAt: "desc" },
      });
      if (!bookedApplication) {
        throw new PastSlotError(
          "No active eligible application found for this organization",
        );
      }

      const scheduledAt = buildScheduledAt(
        undefined,
        avail.date,
        existingSlot.startTime,
      );
      if (!scheduledAt || scheduledAt.getTime() < Date.now()) {
        throw new PastSlotError();
      }

      if (existingSlot.status !== SlotStatus.AVAILABLE) {
        throw new SlotConflictError();
      }

      // A candidate could previously hold two overlapping interviews with
      // different organizations at the same time.
      const scheduledEnd = new Date(
        scheduledAt.getTime() + avail.slotDurationMins * 60_000,
      );
      const nearbyBookings = await tx.interview.findMany({
        where: {
          candidateId: candidateProfileId,
          status: {
            in: [InterviewStatus.SCHEDULED, InterviewStatus.PENDING_RESCHEDULE],
          },
          scheduledAt: {
            gte: new Date(scheduledAt.getTime() - 4 * 60 * 60_000),
            lte: scheduledEnd,
          },
        },
        select: { id: true, scheduledAt: true, durationMins: true },
      });
      const overlapsExisting = nearbyBookings.some((other) => {
        const otherEnd = new Date(
          other.scheduledAt.getTime() + other.durationMins * 60_000,
        );
        return scheduledAt < otherEnd && scheduledEnd > other.scheduledAt;
      });
      if (overlapsExisting) {
        throw new SlotConflictError(
          "You already have an interview booked during this time",
        );
      }

      const updated = await tx.timeSlot.updateMany({
        where: {
          id: existingSlot.id,
          status: SlotStatus.AVAILABLE,
        },
        data: {
          status: SlotStatus.BOOKED,
          bookedByCandidateId: candidateProfileId,
          bookedByCandidateName: candidateName,
        },
      });

      if (updated.count === 0) {
        throw new SlotConflictError();
      }

      const slot = await tx.timeSlot.findUniqueOrThrow({
        where: { id: existingSlot.id },
      });

      const interview = await tx.interview.create({
        data: {
          organizationId: avail.organizationId,
          candidateId: candidateProfileId,
          applicationId: bookedApplication.id,
          slotId: slot.id,
          title: `${avail.roundType} · ${avail.interviewerName}`,
          candidateName,
          company: avail.organization?.name || "Organization",
          role: avail.roleTitle,
          roundType: avail.roundType,
          scheduledAt,
          durationMins: avail.slotDurationMins,
          format: avail.format,
          meetingLink: "",
          panelMembers: [avail.interviewerName],
          status: InterviewStatus.SCHEDULED,
          notes: `Self-booked by ${candidateName} from ${avail.interviewerName}'s open availability.`,
        },
        include: {
          slot: { select: { id: true, availabilityId: true } },
        },
      });

      // Move the application into the interview pipeline via the shared transition
      // service so ApplicationStatusHistory is always recorded atomically (F05).
      const EARLY_STAGES = new Set(["Applied", "Under review", "Shortlisted"]);
      if (EARLY_STAGES.has(bookedApplication.stage)) {
        await applyApplicationStageTransition(tx, {
          applicationId: bookedApplication.id,
          toStage: "Interview",
          actorId: req.user?.id ?? null,
          actorEmail: req.user?.email ?? null,
          note: "Interview slot self-booked by candidate",
        });
      }

      return { interview, slot };
    });

    if (result.interview.organizationId) {
      void notifyOrgRoles(result.interview.organizationId, ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"], {
        category: "INTERVIEW",
        title: "Interview slot booked",
        detail: `${candidateName} booked ${result.interview.roundType}.`,
        to: "/employer/interviews",
      });
    }

    res.status(201).json(result);
  } catch (err) {
    if (err instanceof SlotNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof PastSlotError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof SlotConflictError) {
      res.status(409).json({ error: err.message });
      return;
    }
    handleRouteError(res, err, "interviews/book-slot");
  }
});

// POST /api/interviews — direct interview scheduling
router.post(
  "/",
  requireAuth,
  requireRole(
    "RECRUITER",
    "HIRING_MANAGER",
    "INTERVIEWER",
    "COMPANY_ADMIN",
    "SUPER_ADMIN",
  ),
  async (req: Request, res: Response) => {
    const parsed = createInterviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid interview payload",
      });
      return;
    }

    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    if (!isSuperAdmin && !req.user!.organizationId) {
      res.status(403).json({
        error: "Organization membership is required to schedule an interview",
      });
      return;
    }

    const data = parsed.data;

    try {
      let validApplicationId: string | null = null;
      let resolvedCandidateId: string | null = data.candidateId ?? null;
      if (data.applicationId) {
        const appRecord = await prisma.application.findUnique({
          where: { id: data.applicationId },
          include: { job: { select: { organizationId: true } } },
        });
        if (!appRecord) {
          res.status(404).json({ error: "Application not found" });
          return;
        }
        if (
          !isSuperAdmin &&
          appRecord.job.organizationId !== req.user!.organizationId
        ) {
          res.status(403).json({
            error: "You do not have permission to schedule for this application",
          });
          return;
        }
        validApplicationId = appRecord.id;
        resolvedCandidateId = appRecord.candidateId;
      }

      const scheduledAt = buildScheduledAt(
        data.scheduledAt,
        data.date,
        data.startTime,
      );
      if (!scheduledAt) {
        res.status(400).json({ error: "Valid scheduledAt or date/startTime is required" });
        return;
      }
      if (scheduledAt.getTime() < Date.now()) {
        res.status(400).json({ error: "Cannot schedule an interview in the past" });
        return;
      }

      const organizationId = isSuperAdmin
        ? await resolveOrganizationId(data.organizationId || req.user?.organizationId)
        : req.user!.organizationId!;

      // An employer could attach any candidate id (#63); the candidate must be
      // in this organization's pipeline.
      if (resolvedCandidateId) {
        const ownsCandidate = await prisma.application.findFirst({
          where: { candidateId: resolvedCandidateId, job: { organizationId } },
          select: { id: true },
        });
        if (!ownsCandidate) {
          res.status(403).json({
            error: "This candidate has no application in your organization",
          });
          return;
        }
      }

      // Direct scheduling skipped conflict detection entirely (#62).
      const requestedEnd = new Date(
        scheduledAt.getTime() + data.durationMins * 60_000,
      );
      const nearby = await prisma.interview.findMany({
        where: {
          organizationId,
          status: { in: [InterviewStatus.SCHEDULED, InterviewStatus.PENDING_RESCHEDULE] },
          scheduledAt: {
            gte: new Date(scheduledAt.getTime() - 4 * 60 * 60_000),
            lte: new Date(scheduledAt.getTime() + 4 * 60 * 60_000),
          },
        },
        select: {
          id: true,
          scheduledAt: true,
          durationMins: true,
          candidateId: true,
          panelMembers: true,
        },
      });
      const conflictsWith = nearby.find((other) => {
        const otherEnd = new Date(
          other.scheduledAt.getTime() + (other.durationMins || 45) * 60_000,
        );
        const overlaps =
          scheduledAt < otherEnd && requestedEnd > other.scheduledAt;
        if (!overlaps) return false;
        const sameCandidate =
          Boolean(resolvedCandidateId) && other.candidateId === resolvedCandidateId;
        const sharedPanel = other.panelMembers.some((member) =>
          data.panelMembers.includes(member),
        );
        return sameCandidate || sharedPanel;
      });
      if (conflictsWith) {
        res.status(409).json({
          error:
            "A conflicting interview already exists for this candidate or panel member at that time.",
          conflictId: conflictsWith.id,
        });
        return;
      }

      const companyName = isSuperAdmin
        ? (data.company?.trim() || "Organization")
        : (req.user!.organizationName || data.company?.trim() || "Organization");

      const interview = await prisma.interview.create({
        data: {
          // Never null: an organization-less interview was unreachable by every
          // employer through the authorization helper (#64).
          organizationId,
          applicationId: validApplicationId,
          candidateId: resolvedCandidateId,
          title: data.title.trim(),
          candidateName: data.candidateName.trim(),
          company: companyName,
          role: data.role.trim(),
          roundType: data.roundType.trim(),
          scheduledAt,
          durationMins: data.durationMins,
          format: data.format.trim(),
          meetingLink: data.meetingLink.trim(),
          panelMembers: data.panelMembers,
          status: InterviewStatus.SCHEDULED,
          notes: data.notes.trim(),
        },
        include: {
          slot: { select: { id: true, availabilityId: true } },
        },
      });

      if (resolvedCandidateId) {
        const profile = await prisma.candidateProfile.findUnique({
          where: { id: resolvedCandidateId }, select: { userId: true },
        });
        if (profile) await notifyUser(profile.userId, {
          category: "INTERVIEW", title: "Interview scheduled", detail: interview.title, to: "/candidate/interviews",
        });
      }
      res.status(201).json({ interview });
    } catch (err) {
      handleRouteError(res, err, "interviews/create");
    }
  },
);

// PATCH /api/interviews/:id/status — update status & release linked slot if Cancelled
router.patch("/:id/status", requireAuth, async (req: Request, res: Response) => {
  const parsed = updateStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid status payload",
    });
    return;
  }

  const mappedStatus = mapInterviewStatus(parsed.data.status);
  if (!mappedStatus) {
    res.status(400).json({
      error:
        "Status must be one of: Scheduled, Completed, Pending Reschedule, Cancelled",
    });
    return;
  }

  if (
    req.user!.role === "CANDIDATE" &&
    mappedStatus !== InterviewStatus.PENDING_RESCHEDULE
  ) {
    res.status(403).json({
      error: "Candidates may only request a reschedule",
    });
    return;
  }

  let parsedScheduledAt: Date | undefined;
  if (parsed.data.scheduledAt) {
    const dt = buildScheduledAt(parsed.data.scheduledAt);
    if (!dt) {
      res.status(400).json({ error: "Invalid scheduledAt timestamp" });
      return;
    }
    if (dt.getTime() < Date.now()) {
      res.status(400).json({ error: "Cannot reschedule an interview into the past" });
      return;
    }
    parsedScheduledAt = dt;
  }

  try {
    const existing = await prisma.interview.findUnique({
      where: { id: String(req.params.id) },
      select: {
        id: true,
        organizationId: true,
        status: true,
        candidateId: true,
        slotId: true,
        applicationId: true,
        candidateName: true,
        durationMins: true,
        slot: {
          select: {
            bookedByCandidateId: true,
            availability: { select: { organizationId: true } },
          },
        },
        application: {
          select: {
            candidate: { select: { userId: true } },
            job: { select: { organizationId: true } },
          },
        },
      },
    });

    if (!existing) {
      res.status(404).json({ error: "Interview not found" });
      return;
    }

    const authorized = await isAuthorizedForInterview(req.user!, existing);
    if (!authorized) {
      res.status(403).json({
        error: "You do not have permission to update this interview",
      });
      return;
    }

    // Completed/Cancelled interviews are terminal; rescheduling requests used
    // to be accepted on them, rewriting history (#60).
    const TERMINAL: InterviewStatus[] = [
      InterviewStatus.COMPLETED,
      InterviewStatus.CANCELLED,
    ];
    if (TERMINAL.includes(existing.status) && mappedStatus !== existing.status) {
      res.status(400).json({
        error: `This interview is already ${existing.status.toLowerCase()} and cannot be changed.`,
      });
      return;
    }

    // Re-check conflicts when a new time is proposed; a reschedule used to
    // skip the overlap check that direct scheduling performs.
    const proposal = parsedScheduledAt;
    if (proposal && existing.candidateId) {
      const proposalEnd = new Date(
        proposal.getTime() + Math.max(15, existing.durationMins || 45) * 60_000,
      );
      const others = await prisma.interview.findMany({
        where: {
          id: { not: existing.id },
          candidateId: existing.candidateId,
          status: {
            in: [InterviewStatus.SCHEDULED, InterviewStatus.PENDING_RESCHEDULE],
          },
          scheduledAt: {
            gte: new Date(proposal.getTime() - 4 * 60 * 60_000),
            lte: proposalEnd,
          },
        },
        select: { id: true, scheduledAt: true, durationMins: true },
      });
      const clash = others.find((other) => {
        const otherEnd = new Date(
          other.scheduledAt.getTime() + other.durationMins * 60_000,
        );
        return proposal < otherEnd && proposalEnd > other.scheduledAt;
      });
      if (clash) {
        res.status(409).json({
          error: "The candidate already has an interview at that time",
          conflictId: clash.id,
        });
        return;
      }
    }

    const interview = await prisma.$transaction(async (tx) => {
      const isCancelling = mappedStatus === InterviewStatus.CANCELLED;
      // Moving the interview to a new time releases the slot it held; the old
      // code kept it booked forever.
      const isRescheduling = Boolean(parsedScheduledAt && existing.slotId);
      const shouldFreeSlot = isCancelling || isRescheduling;
      const previousSlotId = existing.slotId;
      const updated = await tx.interview.update({
        where: { id: existing.id },
        data: {
          status: mappedStatus,
          ...(parsedScheduledAt ? { scheduledAt: parsedScheduledAt } : {}),
          ...(parsed.data.notes !== undefined
            ? { notes: parsed.data.notes.trim() }
            : {}),
          // Detach the slot before freeing it, so a released slot can never be
          // re-booked while a cancelled interview still points at it (#59).
          ...(shouldFreeSlot ? { slotId: null } : {}),
        },
        include: {
          slot: { select: { id: true, availabilityId: true } },
        },
      });

      if (shouldFreeSlot && previousSlotId) {
        await tx.timeSlot.update({
          where: { id: previousSlotId },
          data: {
            status: SlotStatus.AVAILABLE,
            bookedByCandidateId: null,
            bookedByCandidateName: null,
          },
        });
      }

      return updated;
    });

    // Cross-portal reschedule / cancellation notifications (#166)
    if (mappedStatus === InterviewStatus.PENDING_RESCHEDULE && interview.organizationId) {
      void notifyOrgRoles(interview.organizationId, ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"], {
        category: "INTERVIEW",
        title: `Reschedule requested: ${interview.candidateName}`,
        detail: `${interview.roundType} (${interview.role}) — please confirm a new time slot.`,
        to: "/employer/interviews",
      });
    } else if (
      (mappedStatus === InterviewStatus.CANCELLED || Boolean(parsedScheduledAt)) &&
      interview.candidateId &&
      req.user!.role !== "CANDIDATE"
    ) {
      const candUser = await prisma.candidateProfile.findUnique({
        where: { id: interview.candidateId },
        select: { userId: true },
      });
      if (candUser?.userId) {
        void notifyUser(candUser.userId, {
          organizationId: interview.organizationId,
          category: "INTERVIEW",
          title:
            mappedStatus === InterviewStatus.CANCELLED
              ? `Interview cancelled · ${interview.company}`
              : `Interview rescheduled · ${interview.company}`,
          detail: `${interview.roundType} (${interview.role})`,
          to: "/candidate/interviews",
        });
      }
    }

    res.status(200).json({ interview });
  } catch (err) {
    handleRouteError(res, err, "interviews/update-status");
  }
});

// POST /api/interviews/:id/feedback — submit InterviewFeedback
router.post("/:id/feedback", requireAuth, async (req: Request, res: Response) => {
  if (req.user!.role === "CANDIDATE") {
    res.status(403).json({ error: "Only interviewers or employers can submit interview scorecards" });
    return;
  }

  const parsed = submitFeedbackSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid feedback payload",
    });
    return;
  }

  const data = parsed.data;
  const rec = mapRecommendation(data.recommendation);
  if (!rec.valid) {
    res.status(400).json({
      error: "Recommendation must be one of STRONG_HIRE, HIRE, HOLD, or NO_HIRE",
    });
    return;
  }

  const technicalScore = data.technical ?? data.technicalScore ?? null;
  const problemSolvingScore = data.problemSolving ?? data.problemSolvingScore ?? null;
  const communicationScore = data.communication ?? data.communicationScore ?? null;
  const cultureScore = data.culture ?? data.cultureFit ?? data.cultureScore ?? null;

  if (
    technicalScore === null &&
    problemSolvingScore === null &&
    communicationScore === null &&
    cultureScore === null &&
    !rec.value &&
    !data.summary.trim()
  ) {
    res.status(400).json({ error: "Provide at least one rating, recommendation, or summary" });
    return;
  }

  try {
    const existing = await prisma.interview.findUnique({
      where: { id: String(req.params.id) },
      select: {
        id: true,
        organizationId: true,
        candidateId: true,
        status: true,
        slotId: true,
        applicationId: true,
        candidateName: true,
        durationMins: true,
        slot: {
          select: {
            bookedByCandidateId: true,
            availability: { select: { organizationId: true } },
          },
        },
        application: {
          select: {
            candidate: { select: { userId: true } },
            job: { select: { organizationId: true } },
          },
        },
      },
    });

    if (!existing) {
      res.status(404).json({ error: "Interview not found" });
      return;
    }

    if (existing.status === InterviewStatus.CANCELLED) {
      res.status(400).json({
        error: "Cannot submit feedback for a cancelled interview",
      });
      return;
    }

    const authorized = await isAuthorizedForInterview(req.user!, existing);
    if (!authorized) {
      res.status(403).json({
        error: "You do not have permission to submit feedback for this interview",
      });
      return;
    }

    const reviewerId = req.user!.id;
    const reviewerName = req.user!.fullName;
    const reviewerRole = req.user!.role;

    const duplicate = await prisma.interviewFeedback.findUnique({
      where: { interviewId_reviewerId: { interviewId: existing.id, reviewerId } },
      select: { id: true },
    });
    if (duplicate) {
      res.status(409).json({
        error: "You have already submitted feedback for this interview",
      });
      return;
    }

    const feedback = await prisma.$transaction(async (tx) => {
      const created = await tx.interviewFeedback.create({
        data: {
          interviewId: existing.id,
          reviewerId,
          reviewerName,
          reviewerRole,
          technicalScore,
          problemSolvingScore,
          communicationScore,
          cultureScore,
          recommendation: rec.value,
          strengths: data.strengths.trim(),
          concerns: data.concerns.trim(),
          summary: data.summary.trim(),
          sharedWithCandidate: data.sharedWithCandidate,
        },
      });

      // One panelist's scorecard no longer completes the whole interview (#61).
      // Completion is an explicit PATCH after the panel has submitted.
      return created;
    });

    res.status(201).json({ feedback });
  } catch (err) {
    handleRouteError(res, err, "interviews/submit-feedback");
  }
});

// PATCH /api/interviews/:id/feedback/:feedbackId — share or unshare a
// scorecard with the candidate. There was no way back once submitted (#70).
router.patch(
  "/:id/feedback/:feedbackId",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "INTERVIEWER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req: Request, res: Response) => {
    const parsed = z
      .object({ sharedWithCandidate: z.boolean() })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "sharedWithCandidate boolean is required" });
      return;
    }

    try {
      const feedback = await prisma.interviewFeedback.findUnique({
        where: { id: String(req.params.feedbackId) },
        include: {
          interview: {
            select: {
              id: true,
              organizationId: true,
              slot: { select: { availability: { select: { organizationId: true } } } },
              application: { select: { job: { select: { organizationId: true } } } },
            },
          },
        },
      });

      if (!feedback || feedback.interviewId !== String(req.params.id)) {
        res.status(404).json({ error: "Feedback not found" });
        return;
      }

      const interviewOrgId =
        feedback.interview.organizationId ??
        feedback.interview.slot?.availability?.organizationId ??
        feedback.interview.application?.job?.organizationId ??
        null;

      const isAuthor =
        feedback.reviewerId === req.user!.id &&
        feedback.interviewId === String(req.params.id);
      const isOrgAdmin =
        req.user!.role === "SUPER_ADMIN" ||
        (interviewOrgId != null && interviewOrgId === req.user!.organizationId);

      if (!isAuthor && !isOrgAdmin) {
        res.status(403).json({ error: "You do not have permission to change this feedback" });
        return;
      }

      const updated = await prisma.interviewFeedback.update({
        where: { id: feedback.id },
        data: { sharedWithCandidate: parsed.data.sharedWithCandidate },
      });

      if (parsed.data.sharedWithCandidate && !feedback.sharedWithCandidate) {
        const interviewRow = await prisma.interview.findUnique({
          where: { id: feedback.interviewId },
          select: {
            roundType: true,
            company: true,
            candidate: { select: { userId: true } },
          },
        });
        if (interviewRow?.candidate?.userId) {
          void notifyUser(interviewRow.candidate.userId, {
            organizationId: interviewOrgId,
            category: "INTERVIEW",
            title: `Interview feedback shared · ${interviewRow.company}`,
            detail: `Feedback for your ${interviewRow.roundType} interview is now available.`,
            to: "/candidate/interviews",
          });
        }
      }

      res.status(200).json({ feedback: updated });
    } catch (err) {
      handleRouteError(res, err, "interviews/update-feedback-visibility");
    }
  },
);

// GET /api/interviews/:id/ics — Download calendar invite (.ics) with 1h reminder (#167)
router.get("/:id/ics", requireAuth, async (req: Request, res: Response) => {
  try {
    const interview = await prisma.interview.findUnique({
      where: { id: String(req.params.id) },
      include: {
        candidate: { select: { userId: true } },
        slot: { select: { availability: { select: { organizationId: true } } } },
        application: { select: { job: { select: { organizationId: true } } } },
      },
    });
    if (!interview) {
      res.status(404).json({ error: "Interview not found" });
      return;
    }
    const orgId =
      interview.organizationId ??
      interview.slot?.availability?.organizationId ??
      interview.application?.job?.organizationId ??
      null;
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const isCandidate = req.user!.role === "CANDIDATE" && interview.candidate?.userId === req.user!.id;
    const isOrgUser = EMPLOYER_ROLES.has(req.user!.role) && orgId != null && orgId === req.user!.organizationId;
    if (!isSuperAdmin && !isCandidate && !isOrgUser) {
      res.status(403).json({ error: "You do not have permission to download this invite" });
      return;
    }
    const ics = generateInterviewIcs({
      uid: interview.id,
      title: `${interview.roundType}: ${interview.role} (${interview.company})`,
      description: [
        `Candidate: ${interview.candidateName}`,
        `Format: ${interview.format}`,
        interview.meetingLink ? `Meeting link: ${interview.meetingLink}` : "",
        !isCandidate && interview.notes ? `Notes: ${interview.notes}` : "",
      ].filter(Boolean).join("\n"),
      location: interview.meetingLink || interview.format,
      start: interview.scheduledAt,
      durationMins: interview.durationMins,
      organizerName: interview.company,
    });
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="interview-${interview.id}.ics"`);
    res.status(200).send(ics);
  } catch (err) {
    handleRouteError(res, err, "interviews/ics");
  }
});

// POST /api/interviews/:id/accommodation — Candidate accessibility/accommodation request (#261)
router.post("/:id/accommodation", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 600) : "";
  if (!note) {
    res.status(400).json({ error: "Please describe the accommodation you need" });
    return;
  }
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    const interview = await prisma.interview.findUnique({
      where: { id: String(req.params.id) },
      select: {
        id: true,
        candidateId: true,
        candidateName: true,
        organizationId: true,
        roundType: true,
        role: true,
        notes: true,
      },
    });
    if (!interview) {
      res.status(404).json({ error: "Interview not found" });
      return;
    }
    if (!candidateId || interview.candidateId !== candidateId) {
      res.status(403).json({ error: "You do not have permission to update this interview" });
      return;
    }
    const stamp = `[Accommodation Request ${new Date().toISOString().slice(0, 10)}]: ${note}`;
    const updatedNotes = interview.notes ? `${interview.notes}\n${stamp}` : stamp;
    await prisma.interview.update({
      where: { id: interview.id },
      data: { notes: updatedNotes },
    });
    if (interview.organizationId) {
      void notifyOrgRoles(interview.organizationId, ["COMPANY_ADMIN", "RECRUITER", "HIRING_MANAGER"], {
        category: "INTERVIEW",
        title: `Accommodation requested: ${interview.candidateName}`,
        detail: `${interview.roundType} (${interview.role}) — ${note.slice(0, 140)}`,
        to: "/employer/interviews",
      });
    }
    res.status(200).json({ ok: true, message: "Accommodation request sent to the hiring team." });
  } catch (err) {
    handleRouteError(res, err, "interviews/accommodation");
  }
});

export default router;
