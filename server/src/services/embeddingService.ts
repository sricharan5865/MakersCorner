import type { ResolvedAISettings } from "./aiProvider";
import { assertSafeServiceUrlResolved } from "../lib/urlSafety";

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Deterministic 64-dim hashed bag-of-words embedding fallback when no embedding API is available.
 */
function deterministicHashEmbedding(text: string): number[] {
  const vec = new Array<number>(64).fill(0);
  const words = text.toLowerCase().match(/\b[a-z0-9+#.]+\b/g) || [];
  for (const w of words) {
    let hash = 2166136261;
    for (let i = 0; i < w.length; i += 1) {
      hash ^= w.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % 64;
    vec[idx] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm > 0 ? vec.map((v) => v / norm) : vec;
}

const queryEmbeddingCache = new Map<string, number[]>();
const QUERY_CACHE_MAX = 200;

function getCachedEmbedding(key: string): number[] | null {
  const hit = queryEmbeddingCache.get(key);
  if (!hit) return null;
  queryEmbeddingCache.delete(key);
  queryEmbeddingCache.set(key, hit);
  return hit;
}

function setCachedEmbedding(key: string, vec: number[]): void {
  if (queryEmbeddingCache.size >= QUERY_CACHE_MAX) {
    const oldest = queryEmbeddingCache.keys().next().value;
    if (oldest !== undefined) queryEmbeddingCache.delete(oldest);
  }
  queryEmbeddingCache.set(key, vec);
}

const observedEmbeddingDims = new Map<string, number>();

export function getEmbeddingMetadata(settings?: ResolvedAISettings): {
  model: string;
  dim: number;
} {
  if (settings?.activeProvider === "ollama" && settings.ollamaUrl && settings.ollamaEmbeddingModel) {
    const observed = observedEmbeddingDims.get(
      `${settings.ollamaUrl}|${settings.ollamaEmbeddingModel.trim()}`,
    );
    return {
      model: settings.ollamaEmbeddingModel,
      dim: observed ?? (Number.parseInt(process.env.QDRANT_VECTOR_DIM ?? "64", 10) || 64),
    };
  }
  return {
    model: "hash-bow-64",
    dim: 64,
  };
}

function isVector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every(Number.isFinite);
}

async function requestVectors(url: string, model: string, texts: string[]): Promise<number[][]> {
  const { url: base } = await assertSafeServiceUrlResolved(url, {
    label: "Ollama URL", env: "OLLAMA_ALLOW_PRIVATE", allowLoopbackInDev: true,
  });
  const headers = { "Content-Type": "application/json" };
  const batch = await fetch(`${base}/api/embed`, {
    method: "POST", redirect: "manual", headers, signal: AbortSignal.timeout(180_000),
    body: JSON.stringify({ model, input: texts }),
  });
  if (batch.ok) {
    const { embeddings } = await batch.json() as { embeddings?: unknown };
    if (Array.isArray(embeddings) && embeddings.length === texts.length &&
        embeddings.every(isVector) && embeddings.every(v => v.length === embeddings[0].length)) return embeddings;
    throw new Error("Embedding provider returned an incomplete batch");
  }
  if (batch.status !== 404 && batch.status !== 405) throw new Error(`Embedding provider returned ${batch.status}`);
  // Older Ollama servers expose only the single-prompt endpoint.
  const vectors: number[][] = [];
  for (const prompt of texts) {
    const res = await fetch(`${base}/api/embeddings`, {
      method: "POST", redirect: "manual", headers, signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({ model, prompt }),
    });
    if (!res.ok) throw new Error(`Embedding provider returned ${res.status}`);
    const { embedding } = await res.json() as { embedding?: unknown };
    if (!isVector(embedding) || (vectors.length && embedding.length !== vectors[0].length)) {
      throw new Error("Embedding provider returned an invalid vector");
    }
    vectors.push(embedding);
  }
  return vectors;
}

export async function embedTexts(texts: string[], settings?: ResolvedAISettings): Promise<number[][]> {
  const clean = texts.map(text => text.trim().slice(0, 4000));
  const model = settings?.ollamaEmbeddingModel?.trim();
  if (settings?.activeProvider !== "ollama" || !settings.ollamaUrl || !model) {
    return clean.map(deterministicHashEmbedding);
  }
  const key = (text: string) => JSON.stringify([settings.ollamaUrl, model, text]);
  const ready = new Map<string, number[]>();
  const missing: string[] = [];
  for (const text of new Set(clean)) {
    const cached = text ? getCachedEmbedding(key(text)) : deterministicHashEmbedding("");
    if (cached) ready.set(text, cached);
    else missing.push(text);
  }
  if (missing.length) {
    const vectors = await requestVectors(settings.ollamaUrl, model, missing);
    if (vectors[0]?.length) {
      observedEmbeddingDims.set(`${settings.ollamaUrl}|${model}`, vectors[0].length);
    }
    missing.forEach((text, i) => {
      ready.set(text, vectors[i]);
      setCachedEmbedding(key(text), vectors[i]);
    });
  }
  return clean.map(text => ready.get(text)!);
}

export async function embedText(text: string, settings?: ResolvedAISettings): Promise<number[]> {
  const [embedding] = await embedTexts([text], settings);
  return embedding;
}
