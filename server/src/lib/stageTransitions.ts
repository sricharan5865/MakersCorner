import type { Prisma } from "@prisma/client";
import { isPermittedTerminalTransition } from "./stages";

export const HIRED_STAGES: ReadonlySet<string> = new Set(["Hired", "Joined"]);

export class NoOpeningsError extends Error {
  constructor() {
    super("This job has no remaining openings. Increase openings before hiring another candidate.");
    this.name = "NoOpeningsError";
  }
}

export class StageTransitionError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "StageTransitionError";
    this.statusCode = statusCode;
  }
}

/**
 * Pure opening-count delta helper:
 * - Returns -1 when moving into a hired stage (consume 1 opening).
 * - Returns +1 when moving out of a hired stage (release 1 opening).
 * - Returns 0 otherwise.
 */
export function computeOpeningDelta(fromStage: string, toStage: string): -1 | 0 | 1 {
  const wasHired = HIRED_STAGES.has(fromStage);
  const isHired = HIRED_STAGES.has(toStage);
  if (!wasHired && isHired) return -1;
  if (wasHired && !isHired) return 1;
  return 0;
}

export interface StageTransitionInput {
  applicationId: string;
  toStage: string;
  actorId: string | null;
  actorEmail?: string | null;
  note?: string;
  reason?: string;
  offerId?: string;
  allowTerminalExit?: boolean;
  /** When false, skips opening-count adjustment (e.g. caller handles it explicitly). */
  adjustOpenings?: boolean;
}

/**
 * Transaction-aware application stage transition shared by applications.ts and offers.ts.
 * Locks the Application row (and Job row when seats change), enforces TERMINAL_STAGES,
 * updates opening counts, and writes ApplicationStatusHistory atomically.
 */
export async function applyApplicationStageTransition(
  tx: Prisma.TransactionClient,
  input: StageTransitionInput,
) {
  await tx.$queryRaw`SELECT id FROM "Application" WHERE id = ${input.applicationId} FOR UPDATE`;
  const lockedApp = await tx.application.findUnique({
    where: { id: input.applicationId },
  });
  if (!lockedApp) {
    throw new StageTransitionError("Application not found", 404);
  }

  const fromStage = lockedApp.stage;
  if (fromStage === input.toStage) {
    return { application: lockedApp, fromStage, changed: false, openingDelta: 0 as const };
  }

  if (!input.allowTerminalExit && !isPermittedTerminalTransition(fromStage, input.toStage)) {
    throw new StageTransitionError(
      `Cannot move application out of terminal stage "${fromStage}"`,
      400,
    );
  }

  const updated = await tx.application.update({
    where: { id: input.applicationId },
    data: { stage: input.toStage },
  });

  await tx.applicationStatusHistory.create({
    data: {
      applicationId: input.applicationId,
      fromStage,
      toStage: input.toStage,
      actorId: input.actorId,
      note: (input.note ?? "").slice(0, 500),
    },
  });

  const referralStatus = ({
    Interview: "INTERVIEWING", Hired: "HIRED", Joined: "HIRED",
    Rejected: "REJECTED", Withdrawn: "REJECTED",
  } as Record<string, string>)[input.toStage];
  if (referralStatus) {
    await tx.referral.updateMany({
      where: { applicationId: input.applicationId, status: { not: "PAID" } },
      data: { status: referralStatus },
    });
  }

  const openingDelta =
    input.adjustOpenings === false ? (0 as const) : computeOpeningDelta(fromStage, input.toStage);

  if (openingDelta !== 0) {
    await tx.$queryRaw`SELECT id FROM "Job" WHERE id = ${lockedApp.jobId} FOR UPDATE`;
    const job = await tx.job.findUnique({
      where: { id: lockedApp.jobId },
      select: { openings: true, title: true, autoClosed: true },
    });
    if (job) {
      if (openingDelta === -1 && job.openings <= 0) {
        throw new NoOpeningsError();
      }
      const openings = job.openings + openingDelta;
      await tx.job.update({
        where: { id: lockedApp.jobId },
        data: {
          openings,
          ...(openingDelta === -1 && openings === 0
            ? { status: "CLOSED", autoClosed: true }
            : openingDelta === 1 && job.openings === 0 && job.autoClosed
              ? { status: "ACTIVE", autoClosed: false }
              : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: input.actorId,
          action: "JOB_OPENINGS_UPDATED",
          targetType: "Job",
          targetId: lockedApp.jobId,
          metadata: {
            title: job.title,
            openings,
            reason:
              input.reason ??
              (openingDelta === -1 ? "CANDIDATE_HIRED" : "HIRE_REVERTED"),
            applicationId: input.applicationId,
            ...(input.offerId ? { offerId: input.offerId } : {}),
            actorEmail: input.actorEmail ?? null,
          },
        },
      });
    }
  }

  return { application: updated, fromStage, changed: true, openingDelta };
}
