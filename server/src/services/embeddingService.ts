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

export function getEmbeddingMetadata(settings?: ResolvedAISettings): {
  model: string;
  dim: number;
} {
  if (settings?.activeProvider === "ollama" && settings.ollamaUrl) {
    return {
      model: settings.ollamaModel || "nomic-embed-text",
      dim: Number.parseInt(process.env.QDRANT_VECTOR_DIM ?? "64", 10) || 64,
    };
  }
  return {
    model: "hash-bow-64",
    dim: 64,
  };
}

export async function embedText(
  text: string,
  settings?: ResolvedAISettings,
): Promise<number[]> {
  const clean = text.trim().slice(0, 4000);
  if (!clean) return new Array<number>(64).fill(0);

  if (settings?.activeProvider === "ollama" && settings.ollamaUrl) {
    try {
      const safeOllama = await assertSafeServiceUrlResolved(settings.ollamaUrl, {
        label: "Ollama URL",
        env: "OLLAMA_ALLOW_PRIVATE",
      });
      const base = safeOllama.url;
      const res = await fetch(`${base}/api/embeddings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8_000),
        body: JSON.stringify({
          model: settings.ollamaModel || "nomic-embed-text",
          prompt: clean,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { embedding?: number[] };
        if (Array.isArray(json.embedding) && json.embedding.length > 0) {
          return json.embedding;
        }
      }
    } catch {
      // fallback below
    }
  }

  return deterministicHashEmbedding(clean);
}
