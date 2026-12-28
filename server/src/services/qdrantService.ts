import crypto from "node:crypto";
import { CircuitBreaker, type CircuitBreakerSnapshot } from "../lib/circuitBreaker";

/**
 * Enterprise Qdrant Vector DB client (Phase 3: 500k–1M+ resumes / 5M+ chunks).
 *
 * Uses native fetch with int8 scalar quantization + HNSW tuned for large resume corpora
 * and a 30s circuit breaker so outages fail fast to PostgreSQL.
 */

const qdrantBreaker = new CircuitBreaker("qdrant", {
  failureThreshold: 3,
  cooldownMs: 30_000,
});

export function getQdrantBreakerSnapshot(): CircuitBreakerSnapshot {
  return qdrantBreaker.snapshot();
}

export interface QdrantConfig {
  url: string;
  collection: string;
  apiKey?: string;
  vectorDim: number;
  timeoutMs: number;
}

export interface QdrantChunkInput {
  candidateId: string;
  resumeId: string | null;
  section: string;
  text: string;
  vector: number[];
  embeddingModel?: string;
  skills: string[];
  city: string;
  visibilityMode: string;
  blockedCompanies: string[];
  allowAiMatching: boolean;
}

export interface QdrantSearchHit {
  candidateId: string;
  score: number;
  section: string;
  text: string;
}

export function getQdrantConfig(): QdrantConfig | null {
  const url = process.env.QDRANT_URL?.trim().replace(/\/+$/, "");
  if (!url) return null;
  return {
    url,
    collection: process.env.QDRANT_COLLECTION?.trim() || "resume_chunks_v1",
    apiKey: process.env.QDRANT_API_KEY?.trim() || undefined,
    vectorDim: Math.max(1, Number.parseInt(process.env.QDRANT_VECTOR_DIM ?? "64", 10) || 64),
    timeoutMs: Math.max(500, Number.parseInt(process.env.QDRANT_TIMEOUT_MS ?? "3000", 10) || 3000),
  };
}

export function isQdrantConfigured(): boolean {
  return getQdrantConfig() !== null;
}

/**
 * Deterministic UUIDv5-style ID derived from candidateId + resumeId + section
 * so repeated indexing cleanly overwrites existing chunk points without duplicates.
 */
export function buildQdrantPointId(candidateId: string, resumeId: string | null, section: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${candidateId}:${resumeId ?? "profile"}:${section}`)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function buildHeaders(cfg: QdrantConfig): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers["api-key"] = cfg.apiKey;
  return headers;
}

async function qdrantRequest<T>(
  cfg: QdrantConfig,
  method: string,
  path: string,
  body?: unknown,
  opts: { skipBreaker?: boolean } = {},
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  if (!opts.skipBreaker && !qdrantBreaker.canAttempt()) {
    return { ok: false, status: 0, data: null, error: "Qdrant circuit breaker is open" };
  }
  try {
    const res = await fetch(`${cfg.url}${path}`, {
      method,
      headers: buildHeaders(cfg),
      body: body !== undefined ? JSON.stringify(body) : undefined,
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
          qdrantBreaker.recordFailure(text || `HTTP ${res.status}`);
        } else {
          qdrantBreaker.releaseProbe();
        }
      }
      return { ok: false, status: res.status, data, error: text.slice(0, 300) || `HTTP ${res.status}` };
    }
    if (!opts.skipBreaker) qdrantBreaker.recordSuccess();
    return { ok: true, status: res.status, data };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!opts.skipBreaker) qdrantBreaker.recordFailure(msg);
    return {
      ok: false,
      status: 0,
      data: null,
      error: msg,
    };
  }
}

export async function ensureQdrantCollection(vectorDimOverride?: number): Promise<{
  ok: boolean;
  created?: boolean;
  error?: string;
}> {
  const cfg = getQdrantConfig();
  if (!cfg) return { ok: false, error: "QDRANT_URL is not configured" };

  const exists = await qdrantRequest(cfg, "GET", `/collections/${encodeURIComponent(cfg.collection)}`);
  if (exists.ok) return { ok: true, created: false };
  if (exists.status !== 404) {
    return { ok: false, error: exists.error || `Unexpected status ${exists.status}` };
  }

  const size = vectorDimOverride && vectorDimOverride > 0 ? vectorDimOverride : cfg.vectorDim;
  const created = await qdrantRequest(cfg, "PUT", `/collections/${encodeURIComponent(cfg.collection)}`, {
    vectors: {
      size,
      distance: "Cosine",
      on_disk: false,
    },
    hnsw_config: {
      m: 16,
      ef_construct: 128,
    },
    quantization_config: {
      scalar: {
        type: "int8",
        quantile: 0.99,
        always_ram: true,
      },
    },
  });
  if (!created.ok) return { ok: false, error: created.error };

  // Create payload indexes for fast filtered vector search at 500k–1M+ scale.
  const payloadFields: Array<{ field_name: string; field_schema: string }> = [
    { field_name: "candidateId", field_schema: "keyword" },
    { field_name: "visibilityMode", field_schema: "keyword" },
    { field_name: "blockedCompanies", field_schema: "text" },
    { field_name: "allowAiMatching", field_schema: "bool" },
    { field_name: "embeddingModel", field_schema: "keyword" },
    { field_name: "embeddingDim", field_schema: "integer" },
    { field_name: "skills", field_schema: "keyword" },
    { field_name: "city", field_schema: "keyword" },
  ];
  for (const field of payloadFields) {
    const idxRes = await qdrantRequest(cfg, "PUT", `/collections/${encodeURIComponent(cfg.collection)}/index`, field);
    if (!idxRes.ok) {
      console.warn(`[qdrant] Failed to create payload index for "${field.field_name}":`, idxRes.error);
    }
  }

  return { ok: true, created: true };
}

export async function upsertResumeChunksInQdrant(
  chunks: QdrantChunkInput[],
): Promise<{ ok: boolean; upserted: number; dropped?: number; error?: string }> {
  const cfg = getQdrantConfig();
  if (!cfg) return { ok: false, upserted: 0, error: "QDRANT_URL is not configured" };
  if (chunks.length === 0) return { ok: true, upserted: 0, dropped: 0 };

  const validChunks = chunks.filter((ch) => Array.isArray(ch.vector) && ch.vector.length === cfg.vectorDim);
  const dropped = chunks.length - validChunks.length;
  if (dropped > 0) {
    console.warn(`[qdrant] Dropped ${dropped} chunk(s) with vector dim != ${cfg.vectorDim}`);
  }

  const points = validChunks
    .map((ch) => ({
      id: buildQdrantPointId(ch.candidateId, ch.resumeId, ch.section),
      vector: ch.vector,
      payload: {
        candidateId: ch.candidateId,
        resumeId: ch.resumeId,
        section: ch.section,
        text: ch.text.slice(0, 1200),
        embeddingModel: ch.embeddingModel ?? "hash-bow-64",
        embeddingDim: ch.vector.length,
        skills: ch.skills,
        city: ch.city.toLowerCase(),
        visibilityMode: ch.visibilityMode.toLowerCase(),
        blockedCompanies: ch.blockedCompanies.map((c) => c.toLowerCase()),
        allowAiMatching: ch.allowAiMatching,
      },
    }));

  if (points.length === 0) {
    return { ok: false, upserted: 0, error: `No chunk vectors matched configured QDRANT_VECTOR_DIM=${cfg.vectorDim}` };
  }

  const BATCH_SIZE = 100;
  let totalUpserted = 0;
  for (let i = 0; i < points.length; i += BATCH_SIZE) {
    const slice = points.slice(i, i + BATCH_SIZE);
    const res = await qdrantRequest(
      cfg,
      "PUT",
      `/collections/${encodeURIComponent(cfg.collection)}/points?wait=true`,
      { points: slice },
    );
    if (!res.ok) {
      return { ok: false, upserted: totalUpserted, error: res.error };
    }
    totalUpserted += slice.length;
  }
  return { ok: true, upserted: totalUpserted, ...(dropped > 0 ? { dropped } : {}) };
}

export async function deleteCandidateChunksFromQdrant(
  candidateId: string,
  keepChunks?: Array<{ candidateId: string; resumeId: string | null; section: string }>,
): Promise<{ ok: boolean; error?: string }> {
  const cfg = getQdrantConfig();
  if (!cfg) return { ok: false, error: "QDRANT_URL is not configured" };
  const keepIds = keepChunks?.map((ch) =>
    buildQdrantPointId(ch.candidateId, ch.resumeId, ch.section),
  );
  const res = await qdrantRequest(
    cfg,
    "POST",
    `/collections/${encodeURIComponent(cfg.collection)}/points/delete?wait=true`,
    {
      filter: {
        must: [{ key: "candidateId", match: { value: candidateId } }],
        ...(keepIds && keepIds.length > 0 ? { must_not: [{ has_id: keepIds }] } : {}),
      },
    },
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function searchQdrantVectors(params: {
  vector: number[];
  embeddingModel?: string;
  limit?: number;
  callerOrgName?: string | null;
  isSuperAdmin?: boolean;
  city?: string | null;
}): Promise<QdrantSearchHit[] | null> {
  const cfg = getQdrantConfig();
  if (!cfg) return null;
  if (!Array.isArray(params.vector) || params.vector.length !== cfg.vectorDim) {
    return null;
  }

  const must: unknown[] = [];
  const mustNot: unknown[] = [];

  if (params.embeddingModel?.trim()) {
    must.push({ key: "embeddingModel", match: { value: params.embeddingModel.trim() } });
  }
  if (!params.isSuperAdmin) {
    mustNot.push({ key: "visibilityMode", match: { any: ["private", "hidden", "stealth"] } });
    mustNot.push({ key: "allowAiMatching", match: { value: false } });
    if (params.callerOrgName?.trim()) {
      mustNot.push({ key: "blockedCompanies", match: { text: params.callerOrgName.trim().toLowerCase() } });
    }
  }
  if (params.city?.trim()) {
    must.push({ key: "city", match: { value: params.city.trim().toLowerCase() } });
  }

  const limit = Math.min(100, Math.max(1, params.limit ?? 30));
  const res = await qdrantRequest<{
    result?: Array<{
      score?: number;
      payload?: {
        candidateId?: string;
        section?: string;
        text?: string;
      };
    }>;
  }>(cfg, "POST", `/collections/${encodeURIComponent(cfg.collection)}/points/search`, {
    vector: params.vector,
    limit: limit * 3,
    with_payload: true,
    params: {
      hnsw_ef: 128,
      quantization: { rescore: true, oversampling: 2.0 },
    },
    ...(must.length > 0 || mustNot.length > 0
      ? { filter: { ...(must.length ? { must } : {}), ...(mustNot.length ? { must_not: mustNot } : {}) } }
      : {}),
  });

  if (!res.ok || !Array.isArray(res.data?.result)) return null;

  // Deduplicate chunk hits to the highest-scoring chunk per candidateId.
  const bestByCandidate = new Map<string, QdrantSearchHit>();
  for (const hit of res.data.result) {
    const candidateId = hit.payload?.candidateId;
    if (!candidateId) continue;
    const score = typeof hit.score === "number" ? hit.score : 0;
    const prev = bestByCandidate.get(candidateId);
    if (!prev || score > prev.score) {
      bestByCandidate.set(candidateId, {
        candidateId,
        score,
        section: hit.payload?.section ?? "resume",
        text: hit.payload?.text ?? "",
      });
    }
  }

  return Array.from(bestByCandidate.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function checkQdrantHealth(): Promise<{
  configured: boolean;
  healthy: boolean;
  collectionExists: boolean;
  pointsCount: number | null;
  vectorDim: number | null;
  latencyMs: number | null;
  circuitBreaker: CircuitBreakerSnapshot;
  error?: string;
}> {
  const cfg = getQdrantConfig();
  if (!cfg) {
    return {
      configured: false,
      healthy: false,
      collectionExists: false,
      pointsCount: null,
      vectorDim: null,
      latencyMs: null,
      circuitBreaker: qdrantBreaker.snapshot(),
    };
  }
  const start = Date.now();
  const ready = await qdrantRequest(cfg, "GET", "/readyz", undefined, { skipBreaker: true });
  const latencyMs = Date.now() - start;
  if (!ready.ok) {
    return {
      configured: true,
      healthy: false,
      collectionExists: false,
      pointsCount: null,
      vectorDim: cfg.vectorDim,
      latencyMs,
      circuitBreaker: qdrantBreaker.snapshot(),
      error: ready.error,
    };
  }
  const info = await qdrantRequest<{ result?: { points_count?: number } }>(
    cfg,
    "GET",
    `/collections/${encodeURIComponent(cfg.collection)}`,
    undefined,
    { skipBreaker: true },
  );
  return {
    configured: true,
    healthy: true,
    collectionExists: info.ok,
    pointsCount: info.ok ? (info.data?.result?.points_count ?? 0) : null,
    vectorDim: cfg.vectorDim,
    latencyMs,
    circuitBreaker: qdrantBreaker.snapshot(),
  };
}
