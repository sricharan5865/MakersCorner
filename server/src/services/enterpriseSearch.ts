import prisma, { getReadReplicaStatus, prismaRead } from "../lib/prisma";
import { isCandidateDiscoverableToOrg, type CandidatePrivacyPrefs } from "../lib/privacy";
import { parseExperienceYears, parseSalaryLacs } from "../lib/postgresKeywordSearch";
import { embedText, getEmbeddingMetadata } from "./embeddingService";
import { getEffectiveAISettings } from "./aiProvider";
import {
  bulkIndexCandidatesInOpenSearch,
  checkOpenSearchHealth,
  deleteCandidateFromOpenSearch,
  ensureOpenSearchIndex,
  indexCandidateInOpenSearch,
  isOpenSearchConfigured,
  searchOpenSearch,
  type OpenSearchCandidateDoc,
  type OpenSearchQueryParams,
} from "./openSearchService";
import {
  checkQdrantHealth,
  deleteCandidateChunksFromQdrant,
  ensureQdrantCollection,
  isQdrantConfigured,
  searchQdrantVectors,
  upsertResumeChunksInQdrant,
  type QdrantChunkInput,
} from "./qdrantService";

const RRF_K = 60;

function extractPrivacyFlags(privacyJson: unknown): {
  visibilityMode: string;
  blockedCompanies: string[];
  allowRecruiterDirectView: boolean;
  allowAiMatching: boolean;
} {
  if (!privacyJson || typeof privacyJson !== "object") {
    return {
      visibilityMode: "active",
      blockedCompanies: [],
      allowRecruiterDirectView: true,
      allowAiMatching: true,
    };
  }
  const prefs = privacyJson as CandidatePrivacyPrefs;
  return {
    visibilityMode:
      typeof prefs.visibilityMode === "string" && prefs.visibilityMode.trim()
        ? prefs.visibilityMode.trim().toLowerCase()
        : "active",
    blockedCompanies: Array.isArray(prefs.blockedCompanies)
      ? prefs.blockedCompanies
          .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
          .map((c) => c.trim().toLowerCase())
      : [],
    allowRecruiterDirectView: prefs.dpdpConsents?.allowRecruiterDirectView !== false,
    allowAiMatching: prefs.dpdpConsents?.allowAiMatching !== false,
  };
}

export function buildOpenSearchDocFromCandidate(c: {
  id: string;
  phone: string;
  headline: string;
  city: string;
  summary: string;
  skills: string[];
  experienceJson: unknown;
  currentCtc: string;
  expectedCtc: string;
  noticePeriod: string;
  resumeText: string;
  privacyJson: unknown;
  createdAt: Date;
  updatedAt: Date;
  user: { fullName: string; email: string };
  resumes: Array<{
    id: string;
    title: string;
    targetRole: string;
    primarySkills: string[];
    extractedText: string;
  }>;
  applications?: Array<{ job: { organizationId: string } }>;
}): OpenSearchCandidateDoc {
  const defResume = c.resumes[0] ?? null;
  const expArr = Array.isArray(c.experienceJson) ? c.experienceJson : [];
  const experienceText = expArr
    .map((e: unknown) => {
      if (!e || typeof e !== "object") return "";
      return Object.values(e as Record<string, unknown>)
        .filter((v) => typeof v === "string" || typeof v === "number")
        .join(" ");
    })
    .join(" ");
  const skills = c.skills.length > 0 ? c.skills : defResume?.primarySkills ?? [];
  const privacy = extractPrivacyFlags(c.privacyJson);

  return {
    id: c.id,
    fullName: c.user.fullName,
    email: c.user.email,
    phone: c.phone || "",
    headline: c.headline || defResume?.targetRole || "Candidate",
    city: c.city || "",
    cityNormalized: (c.city || "").trim().toLowerCase(),
    summary: c.summary || "",
    skills,
    experienceText,
    experienceYears: parseExperienceYears(c.headline || "", c.summary || "", c.experienceJson),
    expectedCtcLakhs: parseSalaryLacs(c.expectedCtc || ""),
    currentCtcLakhs: parseSalaryLacs(c.currentCtc || ""),
    noticePeriod: c.noticePeriod || "",
    resumeTitle: defResume?.title ?? "",
    targetRole: defResume?.targetRole ?? "",
    resumeText: `${c.resumeText || ""}\n${defResume?.extractedText || ""}`.trim().slice(0, 40_000),
    hasResume: Boolean(defResume || c.resumeText),
    hasPhone: Boolean(c.phone),
    hasEmail: Boolean(c.user.email),
    visibilityMode: privacy.visibilityMode,
    blockedCompanies: privacy.blockedCompanies,
    allowRecruiterDirectView: privacy.allowRecruiterDirectView,
    allowAiMatching: privacy.allowAiMatching,
    linkedOrgIds: Array.from(new Set((c.applications ?? []).map((a) => a.job.organizationId).filter(Boolean))),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export async function syncCandidateToSearchBackends(candidateId: string): Promise<{
  opensearch: { skipped: boolean; ok: boolean; error?: string };
  qdrant: { skipped: boolean; ok: boolean; upserted?: number; error?: string };
}> {
  const osConfigured = isOpenSearchConfigured();
  const qdrantConfigured = isQdrantConfigured();
  if (!osConfigured && !qdrantConfigured) {
    return {
      opensearch: { skipped: true, ok: true },
      qdrant: { skipped: true, ok: true },
    };
  }

  const candidate = await prismaRead.candidateProfile.findUnique({
    where: { id: candidateId },
    include: {
      user: { select: { fullName: true, email: true } },
      resumes: {
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
        take: 1,
        select: {
          id: true,
          title: true,
          targetRole: true,
          primarySkills: true,
          extractedText: true,
        },
      },
      resumeChunks: {
        select: {
          resumeId: true,
          section: true,
          text: true,
          embedding: true,
        },
      },
      applications: {
        select: { job: { select: { organizationId: true } } },
      },
    },
  });

  if (!candidate) {
    // Guard against read-replica lag deleting a newly created candidate.
    const existsOnPrimary = await prisma.candidateProfile.findUnique({
      where: { id: candidateId },
      select: { id: true },
    });
    if (!existsOnPrimary) {
      await deleteCandidateFromSearchBackends(candidateId);
    }
    return {
      opensearch: { skipped: !osConfigured, ok: true },
      qdrant: { skipped: !qdrantConfigured, ok: true },
    };
  }

  const doc = buildOpenSearchDocFromCandidate(candidate);
  let osResult: { skipped: boolean; ok: boolean; error?: string } = { skipped: true, ok: true };
  if (osConfigured) {
    const r = await indexCandidateInOpenSearch(doc);
    osResult = { skipped: false, ok: r.ok, error: r.error };
  }

  let qdrantResult: { skipped: boolean; ok: boolean; upserted?: number; error?: string } = {
    skipped: true,
    ok: true,
  };
  if (qdrantConfigured) {
    const privacy = extractPrivacyFlags(candidate.privacyJson);
    const chunks: QdrantChunkInput[] = [];
    const { getEffectiveAISettings } = await import("./aiProvider");
    const embedSettings = await getEffectiveAISettings(
      candidate.applications[0]?.job.organizationId ?? null,
    );
    if (candidate.resumeChunks.length > 0) {
      const embedMeta = getEmbeddingMetadata(embedSettings);
      for (const ch of candidate.resumeChunks) {
        const vec = Array.isArray(ch.embedding) ? (ch.embedding as number[]) : [];
        if (vec.length === 0) continue;
        chunks.push({
          candidateId: candidate.id,
          resumeId: ch.resumeId,
          section: ch.section,
          text: ch.text,
          vector: vec,
          embeddingModel: vec.length === embedMeta.dim ? embedMeta.model : `dim-${vec.length}`,
          skills: doc.skills,
          city: doc.cityNormalized,
          visibilityMode: privacy.visibilityMode,
          blockedCompanies: privacy.blockedCompanies,
          allowAiMatching: privacy.allowAiMatching,
        });
      }
    } else if (doc.headline || doc.skills.length > 0 || doc.resumeText) {
      const summaryText = `${doc.headline} Skills: ${doc.skills.join(", ")} ${doc.summary} ${doc.resumeText}`.slice(
        0,
        2000,
      );
      const vector = await embedText(summaryText, embedSettings);
      const embedMeta = getEmbeddingMetadata(embedSettings);
      chunks.push({
        candidateId: candidate.id,
        resumeId: candidate.resumes[0]?.id ?? null,
        section: "profile_summary",
        text: summaryText.slice(0, 1200),
        vector,
        embeddingModel: embedMeta.model,
        skills: doc.skills,
        city: doc.cityNormalized,
        visibilityMode: privacy.visibilityMode,
        blockedCompanies: privacy.blockedCompanies,
        allowAiMatching: privacy.allowAiMatching,
      });
    }
    if (chunks.length > 0) {
      const r = await upsertResumeChunksInQdrant(chunks);
      if (r.ok) {
        await deleteCandidateChunksFromQdrant(candidate.id, chunks.map((ch) => ({
          candidateId: ch.candidateId,
          resumeId: ch.resumeId,
          section: ch.section,
        })));
      }
      qdrantResult = { skipped: false, ok: r.ok, upserted: r.upserted, error: r.error };
    } else {
      await deleteCandidateChunksFromQdrant(candidate.id);
      qdrantResult = { skipped: false, ok: true, upserted: 0 };
    }
  }

  return { opensearch: osResult, qdrant: qdrantResult };
}

export async function deleteCandidateFromSearchBackends(candidateId: string): Promise<void> {
  await Promise.all([
    isOpenSearchConfigured() ? deleteCandidateFromOpenSearch(candidateId) : Promise.resolve(),
    isQdrantConfigured() ? deleteCandidateChunksFromQdrant(candidateId) : Promise.resolve(),
  ]);
}

/**
 * Bulk-sync a specific list of candidate IDs using OpenSearch `_bulk` and
 * batched Qdrant upserts (much faster than single-doc writes on imports).
 */
export async function bulkSyncCandidatesToSearchBackends(candidateIds: string[]): Promise<{
  opensearchIndexed: number;
  qdrantUpserted: number;
  deleted: number;
}> {
  const uniqueIds = Array.from(new Set(candidateIds.filter(Boolean)));
  if (uniqueIds.length === 0) return { opensearchIndexed: 0, qdrantUpserted: 0, deleted: 0 };

  const osEnabled = isOpenSearchConfigured();
  const qdrantEnabled = isQdrantConfigured();
  if (!osEnabled && !qdrantEnabled) return { opensearchIndexed: 0, qdrantUpserted: 0, deleted: 0 };

  const rows = await prismaRead.candidateProfile.findMany({
    where: { id: { in: uniqueIds } },
    include: {
      user: { select: { fullName: true, email: true } },
      resumes: {
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
        take: 1,
        select: { id: true, title: true, targetRole: true, primarySkills: true, extractedText: true },
      },
      resumeChunks: {
        select: { resumeId: true, section: true, text: true, embedding: true },
      },
      applications: {
        select: { job: { select: { organizationId: true } } },
      },
    },
  });

  const foundIds = new Set(rows.map((r) => r.id));
  const missingIds = uniqueIds.filter((id) => !foundIds.has(id));
  for (const id of missingIds) {
    await deleteCandidateFromSearchBackends(id);
  }

  let opensearchIndexed = 0;
  if (osEnabled && rows.length > 0) {
    const docs = rows.map((c) => buildOpenSearchDocFromCandidate(c));
    const bulkRes = await bulkIndexCandidatesInOpenSearch(docs);
    opensearchIndexed = bulkRes.indexed;
  }

  let qdrantUpserted = 0;
  if (qdrantEnabled && rows.length > 0) {
    const chunks: QdrantChunkInput[] = [];
    const { getEffectiveAISettings } = await import("./aiProvider");
    const settingsCache = new Map<string, Awaited<ReturnType<typeof getEffectiveAISettings>>>();
    const getCachedSettings = async (orgId: string | null) => {
      const key = orgId ?? "__global__";
      if (!settingsCache.has(key)) {
        settingsCache.set(key, await getEffectiveAISettings(orgId));
      }
      return settingsCache.get(key)!;
    };
    for (const c of rows) {
      const embedSettings = await getCachedSettings(c.applications[0]?.job.organizationId ?? null);
      const embedMeta = getEmbeddingMetadata(embedSettings);
      const privacy = extractPrivacyFlags(c.privacyJson);
      const skills = c.skills.length > 0 ? c.skills : c.resumes[0]?.primarySkills ?? [];
      if (c.resumeChunks.length > 0) {
        for (const ch of c.resumeChunks) {
          const vec = Array.isArray(ch.embedding) ? (ch.embedding as number[]) : [];
          if (vec.length === 0) continue;
          chunks.push({
            candidateId: c.id,
            resumeId: ch.resumeId,
            section: ch.section,
            text: ch.text,
            vector: vec,
            embeddingModel: vec.length === embedMeta.dim ? embedMeta.model : `dim-${vec.length}`,
            skills,
            city: (c.city || "").trim().toLowerCase(),
            visibilityMode: privacy.visibilityMode,
            blockedCompanies: privacy.blockedCompanies,
            allowAiMatching: privacy.allowAiMatching,
          });
        }
      } else if (c.headline || skills.length > 0 || c.resumeText) {
        const summaryText = `${c.headline} Skills: ${skills.join(", ")} ${c.summary} ${c.resumeText}`.slice(0, 2000);
        const vector = await embedText(summaryText, embedSettings);
        chunks.push({
          candidateId: c.id,
          resumeId: c.resumes[0]?.id ?? null,
          section: "profile_summary",
          text: summaryText.slice(0, 1200),
          vector,
          embeddingModel: embedMeta.model,
          skills,
          city: (c.city || "").trim().toLowerCase(),
          visibilityMode: privacy.visibilityMode,
          blockedCompanies: privacy.blockedCompanies,
          allowAiMatching: privacy.allowAiMatching,
        });
      }
    }
    if (chunks.length > 0) {
      const r = await upsertResumeChunksInQdrant(chunks);
      if (r.ok) {
        qdrantUpserted = r.upserted;
        const byCandidate = new Map<string, Array<{ candidateId: string; resumeId: string | null; section: string }>>();
        for (const ch of chunks) {
          const arr = byCandidate.get(ch.candidateId) ?? [];
          arr.push({ candidateId: ch.candidateId, resumeId: ch.resumeId, section: ch.section });
          byCandidate.set(ch.candidateId, arr);
        }
        for (const [cid, keep] of byCandidate.entries()) {
          await deleteCandidateChunksFromQdrant(cid, keep);
        }
      }
    }
  }

  return { opensearchIndexed, qdrantUpserted, deleted: missingIds.length };
}

export interface RrfFusedHit {
  id: string;
  rrfScore: number;
  bm25Score: number;
  vectorScore: number;
  bm25Rank: number | null;
  vectorRank: number | null;
  snippet?: string;
}

/**
 * Reciprocal Rank Fusion (RRF, k = 60) combining OpenSearch BM25F hits
 * and Qdrant semantic vector hits. Pure function exported for unit testing.
 */
export function fuseResultsWithRrf(
  bm25Hits: Array<{ id: string; score: number; highlight?: string }>,
  vectorHits: Array<{ candidateId: string; score: number; text?: string }>,
  k = RRF_K,
): RrfFusedHit[] {
  const map = new Map<string, RrfFusedHit>();

  bm25Hits.forEach((hit, idx) => {
    const rank = idx + 1;
    const prev = map.get(hit.id);
    const rrf = 1 / (k + rank);
    if (prev) {
      prev.rrfScore += rrf;
      prev.bm25Score = hit.score;
      prev.bm25Rank = rank;
      if (!prev.snippet && hit.highlight) prev.snippet = hit.highlight;
    } else {
      map.set(hit.id, {
        id: hit.id,
        rrfScore: rrf,
        bm25Score: hit.score,
        vectorScore: 0,
        bm25Rank: rank,
        vectorRank: null,
        snippet: hit.highlight,
      });
    }
  });

  vectorHits.forEach((hit, idx) => {
    const rank = idx + 1;
    const prev = map.get(hit.candidateId);
    const rrf = 1 / (k + rank);
    if (prev) {
      prev.rrfScore += rrf;
      prev.vectorScore = hit.score;
      prev.vectorRank = rank;
      if (!prev.snippet && hit.text) prev.snippet = hit.text.slice(0, 220);
    } else {
      map.set(hit.candidateId, {
        id: hit.candidateId,
        rrfScore: rrf,
        bm25Score: 0,
        vectorScore: hit.score,
        bm25Rank: null,
        vectorRank: rank,
        snippet: hit.text?.slice(0, 220),
      });
    }
  });

  return Array.from(map.values()).sort((a, b) => b.rrfScore - a.rrfScore);
}

export async function runHybridEnterpriseSearch(params: {
  query: string;
  organizationId?: string | null;
  isSuperAdmin?: boolean;
  city?: string | null;
  limit?: number;
  searchParams?: Partial<OpenSearchQueryParams>;
}): Promise<{
  engine: "hybrid-opensearch-qdrant" | "opensearch-only" | "qdrant-only" | "unavailable";
  results: Array<{
    candidateId: string;
    fullName: string;
    email: string;
    headline: string;
    city: string;
    skills: string[];
    noticePeriod: string;
    score: number;
    bm25Score: number;
    vectorScore: number;
    rrfScore: number;
    snippet: string;
  }>;
  tookMs: number;
}> {
  const start = Date.now();
  const limit = Math.min(50, Math.max(1, params.limit ?? 20));
  const osConfigured = isOpenSearchConfigured();
  const qdrantConfigured = isQdrantConfigured();
  if (!osConfigured && !qdrantConfigured) {
    return { engine: "unavailable", results: [], tookMs: Date.now() - start };
  }

  const callerOrg = params.organizationId
    ? await prismaRead.organization.findUnique({
        where: { id: params.organizationId },
        select: { name: true },
      })
    : null;

  const settings = await getEffectiveAISettings(params.organizationId);
  const queryVec = qdrantConfigured ? await embedText(params.query, settings) : [];
  const queryEmbedMeta = getEmbeddingMetadata(settings);

  const [osRes, qdrantRes] = await Promise.all([
    osConfigured
      ? searchOpenSearch({
          ...params.searchParams,
          query: params.query,
          locationTerms: params.city ? [params.city] : params.searchParams?.locationTerms,
          callerOrgId: params.organizationId,
          callerOrgName: callerOrg?.name,
          isSuperAdmin: params.isSuperAdmin,
          requireAiMatching: true,
          requireDirectView: true,
          limit: limit * 2,
          offset: 0,
        })
      : Promise.resolve(null),
    qdrantConfigured
      ? searchQdrantVectors({
          vector: queryVec,
          embeddingModel: queryEmbedMeta.model,
          limit: limit * 2,
          callerOrgName: callerOrg?.name,
          isSuperAdmin: params.isSuperAdmin,
          city: params.city,
        })
      : Promise.resolve(null),
  ]);

  if (!osRes && !qdrantRes) {
    return { engine: "unavailable", results: [], tookMs: Date.now() - start };
  }

  const fused = fuseResultsWithRrf(osRes?.hits ?? [], qdrantRes ?? []);
  if (fused.length === 0) {
    const engine = osRes && qdrantRes ? "hybrid-opensearch-qdrant" : osRes ? "opensearch-only" : "qdrant-only";
    return { engine, results: [], tookMs: Date.now() - start };
  }

  // S-016: Walk fused hits in batches until `limit` discoverable candidates are collected
  // instead of truncating at `limit * 2` before privacy filtering.
  const results: Array<{
    candidateId: string;
    fullName: string;
    email: string;
    headline: string;
    city: string;
    skills: string[];
    noticePeriod: string;
    score: number;
    bm25Score: number;
    vectorScore: number;
    rrfScore: number;
    snippet: string;
  }> = [];

  const batchSize = Math.max(limit, 20);
  const maxRrf = 2 / (RRF_K + 1);

  for (let i = 0; i < fused.length && results.length < limit; i += batchSize) {
    const batchHits = fused.slice(i, i + batchSize);
    const batchIds = batchHits.map((h) => h.id);
    const rows = await prismaRead.candidateProfile.findMany({
      where: { id: { in: batchIds } },
      take: batchIds.length,
      include: {
        user: { select: { fullName: true, email: true } },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));

    for (const hit of batchHits) {
      if (results.length >= limit) break;
      const c = byId.get(hit.id);
      if (!c) continue;
      if (
        !params.isSuperAdmin &&
        !isCandidateDiscoverableToOrg(c.privacyJson, callerOrg?.name, {
          requireAiMatching: true,
          requireTalentPool: true,
        })
      ) {
        continue;
      }
      const normalizedScore = Math.min(99, Math.round((hit.rrfScore / maxRrf) * 100));
      results.push({
        candidateId: c.id,
        fullName: c.user.fullName,
        email: c.user.email,
        headline: c.headline || "Candidate",
        city: c.city || "",
        skills: c.skills,
        noticePeriod: c.noticePeriod || "",
        score: normalizedScore,
        bm25Score: Math.round(hit.bm25Score * 1000) / 1000,
        vectorScore: Math.round(hit.vectorScore * 1000) / 1000,
        rrfScore: Math.round(hit.rrfScore * 10000) / 10000,
        snippet: (hit.snippet || c.summary || c.resumeText || "").slice(0, 220),
      });
    }
  }

  const engine =
    osRes && qdrantRes ? "hybrid-opensearch-qdrant" : osRes ? "opensearch-only" : "qdrant-only";
  return { engine, results, tookMs: Date.now() - start };
}

export async function getEnterpriseSearchStatus() {
  const [readReplica, opensearch, qdrant, candidateCount, chunkCount] = await Promise.all([
    getReadReplicaStatus(),
    checkOpenSearchHealth(),
    checkQdrantHealth(),
    prismaRead.candidateProfile.count(),
    prismaRead.resumeChunk.count(),
  ]);

  const activeMode =
    opensearch.healthy && qdrant.healthy
      ? "enterprise-hybrid (OpenSearch + Qdrant)"
      : opensearch.healthy
        ? "opensearch-bm25"
        : qdrant.healthy
          ? "qdrant-vector"
          : readReplica.mode === "dedicated-replica"
            ? "postgres-read-replica"
            : "postgres-primary";

  return {
    activeMode,
    corpus: { candidateCount, chunkCount },
    readReplica,
    opensearch,
    qdrant,
  };
}

export async function backfillEnterpriseSearchIndexes(batchSize = 100): Promise<{
  ok: boolean;
  totalScanned: number;
  opensearch: { enabled: boolean; indexed: number; failed: number; error?: string };
  qdrant: { enabled: boolean; upserted: number; failed: number; error?: string };
  durationMs: number;
}> {
  const start = Date.now();
  const osEnabled = isOpenSearchConfigured();
  const qdrantEnabled = isQdrantConfigured();

  let osError: string | undefined;
  let qdrantError: string | undefined;
  if (osEnabled) {
    const init = await ensureOpenSearchIndex();
    if (!init.ok) osError = init.error;
  }
  if (qdrantEnabled) {
    const init = await ensureQdrantCollection();
    if (!init.ok) qdrantError = init.error;
  }

  let cursorId: string | undefined;
  let totalScanned = 0;
  let osIndexed = 0;
  let osFailed = 0;
  let qdrantUpserted = 0;
  let qdrantFailed = 0;

  const effectiveBatchSize = Math.max(10, Math.min(500, batchSize));
  while (true) {
    const batch = await prisma.candidateProfile.findMany({
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: effectiveBatchSize,
      orderBy: { id: "asc" },
      include: {
        user: { select: { fullName: true, email: true } },
        resumes: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
          take: 1,
          select: {
            id: true,
            title: true,
            targetRole: true,
            primarySkills: true,
            extractedText: true,
          },
        },
        resumeChunks: {
          select: { resumeId: true, section: true, text: true, embedding: true },
        },
        applications: {
          select: { job: { select: { organizationId: true } } },
        },
      },
    });
    if (batch.length === 0) break;
    totalScanned += batch.length;

    if (osEnabled && !osError) {
      const docs = batch.map((c) => buildOpenSearchDocFromCandidate(c));
      const bulkRes = await bulkIndexCandidatesInOpenSearch(docs);
      osIndexed += bulkRes.indexed;
      osFailed += bulkRes.failed;
      if (!bulkRes.ok && bulkRes.error) osError = bulkRes.error;
    }

    if (qdrantEnabled && !qdrantError) {
      const { getEffectiveAISettings } = await import("./aiProvider");
      const settingsCache = new Map<string, Awaited<ReturnType<typeof getEffectiveAISettings>>>();
      const getCachedSettings = async (orgId: string | null) => {
        const key = orgId ?? "__global__";
        if (!settingsCache.has(key)) {
          settingsCache.set(key, await getEffectiveAISettings(orgId));
        }
        return settingsCache.get(key)!;
      };
      const chunkInputs: QdrantChunkInput[] = [];
      for (const c of batch) {
        const embedSettings = await getCachedSettings(
          c.applications[0]?.job.organizationId ?? null,
        );
        const embedMeta = getEmbeddingMetadata(embedSettings);
        const privacy = extractPrivacyFlags(c.privacyJson);
        const skills = c.skills.length > 0 ? c.skills : c.resumes[0]?.primarySkills ?? [];
        if (c.resumeChunks.length > 0) {
          for (const ch of c.resumeChunks) {
            const vec = Array.isArray(ch.embedding) ? (ch.embedding as number[]) : [];
            if (vec.length === 0) continue;
            chunkInputs.push({
              candidateId: c.id,
              resumeId: ch.resumeId,
              section: ch.section,
              text: ch.text,
              vector: vec,
              embeddingModel: vec.length === embedMeta.dim ? embedMeta.model : `dim-${vec.length}`,
              skills,
              city: (c.city || "").trim().toLowerCase(),
              visibilityMode: privacy.visibilityMode,
              blockedCompanies: privacy.blockedCompanies,
              allowAiMatching: privacy.allowAiMatching,
            });
          }
        } else {
          const text = `${c.headline} Skills: ${skills.join(", ")} ${c.summary} ${c.resumeText}`.slice(0, 2000);
          const vector = await embedText(text, embedSettings);
          chunkInputs.push({
            candidateId: c.id,
            resumeId: c.resumes[0]?.id ?? null,
            section: "profile_summary",
            text: text.slice(0, 1200),
            vector,
            embeddingModel: embedMeta.model,
            skills,
            city: (c.city || "").trim().toLowerCase(),
            visibilityMode: privacy.visibilityMode,
            blockedCompanies: privacy.blockedCompanies,
            allowAiMatching: privacy.allowAiMatching,
          });
        }
      }
      if (chunkInputs.length > 0) {
        const res = await upsertResumeChunksInQdrant(chunkInputs);
        if (res.ok) {
          qdrantUpserted += res.upserted;
          const byCandidate = new Map<string, Array<{ candidateId: string; resumeId: string | null; section: string }>>();
          for (const ch of chunkInputs) {
            const arr = byCandidate.get(ch.candidateId) ?? [];
            arr.push({ candidateId: ch.candidateId, resumeId: ch.resumeId, section: ch.section });
            byCandidate.set(ch.candidateId, arr);
          }
          for (const [cid, keep] of byCandidate.entries()) {
            await deleteCandidateChunksFromQdrant(cid, keep);
          }
        } else {
          qdrantFailed += chunkInputs.length;
          if (res.error) qdrantError = res.error;
        }
      }
    }

    if (batch.length < effectiveBatchSize) break;
    cursorId = batch[batch.length - 1].id;
  }

  return {
    ok: !osError && !qdrantError && osFailed === 0 && qdrantFailed === 0,
    totalScanned,
    opensearch: { enabled: osEnabled, indexed: osIndexed, failed: osFailed, ...(osError ? { error: osError } : {}) },
    qdrant: { enabled: qdrantEnabled, upserted: qdrantUpserted, failed: qdrantFailed, ...(qdrantError ? { error: qdrantError } : {}) },
    durationMs: Date.now() - start,
  };
}
