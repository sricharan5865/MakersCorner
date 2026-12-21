import prisma, { prismaRead } from "../lib/prisma";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import { isOpenSearchConfigured } from "./openSearchService";
import { isQdrantConfigured } from "./qdrantService";
import { runHybridEnterpriseSearch } from "./enterpriseSearch";
import { callAIProvider, getEffectiveAISettings } from "./aiProvider";
import { cosineSimilarity, embedText } from "./embeddingService";
import {
  blindCandidateText,
  deterministicHashEmbedding,
  normalizeSkill,
  normalizeSkills,
} from "./intelligenceEngine";

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const RRF_K = 60;

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/\b[a-z0-9+#.]+\b/g) || [];
}

export async function indexCandidateResume(params: {
  candidateId: string;
  resumeId?: string | null;
  text: string;
  skills?: string[];
  headline?: string;
  organizationId?: string | null;
}): Promise<void> {
  const clean = params.text.trim();
  if (!clean) return;
  const settings = await getEffectiveAISettings(params.organizationId);
  const chunks: Array<{ section: string; text: string }> = [];

  if (params.headline || (params.skills && params.skills.length > 0)) {
    chunks.push({
      section: "profile_summary",
      text: `${params.headline || ""} Skills: ${(params.skills || []).join(", ")}`.trim(),
    });
  }

  const chunkSize = 900;
  for (let i = 0; i < Math.min(clean.length, 9000); i += chunkSize) {
    const slice = clean.slice(i, i + chunkSize).trim();
    if (slice) chunks.push({ section: `resume_part_${Math.floor(i / chunkSize) + 1}`, text: slice });
  }

  // Only replace the chunks of the resume being indexed. Deleting every chunk
  // for the candidate destroyed the searchable text of their other resumes.
  await prisma.resumeChunk.deleteMany({
    where: {
      candidateId: params.candidateId,
      resumeId: params.resumeId ?? null,
    },
  });

  for (const ch of chunks) {
    const embedding = await embedText(ch.text, settings);
    await prisma.resumeChunk.create({
      data: {
        candidateId: params.candidateId,
        resumeId: params.resumeId ?? null,
        section: ch.section,
        text: ch.text,
        embedding,
        metadata: { skills: params.skills ?? [] },
      },
    });
  }

  // Trigger async sync to OpenSearch + Qdrant when configured.
  if (isOpenSearchConfigured() || isQdrantConfigured()) {
    const { enqueueOutboxEvent } = await import("../lib/outboxWorker");
    await enqueueOutboxEvent(prisma, "candidate.indexed", {
      candidateId: params.candidateId,
      reason: "resume_indexed",
    });
  }
}

export interface RagSearchResultItem {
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
  matchedKeywords: string[];
  snippet: string;
}

export async function searchCandidatesRAG(params: {
  query: string;
  organizationId?: string | null;
  isSuperAdmin?: boolean;
  limit?: number;
}): Promise<RagSearchResultItem[]> {
  const q = params.query.trim();
  const limit = Math.min(50, Math.max(1, params.limit ?? 20));

  // Fast path: Phase 3 Enterprise hybrid search (OpenSearch BM25F + Qdrant HNSW + RRF)
  if (isOpenSearchConfigured() || isQdrantConfigured()) {
    const enterprise = await runHybridEnterpriseSearch({
      query: q,
      organizationId: params.organizationId,
      isSuperAdmin: params.isSuperAdmin,
      limit,
    });
    if (enterprise.engine !== "unavailable") {
      const tokens = Array.from(new Set(tokenize(q)));
      return enterprise.results.map((r) => {
        const hay = `${r.headline} ${r.skills.join(" ")} ${r.snippet}`.toLowerCase();
        return {
          candidateId: r.candidateId,
          fullName: r.fullName,
          email: r.email,
          headline: r.headline,
          city: r.city,
          skills: r.skills,
          noticePeriod: r.noticePeriod,
          score: r.score,
          bm25Score: r.bm25Score,
          vectorScore: r.vectorScore,
          rrfScore: r.rrfScore,
          matchedKeywords: tokens.filter((t) => hay.includes(t)),
          snippet: r.snippet,
        };
      });
    }
  }

  const settings = await getEffectiveAISettings(params.organizationId);
  const queryVec = await embedText(q, settings);
  const queryTokens = Array.from(new Set(tokenize(q)));
  const queryHashVec = deterministicHashEmbedding(q);

  const rawCandidates = await prismaRead.candidateProfile.findMany({
    where: params.isSuperAdmin
      ? undefined
      : params.organizationId
        ? {
            OR: [
              { resumes: { some: {} } },
              { resumeText: { not: "" } },
              { applications: { some: { job: { organizationId: params.organizationId } } } },
            ],
          }
        : { id: "__none__" },
    include: {
      user: { select: { id: true, fullName: true, email: true } },
      resumeChunks: { select: { section: true, text: true, embedding: true } },
    },
    take: 200,
  });

  const callerOrg = params.organizationId
    ? await prisma.organization.findUnique({ where: { id: params.organizationId }, select: { name: true } })
    : null;
  const candidates = params.isSuperAdmin
    ? rawCandidates
    : rawCandidates.filter((c) =>
        isCandidateDiscoverableToOrg(c.privacyJson, callerOrg?.name, { requireAiMatching: true }),
      );

  if (candidates.length === 0) return [];

  // Build blinded documents for BM25 corpus statistics
  const docs = candidates.map((c) => {
    const rawDoc = `${c.headline} ${c.city} ${c.skills.join(" ")} ${c.summary} ${c.resumeText}`;
    const blinded = blindCandidateText(rawDoc, {
      fullName: c.user.fullName,
      email: c.user.email,
      phone: c.phone,
    });
    const tokens = tokenize(blinded);
    const tf = new Map<string, number>();
    for (const t of tokens) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    return { candidate: c, blinded, tokens, tf, length: tokens.length };
  });

  const N = docs.length;
  const avgDocLen =
    docs.reduce((sum, d) => sum + d.length, 0) / Math.max(1, N);

  // Document frequency for each query token
  const df = new Map<string, number>();
  for (const qt of queryTokens) {
    let count = 0;
    for (const d of docs) {
      if (d.tf.has(qt)) count += 1;
    }
    df.set(qt, count);
  }

  // Compute BM25 & Vector Cosine per candidate
  const intermediate = docs.map((d) => {
    const c = d.candidate;
    let bm25Raw = 0;
    const matchedKeywords: string[] = [];

    for (const qt of queryTokens) {
      const freq = d.tf.get(qt) ?? 0;
      if (freq === 0) continue;
      matchedKeywords.push(qt);
      const docFreq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const tfNorm =
        (freq * (BM25_K1 + 1)) /
        (freq + BM25_K1 * (1 - BM25_B + BM25_B * (d.length / Math.max(1, avgDocLen))));
      bm25Raw += idf * tfNorm;
    }

    let bestVec = 0;
    let bestSnippet = c.summary || c.headline;
    let usedChunk = false;

    for (const ch of c.resumeChunks) {
      const emb = Array.isArray(ch.embedding) ? (ch.embedding as number[]) : [];
      if (emb.length > 0 && emb.length === queryVec.length) {
        usedChunk = true;
        const sim = cosineSimilarity(queryVec, emb);
        if (sim > bestVec) {
          bestVec = sim;
          bestSnippet = ch.text.slice(0, 220);
        }
      }
    }

    if (!usedChunk && d.blinded.length > 0 && q.length > 0) {
      bestVec = cosineSimilarity(queryHashVec, deterministicHashEmbedding(d.blinded));
    }

    return {
      candidate: c,
      bm25Score: Number(bm25Raw.toFixed(4)),
      vectorScore: Number(Math.max(0, bestVec).toFixed(4)),
      matchedKeywords,
      snippet: bestSnippet,
      rrfScore: 0,
    };
  });

  // Rank by BM25 and Vector Cosine for Reciprocal Rank Fusion (RRF, k=60)
  const bm25Order = [...intermediate]
    .sort((a, b) => b.bm25Score - a.bm25Score)
    .map((item, idx) => ({ id: item.candidate.id, rank: idx + 1 }));
  const bm25RankMap = new Map(bm25Order.map((x) => [x.id, x.rank]));

  const vecOrder = [...intermediate]
    .sort((a, b) => b.vectorScore - a.vectorScore)
    .map((item, idx) => ({ id: item.candidate.id, rank: idx + 1 }));
  const vecRankMap = new Map(vecOrder.map((x) => [x.id, x.rank]));

  const maxRrf = 2 / (RRF_K + 1);

  const results: RagSearchResultItem[] = intermediate.map((item) => {
    const bRank = bm25RankMap.get(item.candidate.id) ?? N;
    const vRank = vecRankMap.get(item.candidate.id) ?? N;
    const rrf =
      (item.bm25Score > 0 ? 1 / (RRF_K + bRank) : 0) +
      (item.vectorScore > 0 ? 1 / (RRF_K + vRank) : 0);

    const normalizedScore = q
      ? Math.round(Math.min(100, (rrf / maxRrf) * 100))
      : 100;

    return {
      candidateId: item.candidate.id,
      fullName: item.candidate.user.fullName,
      email: item.candidate.user.email,
      headline: item.candidate.headline,
      city: item.candidate.city,
      skills: item.candidate.skills,
      noticePeriod: item.candidate.noticePeriod,
      score: normalizedScore,
      bm25Score: item.bm25Score,
      vectorScore: item.vectorScore,
      rrfScore: Number(rrf.toFixed(6)),
      matchedKeywords: item.matchedKeywords,
      snippet: item.snippet,
    };
  });

  return results
    .filter((item) => !q || item.bm25Score > 0 || item.vectorScore > 0.05)
    .sort((a, b) => b.rrfScore - a.rrfScore || b.score - a.score)
    .slice(0, limit);
}

export async function ragAnswer(
  query: string,
  organizationId?: string | null,
  isSuperAdmin?: boolean,
): Promise<{
  query: string;
  answer: string;
  aiConfigured: boolean;
  provider: string;
  sources: RagSearchResultItem[];
}> {
  const cleanQuery = query.trim();
  const sources = await searchCandidatesRAG({
    query: cleanQuery,
    organizationId,
    isSuperAdmin,
    limit: 6,
  });

  if (sources.length === 0) {
    return {
      query: cleanQuery,
      answer: "No matching candidates were found in your organization's talent pool for this query.",
      aiConfigured: false,
      provider: "none",
      sources: [],
    };
  }

  const settings = await getEffectiveAISettings(organizationId);
  const hasRemoteKey =
    Boolean(settings.geminiApiKey) ||
    Boolean(settings.openaiApiKey) ||
    Boolean(settings.claudeApiKey);
  const hasExplicitOllama =
    settings.activeProvider === "ollama" && Boolean(process.env.OLLAMA_URL || settings.ollamaUrl !== "http://127.0.0.1:11434");

  if (hasRemoteKey || hasExplicitOllama) {
    const context = sources
      .map(
        (s, idx) =>
          `[${idx + 1}] ${s.fullName} | ${s.headline} | ${s.city} | Notice: ${s.noticePeriod} | Skills: ${s.skills.join(", ")} | Match: ${s.score}% | Excerpt: ${s.snippet}`,
      )
      .join("\n");

    const aiRes = await callAIProvider(
      `Question: ${cleanQuery}\n\nCandidate Evidence:\n${context}\n\nProvide a concise, factual answer referencing the matching candidates by name and key skills.`,
      "You are a recruiting intelligence assistant. Answer strictly from the provided candidate evidence.",
      settings,
    );

    if (aiRes.text) {
      return {
        query: cleanQuery,
        answer: aiRes.text,
        aiConfigured: true,
        provider: aiRes.provider,
        sources,
      };
    }
  }

  // Deterministic structured top-chunk synthesis when AI is not configured
  const topLines = sources
    .slice(0, 4)
    .map(
      (s, i) =>
        `${i + 1}. ${s.fullName} (${s.headline || "Candidate"}, ${s.city}, Notice: ${s.noticePeriod}) — ${s.score}% RRF match; skills: ${s.skills.slice(0, 5).join(", ") || "N/A"}.`,
    )
    .join("\n");

  return {
    query: cleanQuery,
    answer: `AI provider is not configured (aiConfigured: false). Top ${Math.min(4, sources.length)} matching candidates via BM25 + Vector RRF:\n${topLines}`,
    aiConfigured: false,
    provider: "deterministic-rrf",
    sources,
  };
}

export async function findSimilarCandidates(
  candidateId: string,
  organizationId?: string | null,
  isSuperAdmin?: boolean,
  limit = 5,
): Promise<
  Array<{
    candidateId: string;
    fullName: string;
    headline: string;
    city: string;
    skills: string[];
    similarityScore: number;
    sharedSkills: string[];
  }>
> {
  const target = await prisma.candidateProfile.findFirst({
    where: {
      id: candidateId,
      ...(isSuperAdmin
        ? {}
        : organizationId
          ? { applications: { some: { job: { organizationId } } } }
          : { id: "__none__" }),
    },
    select: {
      id: true,
      headline: true,
      skills: true,
      summary: true,
      resumeText: true,
    },
  });

  if (!target) return [];

  const targetNormSkills = new Set(normalizeSkills(target.skills));
  const queryText = `${target.headline} ${target.skills.join(" ")} ${target.summary} ${target.resumeText.slice(0, 800)}`.trim();

  const matches = await searchCandidatesRAG({
    query: queryText,
    organizationId,
    isSuperAdmin,
    limit: limit + 4,
  });

  return matches
    .filter((m) => m.candidateId !== candidateId)
    .slice(0, limit)
    .map((m) => {
      const sharedSkills = m.skills.filter((s) => targetNormSkills.has(normalizeSkill(s)));
      return {
        candidateId: m.candidateId,
        fullName: m.fullName,
        headline: m.headline,
        city: m.city,
        skills: m.skills,
        similarityScore: m.score,
        sharedSkills,
      };
    });
}
