import { z } from "zod";

export const hiringPlanInput = z.object({
  targetHires: z.number().int().min(1).max(10000),
  targetDate: z.string().date(),
  weeklyCapacity: z.number().int().min(1).max(10000),
  interviewToHire: z.number().min(1).max(100),
  sourcingCost: z.number().int().min(0).max(2000000000),
  assessmentCost: z.number().int().min(0).max(2000000000),
  agencyCost: z.number().int().min(0).max(2000000000),
  otherCost: z.number().int().min(0).max(2000000000),
});

export function calculateHiringPlan(
  plan: z.infer<typeof hiringPlanInput>, hires: number, today = new Date(),
) {
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const end = Date.parse(`${plan.targetDate}T00:00:00Z`);
  const days = Math.max(0, Math.floor((end - start) / 86400000));
  const requiredInterviews = Math.ceil(plan.targetHires / (plan.interviewToHire / 100));
  const availableInterviews = Math.floor(plan.weeklyCapacity * days / 7);
  const recordedCost = plan.sourcingCost + plan.assessmentCost + plan.agencyCost + plan.otherCost;
  return {
    days, requiredInterviews, availableInterviews, recordedCost, hires,
    feasible: end >= start && availableInterviews >= requiredInterviews,
    costPerHire: hires > 0 ? Math.round(recordedCost / hires) : null,
  };
}
