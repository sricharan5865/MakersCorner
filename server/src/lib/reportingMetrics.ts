// Engineering — Data & reporting helpers (MC-283, MC-285, MC-286, MC-287, MC-289, MC-290).

// ---------------------------------------------------------------------------
// MC-283: Distinguish upcoming, completed, and cancelled interviews
// ---------------------------------------------------------------------------

export interface InterviewStatusRecord {
  id: string;
  status: string;
  scheduledAt?: string | Date | null;
}

export interface InterviewCountBreakdown {
  upcoming: number;
  completed: number;
  cancelled: number;
  totalHistory: number;
}

export function categorizeInterviewCounts(
  interviews: InterviewStatusRecord[],
  now: Date = new Date(),
): InterviewCountBreakdown {
  let upcoming = 0;
  let completed = 0;
  let cancelled = 0;
  const nowMs = now.getTime();

  for (const item of interviews) {
    const normalized = item.status.trim().toUpperCase();
    if (normalized === "CANCELLED" || normalized === "CANCELED") {
      cancelled += 1;
      continue;
    }
    if (normalized === "COMPLETED" || normalized === "DONE") {
      completed += 1;
      continue;
    }
    const scheduledMs = item.scheduledAt ? new Date(item.scheduledAt).getTime() : NaN;
    if (Number.isFinite(scheduledMs) && scheduledMs < nowMs) {
      completed += 1;
    } else {
      upcoming += 1;
    }
  }

  return {
    upcoming,
    completed,
    cancelled,
    totalHistory: interviews.length,
  };
}

// ---------------------------------------------------------------------------
// MC-285: Cap Today lists at 25 items and report remaining count
// ---------------------------------------------------------------------------

export interface CappedListResult<T> {
  visible: T[];
  total: number;
  visibleCount: number;
  remainingCount: number;
  truncated: boolean;
  limit: number;
}

export function capTodayList<T>(items: T[], limit = 25): CappedListResult<T> {
  const safeLimit = Math.max(1, Math.floor(limit));
  const visible = items.slice(0, safeLimit);
  const remainingCount = Math.max(0, items.length - visible.length);
  return {
    visible,
    total: items.length,
    visibleCount: visible.length,
    remainingCount,
    truncated: remainingCount > 0,
    limit: safeLimit,
  };
}

// ---------------------------------------------------------------------------
// MC-286: Report drill-downs reuse exact date, scope, and stage filters
// ---------------------------------------------------------------------------

export interface ReportFilterSpec {
  dateFrom?: string | null;
  dateTo?: string | null;
  organizationId?: string | null;
  stage?: string | null;
}

export interface DrillDownRecord {
  id: string;
  organizationId: string;
  stage: string;
  createdAt: string | Date;
}

export function buildDrillDownFilterParams(spec: ReportFilterSpec): URLSearchParams {
  const params = new URLSearchParams();
  if (spec.dateFrom) params.set("dateFrom", spec.dateFrom);
  if (spec.dateTo) params.set("dateTo", spec.dateTo);
  if (spec.organizationId) params.set("organizationId", spec.organizationId);
  if (spec.stage) params.set("stage", spec.stage);
  return params;
}

export function filterRecordsForDrillDown<T extends DrillDownRecord>(
  records: T[],
  spec: ReportFilterSpec,
): T[] {
  const fromMs = spec.dateFrom ? Date.parse(spec.dateFrom) : NaN;
  const toMs = spec.dateTo ? Date.parse(spec.dateTo) : NaN;
  const targetStage = spec.stage?.trim().toLowerCase() || null;

  return records.filter((rec) => {
    if (spec.organizationId && rec.organizationId !== spec.organizationId) return false;
    if (targetStage && rec.stage.trim().toLowerCase() !== targetStage) return false;
    const ts = new Date(rec.createdAt).getTime();
    if (Number.isFinite(fromMs) && ts < fromMs) return false;
    if (Number.isFinite(toMs) && ts > toMs) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// MC-287: Cohort-based stage conversion excluding immature recent applicants
// ---------------------------------------------------------------------------

export interface CohortApplicant {
  id: string;
  enteredAt: string | Date;
  stage: string;
}

export interface CohortConversionReport {
  cohortWindowDays: number;
  targetStage: string;
  matureCount: number;
  immatureExcludedCount: number;
  convertedCount: number;
  conversionRatePct: number;
}

export function computeCohortStageConversion(
  applicants: CohortApplicant[],
  options: {
    cohortWindowDays: number;
    targetStage: string;
    asOf?: Date;
  },
): CohortConversionReport {
  const asOfMs = (options.asOf ?? new Date()).getTime();
  const windowMs = Math.max(1, options.cohortWindowDays) * 86_400_000;
  const target = options.targetStage.trim().toLowerCase();

  let matureCount = 0;
  let immatureExcludedCount = 0;
  let convertedCount = 0;

  for (const app of applicants) {
    const enteredMs = new Date(app.enteredAt).getTime();
    if (asOfMs - enteredMs < windowMs) {
      immatureExcludedCount += 1;
      continue;
    }
    matureCount += 1;
    if (app.stage.trim().toLowerCase() === target) {
      convertedCount += 1;
    }
  }

  const conversionRatePct =
    matureCount > 0 ? Number(((convertedCount / matureCount) * 100).toFixed(1)) : 0;

  return {
    cohortWindowDays: options.cohortWindowDays,
    targetStage: options.targetStage,
    matureCount,
    immatureExcludedCount,
    convertedCount,
    conversionRatePct,
  };
}

// ---------------------------------------------------------------------------
// MC-289: Count unique applicants with multiple active applications
// ---------------------------------------------------------------------------

export interface ActiveApplicationRow {
  applicationId: string;
  applicantId: string;
  active: boolean;
}

export interface MultiApplicationApplicantStats {
  uniqueApplicants: number;
  totalActiveApplications: number;
  applicantsWithMultipleActive: number;
  multiApplicationApplicantIds: string[];
}

export function computeMultiApplicationStats(
  rows: ActiveApplicationRow[],
): MultiApplicationApplicantStats {
  const countsByApplicant = new Map<string, number>();
  let totalActiveApplications = 0;

  for (const row of rows) {
    if (!row.active) continue;
    totalActiveApplications += 1;
    countsByApplicant.set(row.applicantId, (countsByApplicant.get(row.applicantId) ?? 0) + 1);
  }

  const multiApplicationApplicantIds: string[] = [];
  for (const [applicantId, count] of countsByApplicant.entries()) {
    if (count > 1) multiApplicationApplicantIds.push(applicantId);
  }

  return {
    uniqueApplicants: countsByApplicant.size,
    totalActiveApplications,
    applicantsWithMultipleActive: multiApplicationApplicantIds.length,
    multiApplicationApplicantIds,
  };
}

// ---------------------------------------------------------------------------
// MC-290: Reconcile changes between two weekly pipeline snapshots
// ---------------------------------------------------------------------------

export interface PipelineReconciliationInput {
  openingCount: number;
  entries: number;
  exits: number;
  closingCount: number;
  breakdown?: {
    newApplications?: number;
    reopened?: number;
    hired?: number;
    rejected?: number;
    withdrawn?: number;
  };
}

export interface PipelineReconciliationResult {
  openingCount: number;
  entries: number;
  exits: number;
  expectedClosingCount: number;
  closingCount: number;
  discrepancy: number;
  isBalanced: boolean;
}

export function reconcilePipelineSnapshots(
  input: PipelineReconciliationInput,
): PipelineReconciliationResult {
  const expectedClosingCount = input.openingCount + input.entries - input.exits;
  const discrepancy = input.closingCount - expectedClosingCount;
  return {
    openingCount: input.openingCount,
    entries: input.entries,
    exits: input.exits,
    expectedClosingCount,
    closingCount: input.closingCount,
    discrepancy,
    isBalanced: discrepancy === 0,
  };
}
