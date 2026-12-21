import { z } from "zod";

export const careerPlanInput = z.object({
  targetRole: z.string().trim().min(1).max(160),
  targetDate: z.union([z.string().date(), z.literal("")]).default(""),
  milestones: z.array(z.object({
    id: z.string().min(1).max(80),
    title: z.string().trim().min(1).max(200),
    done: z.boolean(),
    dueDate: z.union([z.string().date(), z.literal("")]).default(""),
  })).min(1).max(100).refine((items) => new Set(items.map((item) => item.id)).size === items.length, "Milestone IDs must be unique"),
});
