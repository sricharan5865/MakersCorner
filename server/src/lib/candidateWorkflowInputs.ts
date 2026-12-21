import { z } from "zod";

export const marketplaceFilters = [
  "Remote", "Hybrid", "On-site", "0–10 LPA", "10–20 LPA", "20+ LPA",
  "Today", "Last 3 days", "Last week", "Full-time", "Contract", "Internship",
] as const;

export const savedSearchInput = z.object({
  name: z.string().trim().min(1).max(100),
  query: z.string().trim().max(150).default(""),
  location: z.string().trim().max(100).default(""),
  filters: z.array(z.enum(marketplaceFilters)).max(marketplaceFilters.length)
    .transform((values) => [...new Set(values)]).default([]),
  sort: z.enum(["match", "recent", "salary"]).default("match"),
});

export const externalStage = z.enum(["Applied", "Screening", "Interview", "Offer", "Rejected"]);
export const externalApplicationInput = z.object({
  company: z.string().trim().min(1).max(160),
  role: z.string().trim().min(1).max(160),
  url: z.string().trim().max(2000).default("").refine((value) => {
    if (!value) return true;
    try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
  }, "Enter a valid http or https URL"),
  stage: externalStage.default("Applied"),
  appliedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
});

export const checkInFields = ["interest", "noticePeriodDays", "expectedCtc"] as const;
export const checkInRequestInput = z.object({
  requestedFields: z.array(z.enum(checkInFields)).min(1).max(checkInFields.length)
    .transform((values) => [...new Set(values)]),
  requestMessage: z.string().trim().max(1000).default(""),
});
export const checkInResponseInput = z.object({
  interest: z.enum(["Interested", "Not interested", "Need details"]).optional(),
  noticePeriodDays: z.number().int().min(0).max(730).optional(),
  expectedCtc: z.string().trim().min(1).max(100).optional(),
});

export function checkInResponseMatches(
  requestedFields: string[],
  response: z.infer<typeof checkInResponseInput>,
): boolean {
  const keys = Object.keys(response);
  return requestedFields.every((field) => keys.includes(field)) &&
    keys.every((field) => requestedFields.includes(field));
}
