import { Prisma } from "@prisma/client";
import type { BoolAst, CompiledKeywordQuery } from "./candidateSearchQuery";
import { parseBooleanAst } from "./candidateSearchQuery";
import { isCandidateDiscoverableToOrg } from "./privacy";

const BOOLEAN_OPERATORS = new Set(["AND", "OR", "NOT"]);
const UG_NONE_PG_REGEX = "\\m(b\\.?tech|b\\.?e|b\\.?sc|b\\.?com|bachelor|ug)\\M";
const PG_NONE_PG_REGEX = "\\m(m\\.?tech|m\\.?e|m\\.?sc|mba|mca|master|pg)\\M";

const LOCATION_AREAS: Record<string, string[]> = {
  "delhi ncr": ["delhi", "noida", "gurugram", "ghaziabad", "faridabad"],
  "mumbai metro": ["mumbai", "thane", "navi mumbai"],
};

function escapePgRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeLocationText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\bbangalore\b/g, "bengaluru")
    .replace(/\bbombay\b/g, "mumbai")
    .replace(/\bmadras\b/g, "chennai")
    .replace(/\bgurgaon\b/g, "gurugram");
}

export function sqlLiteralTerm(haystack: Prisma.Sql, term: string): Prisma.Sql {
  const lower = term.toLowerCase();
  if (BOOLEAN_OPERATORS.has(lower.toUpperCase())) {
    const pattern = `(^|[^[:alnum:]])${escapePgRegex(lower)}($|[^[:alnum:]])`;
    return Prisma.sql`(${haystack} ~* ${pattern})`;
  }
  return Prisma.sql`strpos(${haystack}, ${lower}) > 0`;
}

export function sqlExactSkillTerm(haystack: Prisma.Sql, term: string): Prisma.Sql {
  const lower = term.trim().toLowerCase();
  if (!lower) return Prisma.sql`true`;
  const pattern = `(^|[^[:alnum:]#+.])` + escapePgRegex(lower) + `($|[^[:alnum:]#+.])`;
  return Prisma.sql`(${haystack} ~* ${pattern})`;
}

export type CandidateSearchSort = "relevance" | "active" | "modified";

export interface CandidateSearchCursor {
  sortBy: CandidateSearchSort;
  updatedAt: string;
  createdAt?: string;
  score?: number;
  id: string;
}

export function encodeSearchCursor(cursor: CandidateSearchCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeSearchCursor(raw: string | undefined): CandidateSearchCursor | null {
  if (!raw || raw.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<CandidateSearchCursor>;
    if (!parsed || typeof parsed.id !== "string" || !parsed.id) return null;
    if (typeof parsed.updatedAt !== "string" || Number.isNaN(Date.parse(parsed.updatedAt))) return null;
    const sortBy: CandidateSearchSort =
      parsed.sortBy === "active" || parsed.sortBy === "modified" ? parsed.sortBy : "relevance";
    return {
      sortBy,
      updatedAt: parsed.updatedAt,
      createdAt:
        typeof parsed.createdAt === "string" && !Number.isNaN(Date.parse(parsed.createdAt))
          ? parsed.createdAt
          : undefined,
      score: typeof parsed.score === "number" && Number.isFinite(parsed.score) ? parsed.score : 0,
      id: parsed.id,
    };
  } catch {
    return null;
  }
}

export function sqlBoolAst(haystack: Prisma.Sql, node: BoolAst): Prisma.Sql {
  if (node.type === "TERM") {
    const pattern = `(^|[^[:alnum:]])${escapePgRegex(node.value.toLowerCase())}($|[^[:alnum:]])`;
    return Prisma.sql`(${haystack} ~* ${pattern})`;
  }
  if (node.type === "NOT") {
    return Prisma.sql`NOT (${sqlBoolAst(haystack, node.child)})`;
  }
  if (node.type === "AND") {
    return Prisma.sql`(${sqlBoolAst(haystack, node.left)} AND ${sqlBoolAst(haystack, node.right)})`;
  }
  return Prisma.sql`(${sqlBoolAst(haystack, node.left)} OR ${sqlBoolAst(haystack, node.right)})`;
}

function sqlCityMatchesLocation(normCityExpr: Prisma.Sql, rawQuery: string): Prisma.Sql {
  const normQuery = normalizeLocationText(rawQuery.trim());
  const area = LOCATION_AREAS[normQuery.replace(/[\s,]+/g, " ")];
  if (area) {
    return Prisma.sql`(${Prisma.join(
      area.map((name) => Prisma.sql`strpos(${normCityExpr}, ${name}) > 0`),
      " OR ",
    )})`;
  }
  const tokens = normQuery.split(/[\s,]+/).filter(Boolean);
  if (tokens.length === 0) return Prisma.sql`true`;
  return Prisma.sql`(${Prisma.join(
    tokens.map((tok) => Prisma.sql`strpos(${normCityExpr}, ${tok}) > 0`),
    " AND ",
  )})`;
}

export function parseSalaryLacs(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/,/g, "");
  if (!s) return null;
  const match = s.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (s.includes("cr")) return Math.round(num * 100 * 10) / 10;
  if (num > 500) return Math.round((num / 100_000) * 10) / 10;
  return num;
}

export interface IndexRevisionComparison {
  status: "fresh" | "stale" | "missing_index_revision" | "missing_db_revision";
  isStale: boolean;
  indexedRevision: string | null;
  dbRevision: string | null;
  reason?: string;
}

function normalizeRevisionToken(value: string | number | Date | null | undefined): {
  raw: string | null;
  epochMs: number | null;
  numericVersion: number | null;
} {
  if (value === null || value === undefined) {
    return { raw: null, epochMs: null, numericVersion: null };
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms)
      ? { raw: value.toISOString(), epochMs: ms, numericVersion: null }
      : { raw: null, epochMs: null, numericVersion: null };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { raw: null, epochMs: null, numericVersion: null };
    return {
      raw: String(value),
      epochMs: value >= 1_000_000_000_000 ? value : null,
      numericVersion: value < 1_000_000_000_000 ? value : null,
    };
  }
  const trimmed = String(value).trim();
  if (!trimmed) return { raw: null, epochMs: null, numericVersion: null };
  const versionMatch = trimmed.match(/^v?(\d+)$/i);
  if (versionMatch) {
    return { raw: trimmed, epochMs: null, numericVersion: Number.parseInt(versionMatch[1], 10) };
  }
  const parsedMs = Date.parse(trimmed);
  return {
    raw: trimmed,
    epochMs: Number.isNaN(parsedMs) ? null : parsedMs,
    numericVersion: null,
  };
}

/**
 * Compares the indexed résumé revision against the live database revision
 * during search-card hydration to flag stale results before review (MC-231).
 */
export function compareIndexRevision(
  indexedRev: string | number | Date | null | undefined,
  dbRev: string | number | Date | null | undefined,
): IndexRevisionComparison {
  const idx = normalizeRevisionToken(indexedRev);
  const db = normalizeRevisionToken(dbRev);

  if (idx.raw === null) {
    return {
      status: "missing_index_revision",
      isStale: true,
      indexedRevision: null,
      dbRevision: db.raw,
      reason: "Indexed search document is missing a source revision marker",
    };
  }
  if (db.raw === null) {
    return {
      status: "missing_db_revision",
      isStale: false,
      indexedRevision: idx.raw,
      dbRevision: null,
      reason: "Database record has no revision marker to compare against",
    };
  }

  if (idx.epochMs !== null && db.epochMs !== null) {
    if (idx.epochMs < db.epochMs) {
      return {
        status: "stale",
        isStale: true,
        indexedRevision: idx.raw,
        dbRevision: db.raw,
        reason: `Indexed revision (${idx.raw}) is older than database revision (${db.raw})`,
      };
    }
    return {
      status: "fresh",
      isStale: false,
      indexedRevision: idx.raw,
      dbRevision: db.raw,
    };
  }

  if (idx.numericVersion !== null && db.numericVersion !== null) {
    if (idx.numericVersion < db.numericVersion) {
      return {
        status: "stale",
        isStale: true,
        indexedRevision: idx.raw,
        dbRevision: db.raw,
        reason: `Indexed version (${idx.raw}) is older than database version (${db.raw})`,
      };
    }
    return {
      status: "fresh",
      isStale: false,
      indexedRevision: idx.raw,
      dbRevision: db.raw,
    };
  }

  if (idx.raw !== db.raw) {
    return {
      status: "stale",
      isStale: true,
      indexedRevision: idx.raw,
      dbRevision: db.raw,
      reason: `Indexed revision (${idx.raw}) differs from database revision (${db.raw})`,
    };
  }

  return {
    status: "fresh",
    isStale: false,
    indexedRevision: idx.raw,
    dbRevision: db.raw,
  };
}

/**
 * Safely normalizes experience filter values (years or months) to decimal years (MC-236).
 */
export function parseNormalizedExperienceYears(
  raw: string | number | null | undefined,
): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return Math.round(raw * 100) / 100;
  }
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (/^-/.test(s)) return null;

  const yrMonthMatch = s.match(
    /(\d+(?:\.\d+)?)\s*(?:yrs?|years?)\s*(?:and\s+)?(\d+(?:\.\d+)?)\s*(?:mos?|months?)/,
  );
  if (yrMonthMatch) {
    const yrs = Number.parseFloat(yrMonthMatch[1]);
    const mos = Number.parseFloat(yrMonthMatch[2]);
    if (!Number.isFinite(yrs) || !Number.isFinite(mos)) return null;
    return Math.round((yrs + mos / 12) * 100) / 100;
  }

  const monthOnlyMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:mos?|months?)/);
  if (monthOnlyMatch) {
    const mos = Number.parseFloat(monthOnlyMatch[1]);
    if (!Number.isFinite(mos) || mos < 0) return null;
    return Math.round((mos / 12) * 100) / 100;
  }

  const numMatch = s.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;
  const num = Number.parseFloat(numMatch[1]);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
}

/**
 * Safely normalizes salary/pay filter values (LPA, Cr, lakhs, or raw INR) to lacs (MC-236).
 */
export function parseNormalizedPayLacs(
  raw: string | number | null | undefined,
): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    if (raw > 500) return Math.round((raw / 100_000) * 100) / 100;
    return Math.round(raw * 100) / 100;
  }
  const s = String(raw).trim().toLowerCase().replace(/,/g, "").replace(/₹|inr|rs\.?/g, "");
  if (!s || /^-/.test(s)) return null;

  const numMatch = s.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;
  const num = Number.parseFloat(numMatch[1]);
  if (!Number.isFinite(num) || num <= 0) return null;

  if (/\b(?:cr|crore|crores)\b/.test(s) || /\d+(?:\.\d+)?\s*cr\b/.test(s)) {
    return Math.round(num * 100 * 100) / 100;
  }
  if (/\b(?:lpa|lac|lacs|lakh|lakhs)\b/.test(s)) {
    return Math.round(num * 100) / 100;
  }
  if (num > 500) {
    return Math.round((num / 100_000) * 100) / 100;
  }
  return Math.round(num * 100) / 100;
}

export function parseNumericFilterRange(params: {
  minExp?: string | number | null;
  maxExp?: string | number | null;
  minSalary?: string | number | null;
  maxSalary?: string | number | null;
}): {
  minExp: number | null;
  maxExp: number | null;
  minSalary: number | null;
  maxSalary: number | null;
  warnings: string[];
} {
  const warnings: string[] = [];
  const minExp = parseNormalizedExperienceYears(params.minExp);
  const maxExp = parseNormalizedExperienceYears(params.maxExp);
  const minSalary = parseNormalizedPayLacs(params.minSalary);
  const maxSalary = parseNormalizedPayLacs(params.maxSalary);

  if (params.minExp !== undefined && params.minExp !== null && params.minExp !== "" && minExp === null) {
    warnings.push(`Invalid minExp value ignored: ${String(params.minExp)}`);
  }
  if (params.maxExp !== undefined && params.maxExp !== null && params.maxExp !== "" && maxExp === null) {
    warnings.push(`Invalid maxExp value ignored: ${String(params.maxExp)}`);
  }
  if (params.minSalary !== undefined && params.minSalary !== null && params.minSalary !== "" && minSalary === null) {
    warnings.push(`Invalid minSalary value ignored: ${String(params.minSalary)}`);
  }
  if (params.maxSalary !== undefined && params.maxSalary !== null && params.maxSalary !== "" && maxSalary === null) {
    warnings.push(`Invalid maxSalary value ignored: ${String(params.maxSalary)}`);
  }

  return { minExp, maxExp, minSalary, maxSalary, warnings };
}

export function parseExperienceYears(headline: string, summary: string, expJson: unknown): number | null {
  const arr = Array.isArray(expJson) ? expJson : [];
  let sumYears = 0;
  let foundExplicit = false;
  const currentYear = new Date().getFullYear();
  for (const item of arr) {
    if (item && typeof item === "object") {
      const period = String((item as Record<string, unknown>).period ?? "");
      const yrMatch = period.match(/(\d+(?:\.\d+)?)\s*(?:\+)?\s*(?:yr|year)/i);
      if (yrMatch) {
        sumYears += Number.parseFloat(yrMatch[1]);
        foundExplicit = true;
        continue;
      }
      const rangeMatch = period.match(/\b((?:19|20)\d{2})\s*(?:-|–|—|to)\s*((?:19|20)\d{2}|present|current|now)\b/i);
      if (rangeMatch) {
        const startY = Number.parseInt(rangeMatch[1], 10);
        const endToken = rangeMatch[2].toLowerCase();
        const endY = /present|current|now/.test(endToken) ? currentYear : Number.parseInt(endToken, 10);
        if (endY >= startY && endY - startY <= 50) {
          sumYears += Math.max(0.5, endY - startY);
          foundExplicit = true;
        }
      }
    }
  }
  if (foundExplicit) return Math.round(sumYears * 10) / 10;
  const textMatch = `${headline} ${summary}`.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:yrs?|years?)/i);
  if (textMatch) return Number.parseFloat(textMatch[1]);
  return arr.length > 0 ? arr.length * 2 : null;
}

export interface PostgresCandidateSearchParams {
  compiledQuery: CompiledKeywordQuery;
  mandatory: boolean;
  scope: string;
  orgId?: string | null;
  orgName?: string;
  admin: boolean;
  excludeTerms: string[];
  requiredSkills: string[];
  exactSkill?: boolean;
  refineKeyword?: string;
  sortBy?: CandidateSearchSort;
  cursor?: CandidateSearchCursor | null;
  locationTerms: string[];
  includeRelocate: boolean;
  excludeLocTerms: string[];
  minExp: number | null;
  maxExp: number | null;
  minSalary: number | null;
  maxSalary: number | null;
  includeNoSalary: boolean;
  company: string;
  excludeCompany: string;
  department: string;
  industry: string;
  designation: string;
  designationBoolean: boolean;
  noticeTerms: string[];
  education: string;
  ugQual: string;
  pgQual: string;
  ppgQual: string;
  gender: string;
  careerBreak: boolean;
  differentlyAbled: string;
  defence: string;
  candidateCategory: string;
  jobType: string;
  employmentType: string;
  workPermit: string;
  displayShow: string;
  activeSince?: Date;
  verifiedMobile: boolean;
  verifiedEmail: boolean;
  attachedResume: boolean;
  offset: number;
  limit: number;
}

/**
 * Evaluates eligible candidates inside PostgreSQL so large `resumeText` and
 * `extractedText` blobs are never transferred to Node.js. Keeps the canonical
 * JS privacy check and JS experience/salary parsers on only the lightweight
 * columns of SQL-matched rows.
 */
export async function findCandidateSearchPage(
  db: Prisma.TransactionClient,
  search: PostgresCandidateSearchParams,
): Promise<{ ids: string[]; total: number; nextCursor: string | null }> {
  const { compiledQuery, mandatory, scope, orgId } = search;
  const sortBy: CandidateSearchSort = search.sortBy ?? "relevance";

  const hasExpFilter =
    (search.minExp !== null && Number.isFinite(search.minExp)) ||
    (search.maxExp !== null && Number.isFinite(search.maxExp));
  const hasSalaryFilter =
    (search.minSalary !== null && Number.isFinite(search.minSalary)) ||
    (search.maxSalary !== null && Number.isFinite(search.maxSalary));

  // Pre-filter conditions before computing text expressions.
  const baseWhere: Prisma.Sql[] = [
    Prisma.sql`(r.id IS NOT NULL OR c."resumeText" <> '' OR pipeline.linked OR EXISTS (
      SELECT 1 FROM "MessageThread" m WHERE m."candidateId" = c.id AND m."organizationId" = ${orgId ?? null}
    ))`,
  ];
  if (search.activeSince) {
    baseWhere.push(Prisma.sql`c."updatedAt" >= ${search.activeSince}`);
  }
  if (search.displayShow === "new") {
    baseWhere.push(Prisma.sql`c."createdAt" >= ${new Date(Date.now() - 30 * 86_400_000)}`);
  } else if (search.displayShow === "modified") {
    baseWhere.push(Prisma.sql`c."updatedAt" > c."createdAt" + interval '1 second'`);
  }
  if (search.verifiedMobile) baseWhere.push(Prisma.sql`c.phone <> ''`);
  if (search.verifiedEmail) baseWhere.push(Prisma.sql`u.email <> ''`);
  if (search.attachedResume) baseWhere.push(Prisma.sql`r.id IS NOT NULL`);

  if (search.noticeTerms.length > 0) {
    baseWhere.push(
      Prisma.sql`(${Prisma.join(
        search.noticeTerms.map((t) => {
          const lower = t.toLowerCase();
          if (/^\d/.test(lower)) {
            return Prisma.sql`(c."noticePeriod" ~* ${`(^|[^0-9])${escapePgRegex(lower)}([^0-9]|$)`})`;
          }
          return Prisma.sql`strpos(lower(c."noticePeriod"), ${lower}) > 0`;
        }),
        " OR ",
      )})`,
    );
  }

  // Normalized city expression mirroring `matchesSearchLocation`.
  const normCity = Prisma.sql`regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(COALESCE(c.city, '')), '\\mbangalore\\M', 'bengaluru', 'g'), '\\mbombay\\M', 'mumbai', 'g'), '\\mmadras\\M', 'chennai', 'g'), '\\mgurgaon\\M', 'gurugram', 'g')`;

  const skillsExpr = Prisma.sql`array_to_string(CASE WHEN cardinality(c.skills) > 0 THEN c.skills ELSE COALESCE(r."primarySkills", ARRAY[]::text[]) END, ' ')`;
  const expTextExpr = Prisma.sql`COALESCE((
    SELECT string_agg(v.val, ' ')
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(c."experienceJson") = 'array' THEN c."experienceJson" ELSE '[]'::jsonb END
    ) AS elem
    CROSS JOIN LATERAL jsonb_each_text(
      CASE WHEN jsonb_typeof(elem) = 'object' THEN elem ELSE '{}'::jsonb END
    ) AS v(k, val)
  ), '')`;
  const fullHaystackExpr = Prisma.sql`lower(concat_ws(' ', u."fullName", u.email, c.headline, c.city, c.summary, ${skillsExpr}, ${expTextExpr}, c."resumeText", r.title, r."targetRole", r."extractedText"))`;
  const headlineHaystackExpr = Prisma.sql`lower(concat_ws(' ', u."fullName", c.headline, r.title, r."targetRole"))`;
  const skillsHaystackExpr = Prisma.sql`lower(${skillsExpr})`;
  const expHaystackExpr = Prisma.sql`lower(concat_ws(' ', ${expTextExpr}, c.summary))`;
  const desigHaystackExpr = Prisma.sql`lower(concat_ws(' ', c.headline, ${expTextExpr}))`;

  // Use column references from the `docs` CTE to avoid recomputing concat_ws/jsonb per predicate.
  const fullCol = Prisma.sql`d.full_haystack`;
  const scopedCol =
    scope === "headline"
      ? Prisma.sql`d.headline_haystack`
      : scope === "skills"
        ? Prisma.sql`d.skills_haystack`
        : scope === "experience"
          ? Prisma.sql`d.exp_haystack`
          : fullCol;

  const filterWhere: Prisma.Sql[] = [];

  if (!compiledQuery.isEmpty) {
    if (compiledQuery.ast) {
      filterWhere.push(sqlBoolAst(scopedCol, compiledQuery.ast));
    } else if (compiledQuery.simpleTerms.length > 0) {
      const joiner = mandatory ? " AND " : " OR ";
      filterWhere.push(
        Prisma.sql`(${Prisma.join(
          compiledQuery.simpleTerms.map((term) => sqlLiteralTerm(scopedCol, term)),
          joiner,
        )})`,
      );
    }
  }

  for (const term of search.excludeTerms) {
    if (term) filterWhere.push(Prisma.sql`strpos(${fullCol}, ${term.toLowerCase()}) = 0`);
  }

  for (const sk of search.requiredSkills) {
    if (sk) {
      filterWhere.push(
        search.exactSkill
          ? sqlExactSkillTerm(fullCol, sk)
          : Prisma.sql`strpos(${fullCol}, ${sk.toLowerCase()}) > 0`,
      );
    }
  }

  if (search.refineKeyword && search.refineKeyword.trim()) {
    const refTerms = search.refineKeyword
      .trim()
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean);
    for (const rt of refTerms) {
      filterWhere.push(
        search.exactSkill
          ? sqlExactSkillTerm(fullCol, rt)
          : Prisma.sql`strpos(${fullCol}, ${rt}) > 0`,
      );
    }
  }

  if (search.locationTerms.length > 0) {
    filterWhere.push(
      Prisma.sql`(${Prisma.join(
        search.locationTerms.map((loc) =>
          search.includeRelocate
            ? Prisma.sql`(${sqlCityMatchesLocation(Prisma.sql`d.norm_city`, loc)} OR strpos(${fullCol}, ${loc.toLowerCase()}) > 0)`
            : sqlCityMatchesLocation(Prisma.sql`d.norm_city`, loc),
        ),
        " OR ",
      )})`,
    );
  }

  for (const exLoc of search.excludeLocTerms) {
    if (exLoc) filterWhere.push(Prisma.sql`NOT (${sqlCityMatchesLocation(Prisma.sql`d.norm_city`, exLoc)})`);
  }

  if (search.company) {
    filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.company.toLowerCase()}) > 0`);
  }
  if (search.excludeCompany) {
    const exComps = search.excludeCompany.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const ec of exComps) {
      filterWhere.push(Prisma.sql`strpos(${fullCol}, ${ec}) = 0`);
    }
  }
  if (search.department) {
    filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.department.toLowerCase()}) > 0`);
  }
  if (search.industry) {
    filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.industry.toLowerCase()}) > 0`);
  }
  if (search.designation) {
    if (search.designationBoolean) {
      const dAst = parseBooleanAst(search.designation);
      if (!dAst) return { ids: [], total: 0, nextCursor: null };
      filterWhere.push(sqlBoolAst(Prisma.sql`d.desig_haystack`, dAst));
    } else {
      filterWhere.push(Prisma.sql`strpos(d.desig_haystack, ${search.designation.toLowerCase()}) > 0`);
    }
  }
  if (search.education) {
    filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.education.toLowerCase()}) > 0`);
  }
  if (search.ugQual && search.ugQual !== "any") {
    if (search.ugQual === "none") {
      filterWhere.push(Prisma.sql`NOT (${fullCol} ~* ${UG_NONE_PG_REGEX})`);
    } else {
      filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.ugQual.toLowerCase()}) > 0`);
    }
  }
  if (search.pgQual && search.pgQual !== "any") {
    if (search.pgQual === "none") {
      filterWhere.push(Prisma.sql`NOT (${fullCol} ~* ${PG_NONE_PG_REGEX})`);
    } else {
      filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.pgQual.toLowerCase()}) > 0`);
    }
  }
  if (search.ppgQual) filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.ppgQual.toLowerCase()}) > 0`);
  if (search.gender && search.gender !== "all") {
    const genderVal = search.gender.trim().toLowerCase();
    const genderPattern = `(^|[^[:alnum:]])${escapePgRegex(genderVal)}($|[^[:alnum:]])`;
    filterWhere.push(Prisma.sql`(${fullCol} ~* ${genderPattern})`);
  }
  if (search.careerBreak) {
    filterWhere.push(
      Prisma.sql`(${fullCol} ~* '\\mcareer\\s+break\\M' OR ${fullCol} ~* '\\mreturn(ed|ing)?\\s+to\\s+work\\M')`,
    );
  }
  if (search.differentlyAbled && search.differentlyAbled !== "any") {
    filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.differentlyAbled.toLowerCase()}) > 0`);
  }
  if (search.defence && search.defence !== "any") {
    filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.defence.toLowerCase()}) > 0`);
  }
  if (search.candidateCategory) {
    filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.candidateCategory.toLowerCase()}) > 0`);
  }
  if (search.jobType) filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.jobType.toLowerCase()}) > 0`);
  if (search.employmentType) {
    filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.employmentType.toLowerCase()}) > 0`);
  }
  if (search.workPermit) filterWhere.push(Prisma.sql`strpos(${fullCol}, ${search.workPermit.toLowerCase()}) > 0`);

  const postWhere = filterWhere.length > 0 ? Prisma.sql`WHERE ${Prisma.join(filterWhere, " AND ")}` : Prisma.empty;
  const numericSelect =
    hasExpFilter || hasSalaryFilter
      ? Prisma.sql`, d.headline, d.summary, d.experience, d."currentCtc", d."expectedCtc"`
      : Prisma.empty;
  const docsNumericCols =
    hasExpFilter || hasSalaryFilter
      ? Prisma.sql`, c.headline, c.summary, c."experienceJson" AS experience, c."currentCtc", c."expectedCtc"`
      : Prisma.empty;

  const extraHaystackCols = Prisma.sql`
    ${scope === "headline" ? Prisma.sql`, ${headlineHaystackExpr} AS headline_haystack` : Prisma.empty}
    ${scope === "skills" ? Prisma.sql`, ${skillsHaystackExpr} AS skills_haystack` : Prisma.empty}
    ${scope === "experience" ? Prisma.sql`, ${expHaystackExpr} AS exp_haystack` : Prisma.empty}
    ${search.designation ? Prisma.sql`, ${desigHaystackExpr} AS desig_haystack` : Prisma.empty}
  `;

  const orderByClause =
    sortBy === "relevance"
      ? Prisma.sql`ORDER BY d.relevance_score DESC, d."updatedAt" DESC, d.id DESC`
      : sortBy === "modified"
        ? Prisma.sql`ORDER BY d."updatedAt" DESC, d."createdAt" DESC, d.id DESC`
        : Prisma.sql`ORDER BY d."updatedAt" DESC, d.relevance_score DESC, d.id DESC`;

  type Row = {
    id: string;
    privacy: unknown;
    linked: boolean;
    updatedAt: Date;
    createdAt: Date;
    relevance_score: number;
    headline?: string;
    summary?: string;
    experience?: unknown;
    currentCtc?: string;
    expectedCtc?: string;
  };

  const rows = await db.$queryRaw<Row[]>`
    WITH docs AS MATERIALIZED (
      SELECT c.id, c."createdAt", c."updatedAt", c."privacyJson" AS privacy, pipeline.linked,
             COALESCE(pipeline.max_match_score, r."atsScore", 0)::double precision AS relevance_score,
             ${normCity} AS norm_city,
             ${fullHaystackExpr} AS full_haystack
             ${extraHaystackCols}
             ${docsNumericCols}
      FROM "CandidateProfile" c
      JOIN "User" u ON u.id = c."userId"
      LEFT JOIN LATERAL (
        SELECT id, title, "targetRole", "primarySkills", "extractedText", "atsScore"
        FROM "ResumeVersion"
        WHERE "candidateId" = c.id
        ORDER BY "isDefault" DESC, "createdAt" DESC
        LIMIT 1
      ) r ON true
      CROSS JOIN LATERAL (
        SELECT
          EXISTS (
            SELECT 1 FROM "Application" a
            JOIN "Job" j ON j.id = a."jobId"
            WHERE a."candidateId" = c.id AND j."organizationId" = ${orgId ?? null}
          ) AS linked,
          (
            SELECT MAX(a."matchScore") FROM "Application" a
            JOIN "Job" j ON j.id = a."jobId"
            WHERE a."candidateId" = c.id AND j."organizationId" = ${orgId ?? null}
          ) AS max_match_score
      ) pipeline
      WHERE ${Prisma.join(baseWhere, " AND ")}
    )
    SELECT d.id, d.privacy, d.linked, d."updatedAt", d."createdAt", d.relevance_score${numericSelect}
    FROM docs d
    ${postWhere}
    ${orderByClause}
  `;

  const cursor = search.cursor && search.cursor.sortBy === sortBy ? search.cursor : null;
  const cursorUpdatedTs = cursor ? Date.parse(cursor.updatedAt) : null;
  const cursorCreatedTs = cursor?.createdAt ? Date.parse(cursor.createdAt) : null;
  const cursorScore = cursor?.score ?? 0;

  const isAfterCursor = (row: Row): boolean => {
    if (!cursor || cursorUpdatedTs === null) return true;
    const rowUpdTs = row.updatedAt instanceof Date ? row.updatedAt.getTime() : Date.parse(String(row.updatedAt));
    const rowCreatedTs = row.createdAt instanceof Date ? row.createdAt.getTime() : Date.parse(String(row.createdAt));
    const rowScore = Number(row.relevance_score ?? 0);

    if (sortBy === "relevance") {
      if (rowScore !== cursorScore) return rowScore < cursorScore;
      if (rowUpdTs !== cursorUpdatedTs) return rowUpdTs < cursorUpdatedTs;
      return row.id < cursor.id;
    }
    if (sortBy === "modified") {
      if (rowUpdTs !== cursorUpdatedTs) return rowUpdTs < cursorUpdatedTs;
      if (cursorCreatedTs !== null && rowCreatedTs !== cursorCreatedTs) return rowCreatedTs < cursorCreatedTs;
      return row.id < cursor.id;
    }
    // active
    if (rowUpdTs !== cursorUpdatedTs) return rowUpdTs < cursorUpdatedTs;
    if (rowScore !== cursorScore) return rowScore < cursorScore;
    return row.id < cursor.id;
  };

  let total = 0;
  let remainingAfterPage = false;
  const ids: string[] = [];
  let lastIncludedRow: Row | null = null;

  for (const row of rows) {
    if (
      !search.admin &&
      !row.linked &&
      !isCandidateDiscoverableToOrg(row.privacy, search.orgName, { requireDirectView: true })
    ) {
      continue;
    }

    if (hasExpFilter) {
      const expYears = parseExperienceYears(row.headline ?? "", row.summary ?? "", row.experience);
      if (search.minExp !== null && Number.isFinite(search.minExp)) {
        if (expYears === null || expYears < search.minExp) continue;
      }
      if (search.maxExp !== null && Number.isFinite(search.maxExp)) {
        if (expYears !== null && expYears > search.maxExp) continue;
      }
    }

    if (hasSalaryFilter) {
      const sal = parseSalaryLacs(row.currentCtc ?? "") ?? parseSalaryLacs(row.expectedCtc ?? "");
      if (sal === null) {
        if (!search.includeNoSalary) continue;
      } else {
        if (search.minSalary !== null && Number.isFinite(search.minSalary) && sal < search.minSalary) continue;
        if (search.maxSalary !== null && Number.isFinite(search.maxSalary) && sal > search.maxSalary) continue;
      }
    }

    if (cursor) {
      if (isAfterCursor(row)) {
        if (ids.length < search.limit) {
          ids.push(row.id);
          lastIncludedRow = row;
        } else {
          remainingAfterPage = true;
        }
      }
    } else {
      if (total >= search.offset && ids.length < search.limit) {
        ids.push(row.id);
        lastIncludedRow = row;
      } else if (ids.length >= search.limit) {
        remainingAfterPage = true;
      }
    }
    total += 1;
  }

  const nextCursor =
    remainingAfterPage && lastIncludedRow
      ? encodeSearchCursor({
          sortBy,
          updatedAt:
            lastIncludedRow.updatedAt instanceof Date
              ? lastIncludedRow.updatedAt.toISOString()
              : String(lastIncludedRow.updatedAt),
          createdAt:
            lastIncludedRow.createdAt instanceof Date
              ? lastIncludedRow.createdAt.toISOString()
              : String(lastIncludedRow.createdAt),
          score: Number(lastIncludedRow.relevance_score ?? 0),
          id: lastIncludedRow.id,
        })
      : null;

  return { ids, total, nextCursor };
}

type KeywordSearch = {
  term: string;
  scope: string;
  orgId?: string | null;
  orgName?: string;
  admin: boolean;
  activeSince?: Date;
  verifiedMobile: boolean;
  verifiedEmail: boolean;
  attachedResume: boolean;
  offset: number;
  limit: number;
};

export async function findKeywordPage(db: Prisma.TransactionClient, search: KeywordSearch) {
  return findCandidateSearchPage(db, {
    compiledQuery: search.term
      ? {
          isEmpty: false,
          queryWarning: null,
          ast: null,
          simpleTerms: [search.term.toLowerCase()],
          matches: (h) => h.includes(search.term.toLowerCase()),
        }
      : { isEmpty: true, queryWarning: null, ast: null, simpleTerms: [], matches: () => true },
    mandatory: true,
    scope: search.scope,
    orgId: search.orgId,
    orgName: search.orgName,
    admin: search.admin,
    excludeTerms: [],
    requiredSkills: [],
    locationTerms: [],
    includeRelocate: false,
    excludeLocTerms: [],
    minExp: null,
    maxExp: null,
    minSalary: null,
    maxSalary: null,
    includeNoSalary: true,
    company: "",
    excludeCompany: "",
    department: "",
    industry: "",
    designation: "",
    designationBoolean: false,
    noticeTerms: [],
    education: "",
    ugQual: "",
    pgQual: "",
    ppgQual: "",
    gender: "",
    careerBreak: false,
    differentlyAbled: "",
    defence: "",
    candidateCategory: "",
    jobType: "",
    employmentType: "",
    workPermit: "",
    displayShow: "all",
    activeSince: search.activeSince,
    verifiedMobile: search.verifiedMobile,
    verifiedEmail: search.verifiedEmail,
    attachedResume: search.attachedResume,
    offset: search.offset,
    limit: search.limit,
  });
}

// ---------------------------------------------------------------------------
// MC-232: Measure delay from saved candidate edit to search visibility
// ---------------------------------------------------------------------------

export interface IndexingLagSample {
  candidateId: string;
  savedAt: string;
  visibleInSearchAt: string;
  lagMs: number;
}

const indexingLagSamples: IndexingLagSample[] = [];
const MAX_LAG_SAMPLES = 500;

export function recordIndexingLagSample(params: {
  candidateId: string;
  savedAt: string | number | Date;
  visibleInSearchAt: string | number | Date;
}): IndexingLagSample {
  const savedDate = new Date(params.savedAt);
  const visibleDate = new Date(params.visibleInSearchAt);
  const lagMs = Math.max(0, Math.round(visibleDate.getTime() - savedDate.getTime()));
  const sample: IndexingLagSample = {
    candidateId: params.candidateId,
    savedAt: savedDate.toISOString(),
    visibleInSearchAt: visibleDate.toISOString(),
    lagMs,
  };
  indexingLagSamples.push(sample);
  if (indexingLagSamples.length > MAX_LAG_SAMPLES) {
    indexingLagSamples.shift();
  }
  return sample;
}

export function getIndexingLagSummary(): {
  count: number;
  minLagMs: number | null;
  maxLagMs: number | null;
  avgLagMs: number | null;
  p95LagMs: number | null;
  samples: IndexingLagSample[];
} {
  if (indexingLagSamples.length === 0) {
    return { count: 0, minLagMs: null, maxLagMs: null, avgLagMs: null, p95LagMs: null, samples: [] };
  }
  const sorted = indexingLagSamples.map((s) => s.lagMs).sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    count: sorted.length,
    minLagMs: sorted[0],
    maxLagMs: sorted[sorted.length - 1],
    avgLagMs: Math.round(sum / sorted.length),
    p95LagMs: sorted[p95Idx],
    samples: indexingLagSamples.map((s) => ({ ...s })),
  };
}

export function resetIndexingLagSamples(): void {
  indexingLagSamples.length = 0;
}

// ---------------------------------------------------------------------------
// MC-234: Distinguish PostgreSQL fallback reasons
// ---------------------------------------------------------------------------

export type PostgresFallbackReason = "unsupported_filter" | "service_failure";

export interface PostgresFallbackEvent {
  reason: PostgresFallbackReason;
  detail: string;
  queryType?: string;
  recordedAt: string;
}

const postgresFallbackEvents: PostgresFallbackEvent[] = [];

export function recordPostgresFallback(params: {
  reason: PostgresFallbackReason;
  detail: string;
  queryType?: string;
}): PostgresFallbackEvent {
  const evt: PostgresFallbackEvent = {
    reason: params.reason,
    detail: params.detail,
    ...(params.queryType ? { queryType: params.queryType } : {}),
    recordedAt: new Date().toISOString(),
  };
  postgresFallbackEvents.push(evt);
  return evt;
}

export function getPostgresFallbackSummary(): {
  total: number;
  byReason: Record<PostgresFallbackReason, number>;
  events: PostgresFallbackEvent[];
} {
  const byReason: Record<PostgresFallbackReason, number> = {
    unsupported_filter: 0,
    service_failure: 0,
  };
  for (const evt of postgresFallbackEvents) {
    byReason[evt.reason] += 1;
  }
  return {
    total: postgresFallbackEvents.length,
    byReason,
    events: postgresFallbackEvents.map((e) => ({ ...e })),
  };
}

export function resetPostgresFallbackEvents(): void {
  postgresFallbackEvents.length = 0;
}

// ---------------------------------------------------------------------------
// MC-235: Compare query plan read savings vs write cost for proposed indexes
// ---------------------------------------------------------------------------

export interface IndexPlanComparison {
  indexName: string;
  beforeReadCostMs: number;
  afterReadCostMs: number;
  readSavingsMs: number;
  readSavingsPct: number;
  writeCostMs: number;
  rowsReductionPct: number | null;
  recommend: boolean;
}

export function compareIndexPlan(params: {
  indexName: string;
  beforeReadCostMs: number;
  afterReadCostMs: number;
  writeOverheadMs: number;
  beforeRowsScanned?: number;
  afterRowsScanned?: number;
}): IndexPlanComparison {
  const readSavingsMs = Number((params.beforeReadCostMs - params.afterReadCostMs).toFixed(2));
  const readSavingsPct =
    params.beforeReadCostMs > 0
      ? Number(((readSavingsMs / params.beforeReadCostMs) * 100).toFixed(1))
      : 0;
  const rowsReductionPct =
    typeof params.beforeRowsScanned === "number" &&
    params.beforeRowsScanned > 0 &&
    typeof params.afterRowsScanned === "number"
      ? Number((((params.beforeRowsScanned - params.afterRowsScanned) / params.beforeRowsScanned) * 100).toFixed(1))
      : null;

  return {
    indexName: params.indexName,
    beforeReadCostMs: params.beforeReadCostMs,
    afterReadCostMs: params.afterReadCostMs,
    readSavingsMs,
    readSavingsPct,
    writeCostMs: params.writeOverheadMs,
    rowsReductionPct,
    recommend: readSavingsMs > params.writeOverheadMs && readSavingsPct >= 20,
  };
}

// ---------------------------------------------------------------------------
// MC-237: Fast first page with explicit pending count for broad searches
// ---------------------------------------------------------------------------

export interface PendingCountPageResult<T> {
  items: T[];
  total: number | null;
  countStatus: "exact" | "pending";
  countPending: boolean;
  hasMore: boolean;
}

export function buildFastFirstPageResult<T>(params: {
  items: T[];
  hasMore: boolean;
  exactTotal?: number | null;
  countTimeoutReached?: boolean;
}): PendingCountPageResult<T> {
  const hasExact =
    !params.countTimeoutReached &&
    typeof params.exactTotal === "number" &&
    Number.isFinite(params.exactTotal);
  return {
    items: params.items,
    total: hasExact ? params.exactTotal! : null,
    countStatus: hasExact ? "exact" : "pending",
    countPending: !hasExact,
    hasMore: params.hasMore,
  };
}

// ---------------------------------------------------------------------------
// MC-238: Advance cursor past fully suppressed stale pages without looping
// ---------------------------------------------------------------------------

export async function advanceCursorThroughFilteredPages<T>(params: {
  fetchPage: (cursor: string | null) => Promise<{ items: T[]; nextCursor: string | null }>;
  isEligible: (item: T) => boolean;
  limit: number;
  startCursor?: string | null;
  maxPages?: number;
}): Promise<{
  items: T[];
  nextCursor: string | null;
  pagesFetched: number;
  suppressedCount: number;
  stoppedReason: "filled" | "exhausted" | "loop_guard" | "max_pages";
}> {
  const limit = Math.max(1, params.limit);
  const maxPages = Math.max(1, params.maxPages ?? 10);
  const seenCursors = new Set<string>();
  const collected: T[] = [];
  let cursor: string | null = params.startCursor ?? null;
  let pagesFetched = 0;
  let suppressedCount = 0;

  while (pagesFetched < maxPages && collected.length < limit) {
    if (cursor !== null) {
      if (seenCursors.has(cursor)) {
        return {
          items: collected,
          nextCursor: null,
          pagesFetched,
          suppressedCount,
          stoppedReason: "loop_guard",
        };
      }
      seenCursors.add(cursor);
    }

    const page = await params.fetchPage(cursor);
    pagesFetched += 1;
    for (const item of page.items) {
      if (params.isEligible(item)) {
        if (collected.length < limit) collected.push(item);
      } else {
        suppressedCount += 1;
      }
    }

    if (collected.length >= limit) {
      return {
        items: collected,
        nextCursor: page.nextCursor,
        pagesFetched,
        suppressedCount,
        stoppedReason: "filled",
      };
    }

    if (!page.nextCursor) {
      return {
        items: collected,
        nextCursor: null,
        pagesFetched,
        suppressedCount,
        stoppedReason: "exhausted",
      };
    }
    cursor = page.nextCursor;
  }

  return {
    items: collected,
    nextCursor: cursor,
    pagesFetched,
    suppressedCount,
    stoppedReason: "max_pages",
  };
}

// ---------------------------------------------------------------------------
// MC-239: Sample rows examined per displayed search card
// ---------------------------------------------------------------------------

export interface SearchEfficiencySample {
  queryLabel: string;
  rowsExamined: number;
  displayedCards: number;
  rowsPerCard: number;
  recordedAt: string;
}

const searchEfficiencySamples: SearchEfficiencySample[] = [];

export function recordSearchEfficiencySample(params: {
  queryLabel: string;
  rowsExamined: number;
  displayedCards: number;
}): SearchEfficiencySample {
  const rowsExamined = Math.max(0, params.rowsExamined);
  const displayedCards = Math.max(0, params.displayedCards);
  const rowsPerCard =
    displayedCards > 0 ? Number((rowsExamined / displayedCards).toFixed(2)) : rowsExamined;
  const sample: SearchEfficiencySample = {
    queryLabel: params.queryLabel,
    rowsExamined,
    displayedCards,
    rowsPerCard,
    recordedAt: new Date().toISOString(),
  };
  searchEfficiencySamples.push(sample);
  return sample;
}

export function getSearchEfficiencySummary(): SearchEfficiencySample[] {
  return searchEfficiencySamples.map((s) => ({ ...s }));
}

export function resetSearchEfficiencySamples(): void {
  searchEfficiencySamples.length = 0;
}

// ---------------------------------------------------------------------------
// MC-240: Verify search alias switches with known sentinel queries
// ---------------------------------------------------------------------------

export interface SentinelQueryCheck {
  query: string;
  expectedProfileId: string;
}

export interface AliasPromotionResult {
  promoted: boolean;
  activeAlias: string;
  previousAlias: string;
  candidateAlias: string;
  missedSentinels: Array<{ query: string; expectedProfileId: string }>;
  checkedCount: number;
}

export async function verifyAliasSwitchSentinels(params: {
  previousAlias: string;
  candidateAlias: string;
  sentinels: SentinelQueryCheck[];
  runQuery: (alias: string, query: string) => Promise<string[]>;
}): Promise<AliasPromotionResult> {
  const missedSentinels: Array<{ query: string; expectedProfileId: string }> = [];
  for (const sentinel of params.sentinels) {
    const ids = await params.runQuery(params.candidateAlias, sentinel.query);
    if (!ids.includes(sentinel.expectedProfileId)) {
      missedSentinels.push({
        query: sentinel.query,
        expectedProfileId: sentinel.expectedProfileId,
      });
    }
  }
  const promoted = missedSentinels.length === 0;
  return {
    promoted,
    activeAlias: promoted ? params.candidateAlias : params.previousAlias,
    previousAlias: params.previousAlias,
    candidateAlias: params.candidateAlias,
    missedSentinels,
    checkedCount: params.sentinels.length,
  };
}
