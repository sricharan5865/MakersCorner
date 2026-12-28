import type { Prisma } from "@prisma/client";
import prisma from "./prisma";

/**
 * Splits a search query on commas/whitespace, lowercases, and deduplicates terms.
 * Matches frontend `src/lib/searchTerms.ts` so API and UI tokenization stay aligned.
 */
export function parseJobSearchTerms(input: string): string[] {
  const parts = input
    .toLowerCase()
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

export function normalizeWorkModeBase(raw: string): string {
  return (raw || "")
    .split(" · ")[0]
    .split("·")[0]
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "");
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/**
 * Finds Job IDs where any element in `skills` contains `term` (case-insensitive substring).
 * Prisma's `skills: { hasSome }` checks exact array-element equality only.
 */
export async function findJobIdsMatchingSkillTerm(term: string): Promise<string[]> {
  if (!term) return [];
  const pattern = `%${escapeLikePattern(term)}%`;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Job"
    WHERE EXISTS (
      SELECT 1 FROM unnest(skills) AS s
      WHERE s ILIKE ${pattern} ESCAPE '\\'
    )
    LIMIT 500
  `;
  return rows.map((r) => r.id);
}

/**
 * Builds Prisma AND clauses so every term matches at least one searchable job field
 * (title, description, department, location, workMode, organization name, or skill substring).
 */
export async function buildJobSearchAndConditions(
  terms: string[],
): Promise<Prisma.JobWhereInput[]> {
  if (terms.length === 0) return [];
  const skillIdLists = await Promise.all(
    terms.map((term) => findJobIdsMatchingSkillTerm(term)),
  );
  return terms.map((term, idx) => {
    const skillIds = skillIdLists[idx];
    return {
      OR: [
        { title: { contains: term, mode: "insensitive" as const } },
        { description: { contains: term, mode: "insensitive" as const } },
        { department: { contains: term, mode: "insensitive" as const } },
        { location: { contains: term, mode: "insensitive" as const } },
        { workMode: { contains: term, mode: "insensitive" as const } },
        { organization: { name: { contains: term, mode: "insensitive" as const } } },
        ...(skillIds.length > 0 ? [{ id: { in: skillIds } }] : []),
      ],
    };
  });
}

/**
 * Matches a work-mode filter against both clean values ("Hybrid") and legacy combined
 * values ("Hybrid · Full-time"), normalizing "On-site" vs "Onsite".
 */
export function buildWorkModeWhere(rawWorkMode: string): Prisma.JobWhereInput {
  const trimmed = rawWorkMode.trim();
  const base = normalizeWorkModeBase(trimmed);
  const candidates =
    base === "onsite"
      ? ["On-site", "Onsite", "On site"]
      : [trimmed.split("·")[0].trim()];

  return {
    OR: candidates.flatMap((mode) => [
      { workMode: { equals: mode, mode: "insensitive" as const } },
      { workMode: { startsWith: `${mode} ·`, mode: "insensitive" as const } },
      { workMode: { startsWith: `${mode}·`, mode: "insensitive" as const } },
    ]),
  };
}
