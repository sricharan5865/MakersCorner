import { CircuitBreaker, type CircuitBreakerSnapshot } from "../lib/circuitBreaker";

/**
 * Enterprise OpenSearch client (Phase 3: 500k–1M+ resumes).
 *
 * Uses native fetch with strict timeouts, a 30s circuit breaker, and zero SDK bloat.
 * When OPENSEARCH_URL is unset or unreachable, callers receive null / unavailable
 * and gracefully fall back to PostgreSQL search.
 */

const openSearchBreaker = new CircuitBreaker("opensearch", {
  failureThreshold: 3,
  cooldownMs: 30_000,
});

export function getOpenSearchBreakerSnapshot(): CircuitBreakerSnapshot {
  return openSearchBreaker.snapshot();
}

export interface OpenSearchConfig {
  url: string;
  index: string;
  alias: string;
  username?: string;
  password?: string;
  apiKey?: string;
  timeoutMs: number;
}

export interface OpenSearchCandidateDoc {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  headline: string;
  city: string;
  cityNormalized: string;
  summary: string;
  skills: string[];
  experienceText: string;
  experienceYears: number | null;
  expectedCtcLakhs: number | null;
  currentCtcLakhs: number | null;
  noticePeriod: string;
  resumeTitle: string;
  targetRole: string;
  resumeText: string;
  hasResume: boolean;
  hasPhone: boolean;
  hasEmail: boolean;
  visibilityMode: string;
  blockedCompanies: string[];
  allowRecruiterDirectView: boolean;
  allowAiMatching: boolean;
  linkedOrgIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface OpenSearchQueryParams {
  query?: string;
  booleanMode?: boolean;
  mandatory?: boolean;
  searchIn?: "all" | "headline" | "skills" | "experience";
  excludeTerms?: string[];
  requiredSkills?: string[];
  locationTerms?: string[];
  excludeLocationTerms?: string[];
  includeRelocate?: boolean;
  minExp?: number | null;
  maxExp?: number | null;
  minSalary?: number | null;
  maxSalary?: number | null;
  includeNoSalary?: boolean;
  activeInDays?: number | null;
  noticePeriodTerms?: string[];
  verifiedMobile?: boolean;
  verifiedEmail?: boolean;
  attachedResume?: boolean;
  company?: string;
  excludeCompanyTerms?: string[];
  designation?: string;
  education?: string;
  callerOrgId?: string | null;
  callerOrgName?: string | null;
  isSuperAdmin?: boolean;
  requireAiMatching?: boolean;
  requireDirectView?: boolean;
  offset?: number;
  limit?: number;
  searchAfter?: Array<string | number>;
  includeFacets?: boolean;
}

export interface OpenSearchFacets {
  cities: Array<{ key: string; count: number }>;
  skills: Array<{ key: string; count: number }>;
  noticePeriods: Array<{ key: string; count: number }>;
  experienceBuckets: Array<{ key: string; count: number }>;
}

export interface OpenSearchHit {
  id: string;
  score: number;
  highlight?: string;
  sort?: Array<string | number>;
}

export interface OpenSearchResult {
  total: number;
  hits: OpenSearchHit[];
  tookMs: number;
  nextCursor?: Array<string | number>;
  facets?: OpenSearchFacets;
}

const CITY_SYNONYMS = [
  "bengaluru, bangalore, blr",
  "mumbai, bombay",
  "chennai, madras",
  "gurugram, gurgaon",
  "delhi, new delhi, ncr, delhi ncr, noida, gurugram, gurgaon, faridabad, ghaziabad",
  "kolkata, calcutta",
  "hyderabad, hyd, secunderabad",
  "pune, poona",
];

export function getOpenSearchConfig(): OpenSearchConfig | null {
  const url = process.env.OPENSEARCH_URL?.trim().replace(/\/+$/, "");
  if (!url) return null;
  const index = process.env.OPENSEARCH_INDEX?.trim() || "candidates_v1";
  return {
    url,
    index,
    alias: process.env.OPENSEARCH_ALIAS?.trim() || "candidates_live",
    username: process.env.OPENSEARCH_USERNAME?.trim() || undefined,
    password: process.env.OPENSEARCH_PASSWORD?.trim() || undefined,
    apiKey: process.env.OPENSEARCH_API_KEY?.trim() || undefined,
    timeoutMs: Math.max(500, Number.parseInt(process.env.OPENSEARCH_TIMEOUT_MS ?? "3000", 10) || 3000),
  };
}

/**
 * Escapes reserved Lucene query_string characters in user tokens (such as C++,
 * Node.js, colons, brackets, slashes) while preserving Boolean operators
 * (AND, OR, NOT), balanced parentheses, and double-quoted phrases.
 */
export function sanitizeLuceneQuery(raw: string): string {
  const rawTokens = raw.match(/"[^"]*"|\(|\)|[^\s()]+/g) ?? [];
  const cleaned: string[] = [];
  let parenDepth = 0;
  const isOp = (t: string) => t === "AND" || t === "OR" || t === "NOT";

  for (const tok of rawTokens) {
    const upper = tok.toUpperCase();
    if (tok === "(") {
      parenDepth += 1;
      cleaned.push("(");
      continue;
    }
    if (tok === ")") {
      if (parenDepth === 0) continue;
      // Drop dangling operator before closing paren.
      while (cleaned.length > 0 && isOp(cleaned[cleaned.length - 1])) {
        cleaned.pop();
      }
      if (cleaned.length > 0 && cleaned[cleaned.length - 1] === "(") {
        cleaned.pop();
        parenDepth -= 1;
        continue;
      }
      parenDepth -= 1;
      cleaned.push(")");
      continue;
    }
    if (upper === "AND" || upper === "OR" || upper === "NOT") {
      // Avoid leading binary operators or duplicate consecutive operators.
      const prev = cleaned[cleaned.length - 1];
      if ((upper === "AND" || upper === "OR") && (!prev || prev === "(" || isOp(prev))) {
        continue;
      }
      if (upper === "NOT" && prev === "NOT") {
        continue;
      }
      cleaned.push(upper);
      continue;
    }
    if (tok.startsWith('"') && tok.endsWith('"') && tok.length >= 2) {
      const inner = tok.slice(1, -1).replace(/([\\"])/g, "\\$1");
      if (inner.trim().length > 0) cleaned.push(`"${inner}"`);
      continue;
    }
    cleaned.push(tok.replace(/([+\-=&|!(){}[\]^"~*?:\\/])/g, "\\$1"));
  }

  // Drop trailing dangling operators and close any unmatched open parens.
  while (cleaned.length > 0 && isOp(cleaned[cleaned.length - 1])) {
    cleaned.pop();
  }
  while (parenDepth > 0) {
    while (cleaned.length > 0 && isOp(cleaned[cleaned.length - 1])) {
      cleaned.pop();
    }
    if (cleaned.length > 0 && cleaned[cleaned.length - 1] === "(") {
      cleaned.pop();
    } else {
      cleaned.push(")");
    }
    parenDepth -= 1;
  }

  return cleaned.join(" ");
}

export function isOpenSearchConfigured(): boolean {
  return getOpenSearchConfig() !== null;
}

function buildHeaders(cfg: OpenSearchConfig): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (cfg.apiKey) {
    headers.Authorization = `ApiKey ${cfg.apiKey}`;
  } else if (cfg.username && cfg.password) {
    const token = Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64");
    headers.Authorization = `Basic ${token}`;
  }
  return headers;
}

async function osRequest<T>(
  cfg: OpenSearchConfig,
  method: string,
  path: string,
  body?: unknown,
  rawNdjson?: string,
  opts: { skipBreaker?: boolean } = {},
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  if (!opts.skipBreaker && !openSearchBreaker.canAttempt()) {
    return { ok: false, status: 0, data: null, error: "OpenSearch circuit breaker is open" };
  }
  try {
    const headers = buildHeaders(cfg);
    if (rawNdjson !== undefined) {
      headers["Content-Type"] = "application/x-ndjson";
    }
    const res = await fetch(`${cfg.url}${path}`, {
      method,
      headers,
      body: rawNdjson !== undefined ? rawNdjson : body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    const text = await res.text();
    let data: T | null = null;
    if (text) {
      try {
        data = JSON.parse(text) as T;
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      if (!opts.skipBreaker) {
        if (res.status >= 500) {
          openSearchBreaker.recordFailure(text || `HTTP ${res.status}`);
        } else {
          openSearchBreaker.releaseProbe();
        }
      }
      return { ok: false, status: res.status, data, error: text.slice(0, 300) || `HTTP ${res.status}` };
    }
    if (!opts.skipBreaker) openSearchBreaker.recordSuccess();
    return { ok: true, status: res.status, data };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!opts.skipBreaker) openSearchBreaker.recordFailure(msg);
    return {
      ok: false,
      status: 0,
      data: null,
      error: msg,
    };
  }
}

export async function ensureOpenSearchIndex(): Promise<{ ok: boolean; created?: boolean; error?: string }> {
  const cfg = getOpenSearchConfig();
  if (!cfg) return { ok: false, error: "OPENSEARCH_URL is not configured" };

  const exists = await osRequest(cfg, "HEAD", `/${encodeURIComponent(cfg.index)}`);
  if (exists.ok) return { ok: true, created: false };
  if (exists.status !== 404) {
    return { ok: false, error: exists.error || `Unexpected status ${exists.status}` };
  }

  const indexDefinition = {
    settings: {
      number_of_shards: 1,
      number_of_replicas: 0,
      analysis: {
        filter: {
          city_synonym_filter: {
            type: "synonym",
            synonyms: CITY_SYNONYMS,
          },
        },
        analyzer: {
          talent_text_analyzer: {
            type: "custom",
            tokenizer: "standard",
            filter: ["lowercase", "asciifolding"],
          },
          talent_city_analyzer: {
            type: "custom",
            tokenizer: "standard",
            filter: ["lowercase", "asciifolding", "city_synonym_filter"],
          },
          talent_keyword_analyzer: {
            type: "custom",
            tokenizer: "keyword",
            filter: ["lowercase", "trim"],
          },
        },
      },
    },
    mappings: {
      properties: {
        id: { type: "keyword" },
        fullName: { type: "text", analyzer: "talent_text_analyzer", fields: { raw: { type: "keyword" } } },
        email: { type: "keyword" },
        phone: { type: "keyword" },
        headline: { type: "text", analyzer: "talent_text_analyzer" },
        city: { type: "text", analyzer: "talent_city_analyzer", fields: { raw: { type: "keyword" } } },
        cityNormalized: { type: "keyword" },
        summary: { type: "text", analyzer: "talent_text_analyzer" },
        skills: { type: "text", analyzer: "talent_text_analyzer", fields: { raw: { type: "keyword", normalizer: "lowercase" } } },
        experienceText: { type: "text", analyzer: "talent_text_analyzer" },
        experienceYears: { type: "float" },
        expectedCtcLakhs: { type: "float" },
        currentCtcLakhs: { type: "float" },
        noticePeriod: { type: "text", fields: { raw: { type: "keyword" } } },
        resumeTitle: { type: "text", analyzer: "talent_text_analyzer" },
        targetRole: { type: "text", analyzer: "talent_text_analyzer" },
        resumeText: { type: "text", analyzer: "talent_text_analyzer" },
        hasResume: { type: "boolean" },
        hasPhone: { type: "boolean" },
        hasEmail: { type: "boolean" },
        visibilityMode: { type: "keyword" },
        blockedCompanies: { type: "keyword" },
        allowRecruiterDirectView: { type: "boolean" },
        allowAiMatching: { type: "boolean" },
        linkedOrgIds: { type: "keyword" },
        createdAt: { type: "date" },
        updatedAt: { type: "date" },
      },
    },
  };

  const created = await osRequest(cfg, "PUT", `/${encodeURIComponent(cfg.index)}`, indexDefinition);
  if (!created.ok) return { ok: false, error: created.error };
  await ensureOpenSearchAlias(cfg.index);
  return { ok: true, created: true };
}

/**
 * Atomically points the configured read alias (e.g. `candidates_live`) at `targetIndex`
 * to support zero-downtime blue/green reindexing.
 */
export async function ensureOpenSearchAlias(targetIndex?: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = getOpenSearchConfig();
  if (!cfg) return { ok: false, error: "OPENSEARCH_URL is not configured" };
  const indexName = targetIndex || cfg.index;
  const existing = await osRequest(cfg, "GET", `/_alias/${encodeURIComponent(cfg.alias)}`);
  const actions: Array<Record<string, unknown>> = [];
  if (existing.ok) {
    actions.push({ remove: { index: "*", alias: cfg.alias } });
  }
  actions.push({ add: { index: indexName, alias: cfg.alias } });
  const res = await osRequest(cfg, "POST", "/_aliases", { actions });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function indexCandidateInOpenSearch(doc: OpenSearchCandidateDoc): Promise<{ ok: boolean; error?: string }> {
  const cfg = getOpenSearchConfig();
  if (!cfg) return { ok: false, error: "OPENSEARCH_URL is not configured" };
  const res = await osRequest(cfg, "PUT", `/${encodeURIComponent(cfg.index)}/_doc/${encodeURIComponent(doc.id)}`, doc);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function bulkIndexCandidatesInOpenSearch(
  docs: OpenSearchCandidateDoc[],
): Promise<{ ok: boolean; indexed: number; failed: number; error?: string }> {
  const cfg = getOpenSearchConfig();
  if (!cfg) return { ok: false, indexed: 0, failed: docs.length, error: "OPENSEARCH_URL is not configured" };
  if (docs.length === 0) return { ok: true, indexed: 0, failed: 0 };

  const lines: string[] = [];
  for (const doc of docs) {
    lines.push(JSON.stringify({ index: { _index: cfg.index, _id: doc.id } }));
    lines.push(JSON.stringify(doc));
  }
  const ndjson = `${lines.join("\n")}\n`;
  const res = await osRequest<{ errors?: boolean; items?: Array<{ index?: { error?: unknown } }> }>(
    cfg,
    "POST",
    "/_bulk",
    undefined,
    ndjson,
  );
  if (!res.ok || !res.data) {
    return { ok: false, indexed: 0, failed: docs.length, error: res.error };
  }
  const items = res.data.items ?? [];
  const failed = items.filter((item) => Boolean(item.index?.error)).length;
  return { ok: failed === 0, indexed: docs.length - failed, failed };
}

export async function deleteCandidateFromOpenSearch(candidateId: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = getOpenSearchConfig();
  if (!cfg) return { ok: false, error: "OPENSEARCH_URL is not configured" };
  const res = await osRequest(cfg, "DELETE", `/${encodeURIComponent(cfg.index)}/_doc/${encodeURIComponent(candidateId)}`);
  if (res.ok || res.status === 404) return { ok: true };
  return { ok: false, error: res.error };
}

/**
 * Pure DSL builder exported for unit testing.
 */
export function buildOpenSearchQueryBody(params: OpenSearchQueryParams): Record<string, unknown> {
  const must: unknown[] = [];
  const filter: unknown[] = [];
  const mustNot: unknown[] = [];

  const searchFields =
    params.searchIn === "headline"
      ? ["fullName^2", "headline^4", "resumeTitle^3", "targetRole^3"]
      : params.searchIn === "skills"
        ? ["skills^5"]
        : params.searchIn === "experience"
          ? ["experienceText^3", "summary^2"]
          : ["skills^5", "headline^4", "targetRole^3", "resumeTitle^2", "fullName^2", "experienceText^1.5", "summary^1.5", "resumeText", "city"];

  const q = (params.query ?? "").trim();
  if (q) {
    if (params.booleanMode) {
      must.push({
        query_string: {
          query: sanitizeLuceneQuery(q),
          fields: searchFields,
          default_operator: "AND",
          lenient: false,
        },
      });
    } else {
      must.push({
        multi_match: {
          query: q,
          fields: searchFields,
          operator: params.mandatory ? "and" : "or",
          fuzziness: "AUTO",
          prefix_length: 1,
        },
      });
    }
  }

  for (const term of params.excludeTerms ?? []) {
    if (term.trim()) {
      mustNot.push({
        multi_match: {
          query: term.trim(),
          fields: ["skills", "headline", "experienceText", "summary", "resumeText", "fullName"],
        },
      });
    }
  }

  for (const skill of params.requiredSkills ?? []) {
    if (skill.trim()) {
      filter.push({
        multi_match: {
          query: skill.trim(),
          fields: ["skills^3", "headline", "experienceText", "resumeText"],
        },
      });
    }
  }

  if (params.locationTerms && params.locationTerms.length > 0) {
    const locFields = params.includeRelocate ? ["city", "summary", "resumeText"] : ["city"];
    filter.push({
      bool: {
        should: params.locationTerms.map((loc) => ({
          multi_match: { query: loc, fields: locFields },
        })),
        minimum_should_match: 1,
      },
    });
  }

  for (const exLoc of params.excludeLocationTerms ?? []) {
    if (exLoc.trim()) {
      mustNot.push({ match: { city: exLoc.trim() } });
    }
  }

  if (params.minExp != null || params.maxExp != null) {
    const hasMin = params.minExp != null && Number.isFinite(params.minExp);
    const hasMax = params.maxExp != null && Number.isFinite(params.maxExp);
    const range: Record<string, number> = {};
    if (hasMin) range.gte = params.minExp as number;
    if (hasMax) range.lte = params.maxExp as number;
    if (!hasMin && hasMax) {
      filter.push({
        bool: {
          should: [
            { range: { experienceYears: range } },
            { bool: { must_not: { exists: { field: "experienceYears" } } } },
          ],
          minimum_should_match: 1,
        },
      });
    } else {
      filter.push({ range: { experienceYears: range } });
    }
  }

  if (params.minSalary != null || params.maxSalary != null) {
    const range: Record<string, number> = {};
    if (params.minSalary != null && Number.isFinite(params.minSalary)) range.gte = params.minSalary;
    if (params.maxSalary != null && Number.isFinite(params.maxSalary)) range.lte = params.maxSalary;
    if (params.includeNoSalary) {
      filter.push({
        bool: {
          should: [
            { range: { expectedCtcLakhs: range } },
            { range: { currentCtcLakhs: range } },
            {
              bool: {
                must_not: [
                  { exists: { field: "expectedCtcLakhs" } },
                  { exists: { field: "currentCtcLakhs" } },
                ],
              },
            },
          ],
          minimum_should_match: 1,
        },
      });
    } else {
      filter.push({
        bool: {
          should: [
            { range: { expectedCtcLakhs: range } },
            { range: { currentCtcLakhs: range } },
          ],
          minimum_should_match: 1,
        },
      });
    }
  }

  if (params.activeInDays && Number.isFinite(params.activeInDays) && params.activeInDays > 0) {
    filter.push({
      range: { updatedAt: { gte: `now-${Math.floor(params.activeInDays)}d/d` } },
    });
  }

  if (params.verifiedMobile) filter.push({ term: { hasPhone: true } });
  if (params.verifiedEmail) filter.push({ term: { hasEmail: true } });
  if (params.attachedResume) filter.push({ term: { hasResume: true } });

  if (params.company?.trim()) {
    filter.push({
      multi_match: { query: params.company.trim(), fields: ["experienceText^3", "resumeText"] },
    });
  }
  for (const exComp of params.excludeCompanyTerms ?? []) {
    if (exComp.trim()) {
      mustNot.push({
        multi_match: { query: exComp.trim(), fields: ["experienceText"] },
      });
    }
  }
  if (params.designation?.trim()) {
    filter.push({
      multi_match: { query: params.designation.trim(), fields: ["headline^3", "experienceText"] },
    });
  }
  if (params.education?.trim()) {
    filter.push({
      multi_match: { query: params.education.trim(), fields: ["resumeText", "summary", "experienceText"] },
    });
  }

  if (params.noticePeriodTerms && params.noticePeriodTerms.length > 0) {
    filter.push({
      bool: {
        should: params.noticePeriodTerms.map((np) => ({ match: { noticePeriod: np } })),
        minimum_should_match: 1,
      },
    });
  }

  // Enforce DPDP visibility rules directly in OpenSearch filter context.
  // For direct recruiter searches, candidates who already applied to the caller's
  // org remain visible even if they later switched to stealth/private (matching PostgreSQL).
  if (!params.isSuperAdmin) {
    const dpdpMustNot: unknown[] = [
      { terms: { visibilityMode: ["private", "hidden", "stealth"] } },
    ];
    if (params.requireDirectView) {
      dpdpMustNot.push({ term: { allowRecruiterDirectView: false } });
    }
    if (params.callerOrgName?.trim()) {
      const normalizedOrg = params.callerOrgName.trim().toLowerCase().replace(/[*?\\]/g, "\\$&");
      // Always enforce blockedCompanies in top-level must_not so linkedOrgIds cannot bypass it.
      mustNot.push({
        wildcard: {
          blockedCompanies: {
            value: `*${normalizedOrg}*`,
            case_insensitive: true,
          },
        },
      });
    }
    if (params.requireAiMatching) {
      mustNot.push(...dpdpMustNot, { term: { allowAiMatching: false } });
    } else if (params.callerOrgId?.trim()) {
      filter.push({
        bool: {
          should: [
            { term: { linkedOrgIds: params.callerOrgId.trim() } },
            { bool: { must_not: dpdpMustNot } },
          ],
          minimum_should_match: 1,
        },
      });
    } else {
      mustNot.push(...dpdpMustNot);
    }
  }

  const offset = Math.max(0, params.offset ?? 0);
  const limit = Math.min(100, Math.max(1, params.limit ?? 60));
  const useSearchAfter = Array.isArray(params.searchAfter) && params.searchAfter.length > 0;

  return {
    ...(useSearchAfter ? { search_after: params.searchAfter } : { from: offset }),
    size: limit,
    track_total_hits: true,
    _source: false,
    query: {
      bool: {
        must: must.length > 0 ? must : [{ match_all: {} }],
        filter,
        must_not: mustNot,
      },
    },
    highlight: {
      fields: {
        headline: { number_of_fragments: 1, fragment_size: 120 },
        summary: { number_of_fragments: 1, fragment_size: 160 },
        resumeText: { number_of_fragments: 1, fragment_size: 160 },
      },
    },
    sort: q
      ? [{ _score: "desc" }, { updatedAt: "desc" }, { id: "asc" }]
      : [{ updatedAt: "desc" }, { id: "desc" }],
    ...(params.includeFacets
      ? {
          aggs: {
            cities: { terms: { field: "cityNormalized", size: 15 } },
            skills: { terms: { field: "skills.raw", size: 20 } },
            noticePeriods: { terms: { field: "noticePeriod.raw", size: 10 } },
            experienceBuckets: {
              range: {
                field: "experienceYears",
                ranges: [
                  { key: "0-2 yrs", to: 2 },
                  { key: "2-5 yrs", from: 2, to: 5 },
                  { key: "5-10 yrs", from: 5, to: 10 },
                  { key: "10+ yrs", from: 10 },
                ],
              },
            },
          },
        }
      : {}),
  };
}

export async function searchOpenSearch(params: OpenSearchQueryParams): Promise<OpenSearchResult | null> {
  const cfg = getOpenSearchConfig();
  if (!cfg) return null;

  const body = buildOpenSearchQueryBody(params);
  const res = await osRequest<{
    took?: number;
    hits?: {
      total?: { value?: number } | number;
      hits?: Array<{
        _id: string;
        _score?: number | null;
        sort?: Array<string | number>;
        highlight?: Record<string, string[]>;
      }>;
    };
    aggregations?: {
      cities?: { buckets?: Array<{ key: string; doc_count: number }> };
      skills?: { buckets?: Array<{ key: string; doc_count: number }> };
      noticePeriods?: { buckets?: Array<{ key: string; doc_count: number }> };
      experienceBuckets?: { buckets?: Array<{ key: string; doc_count: number }> };
    };
  }>(cfg, "POST", `/${encodeURIComponent(cfg.alias)}/_search`, body);

  if (!res.ok || !res.data?.hits) return null;

  const rawTotal = res.data.hits.total;
  const total = typeof rawTotal === "number" ? rawTotal : (rawTotal?.value ?? 0);
  const hits: OpenSearchHit[] = (res.data.hits.hits ?? []).map((h) => {
    const snippet =
      h.highlight?.headline?.[0] ??
      h.highlight?.summary?.[0] ??
      h.highlight?.resumeText?.[0] ??
      undefined;
    return {
      id: h._id,
      score: typeof h._score === "number" ? h._score : 0,
      highlight: snippet,
      sort: h.sort,
    };
  });

  const aggs = res.data.aggregations;
  const facets: OpenSearchFacets | undefined =
    params.includeFacets && aggs
      ? {
          cities: (aggs.cities?.buckets ?? []).map((b) => ({ key: String(b.key), count: b.doc_count })),
          skills: (aggs.skills?.buckets ?? []).map((b) => ({ key: String(b.key), count: b.doc_count })),
          noticePeriods: (aggs.noticePeriods?.buckets ?? []).map((b) => ({
            key: String(b.key),
            count: b.doc_count,
          })),
          experienceBuckets: (aggs.experienceBuckets?.buckets ?? []).map((b) => ({
            key: String(b.key),
            count: b.doc_count,
          })),
        }
      : undefined;

  return {
    total,
    hits,
    tookMs: res.data.took ?? 0,
    nextCursor: hits.length > 0 ? hits[hits.length - 1].sort : undefined,
    facets,
  };
}

export async function checkOpenSearchHealth(): Promise<{
  configured: boolean;
  healthy: boolean;
  clusterStatus: string | null;
  indexExists: boolean;
  docCount: number | null;
  latencyMs: number | null;
  circuitBreaker: CircuitBreakerSnapshot;
  error?: string;
}> {
  const cfg = getOpenSearchConfig();
  if (!cfg) {
    return {
      configured: false,
      healthy: false,
      clusterStatus: null,
      indexExists: false,
      docCount: null,
      latencyMs: null,
      circuitBreaker: openSearchBreaker.snapshot(),
    };
  }
  const start = Date.now();
  const health = await osRequest<{ status?: string }>(cfg, "GET", "/_cluster/health", undefined, undefined, {
    skipBreaker: true,
  });
  const latencyMs = Date.now() - start;
  if (!health.ok) {
    return {
      configured: true,
      healthy: false,
      clusterStatus: null,
      indexExists: false,
      docCount: null,
      latencyMs,
      circuitBreaker: openSearchBreaker.snapshot(),
      error: health.error,
    };
  }

  const count = await osRequest<{ count?: number }>(
    cfg,
    "GET",
    `/${encodeURIComponent(cfg.index)}/_count`,
    undefined,
    undefined,
    { skipBreaker: true },
  );
  const clusterStatus = health.data?.status ?? "unknown";
  return {
    configured: true,
    healthy: clusterStatus !== "red",
    clusterStatus,
    indexExists: count.ok,
    docCount: count.ok ? (count.data?.count ?? 0) : null,
    latencyMs,
    circuitBreaker: openSearchBreaker.snapshot(),
  };
}
