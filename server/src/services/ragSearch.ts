import prisma from "../lib/prisma";
import { getEffectiveAISettings } from "./aiProvider";
import { cosineSimilarity, embedText } from "./embeddingService";

function keywordScore(query: string, text: string): number {
  const qWords = query.toLowerCase().match(/\b[a-z0-9+#.]+\b/g) || [];
  if (qWords.length === 0) return 0;
  const tSet = new Set(text.toLowerCase().match(/\b[a-z0-9+#.]+\b/g) || []);
  const hits = qWords.filter((w) => tSet.has(w)).length;
  return hits / qWords.length;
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

  await prisma.resumeChunk.deleteMany({ where: { candidateId: params.candidateId } });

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
}

export async function searchCandidatesRAG(params: {
  query: string;
  organizationId?: string | null;
  isSuperAdmin?: boolean;
  limit?: number;
}) {
  const q = params.query.trim();
  const limit = Math.min(50, Math.max(1, params.limit ?? 20));
  const settings = await getEffectiveAISettings(params.organizationId);
  const queryVec = await embedText(q, settings);

  const candidates = await prisma.candidateProfile.findMany({
    where: params.isSuperAdmin
      ? undefined
      : params.organizationId
        ? { applications: { some: { job: { organizationId: params.organizationId } } } }
        : { id: "__none__" },
    include: {
      user: { select: { id: true, fullName: true, email: true } },
      resumeChunks: { select: { section: true, text: true, embedding: true } },
    },
    take: 200,
  });

  const scored = candidates.map((c) => {
    const baseText = `${c.user.fullName} ${c.headline} ${c.city} ${c.skills.join(" ")} ${c.summary} ${c.resumeText}`;
    const kw = keywordScore(q, baseText);
    let bestVec = 0;
    let bestSnippet = c.summary || c.headline;

    for (const ch of c.resumeChunks) {
      const emb = Array.isArray(ch.embedding) ? (ch.embedding as number[]) : [];
      const sim = cosineSimilarity(queryVec, emb);
      const combined = sim * 0.6 + keywordScore(q, ch.text) * 0.4;
      if (combined > bestVec) {
        bestVec = combined;
        bestSnippet = ch.text.slice(0, 220);
      }
    }

    const score = Math.round(Math.min(100, Math.max(kw * 100, (bestVec * 0.65 + kw * 0.35) * 100)));
    return {
      candidateId: c.id,
      fullName: c.user.fullName,
      email: c.user.email,
      headline: c.headline,
      city: c.city,
      skills: c.skills,
      noticePeriod: c.noticePeriod,
      score,
      snippet: bestSnippet,
    };
  });

  return scored
    .filter((item) => !q || item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
