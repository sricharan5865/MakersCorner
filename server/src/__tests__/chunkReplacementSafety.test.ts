import test from "node:test";
import assert from "node:assert/strict";
import prisma from "../lib/prisma";
import { indexCandidateResume } from "../services/ragSearch";

interface StoredChunk {
  candidateId: string;
  resumeId: string | null;
  section: string;
  text: string;
  embedding: unknown;
  metadata?: unknown;
}

test("indexCandidateResume rolls back deleted chunks when replacement insert fails", async (t) => {
  const candidateId = "cand-chunk-safety-1";
  const resumeId = "resume-chunk-safety-1";
  const orgId = "org-chunk-safety-1";

  const initialChunks: StoredChunk[] = [
    {
      candidateId,
      resumeId,
      section: "profile_summary",
      text: "Senior Backend Engineer Skills: PostgreSQL, TypeScript",
      embedding: [0.1, 0.2, 0.3],
      metadata: { skills: ["PostgreSQL", "TypeScript"] },
    },
    {
      candidateId,
      resumeId,
      section: "resume_part_1",
      text: "Previously searchable resume chunk content",
      embedding: [0.4, 0.5, 0.6],
      metadata: { skills: ["PostgreSQL", "TypeScript"] },
    },
  ];

  // In-memory store representing committed database rows.
  let committedChunks: StoredChunk[] = initialChunks.map((c) => ({ ...c }));
  let sawRowLock = false;
  let sawDelete = false;
  let sawCreate = false;
  let shouldFailInsert = true;
  let topLevelMutated = false;

  // Avoid real DB reads for org-scoped AI settings and revision lookups.
  const aiSettings = prisma.aISettings as unknown as { findUnique: (...args: unknown[]) => Promise<unknown> };
  const origFindUnique = aiSettings.findUnique;
  aiSettings.findUnique = async () => null;
  t.after(() => {
    aiSettings.findUnique = origFindUnique;
  });

  const resumeVersion = prisma.resumeVersion as unknown as { findUnique: (...args: unknown[]) => Promise<unknown> };
  const origResumeFindUnique = resumeVersion.findUnique;
  resumeVersion.findUnique = async () => null;
  t.after(() => {
    resumeVersion.findUnique = origResumeFindUnique;
  });

  const candidateProfile = prisma.candidateProfile as unknown as { findUnique: (...args: unknown[]) => Promise<unknown> };
  const origCandFindUnique = candidateProfile.findUnique;
  candidateProfile.findUnique = async () => null;
  t.after(() => {
    candidateProfile.findUnique = origCandFindUnique;
  });

  // Guard against accidental non-transactional writes on the top-level client.
  const resumeChunk = prisma.resumeChunk as unknown as {
    findMany: (...args: unknown[]) => Promise<unknown>;
    deleteMany: (...args: unknown[]) => Promise<unknown>;
    createMany: (...args: unknown[]) => Promise<unknown>;
  };
  const origFindMany = resumeChunk.findMany;
  const origDeleteMany = resumeChunk.deleteMany;
  const origCreateMany = resumeChunk.createMany;
  resumeChunk.findMany = async () => [];
  resumeChunk.deleteMany = async () => {
    topLevelMutated = true;
    throw new Error("deleteMany must run inside prisma.$transaction");
  };
  resumeChunk.createMany = async () => {
    topLevelMutated = true;
    throw new Error("createMany must run inside prisma.$transaction");
  };
  t.after(() => {
    resumeChunk.findMany = origFindMany;
    resumeChunk.deleteMany = origDeleteMany;
    resumeChunk.createMany = origCreateMany;
  });

  // Simulate PostgreSQL transaction commit/rollback semantics around resumeChunk mutations.
  const prismaAny = prisma as unknown as {
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
  };
  const origTransaction = prismaAny.$transaction;
  t.after(() => {
    prismaAny.$transaction = origTransaction;
  });
  prismaAny.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => {
    const workingCopy = committedChunks.map((c) => ({ ...c }));
    const tx = {
      $queryRaw: async () => {
        sawRowLock = true;
        return [{ id: candidateId }];
      },
      resumeVersion: {
        findUnique: async () => null,
      },
      candidateProfile: {
        findUnique: async () => null,
      },
      resumeChunk: {
        findFirst: async () => null,
        deleteMany: async ({ where }: { where: { candidateId: string; resumeId: string | null } }) => {
          sawDelete = true;
          const before = workingCopy.length;
          for (let i = workingCopy.length - 1; i >= 0; i--) {
            const row = workingCopy[i];
            if (row.candidateId === where.candidateId && row.resumeId === where.resumeId) {
              workingCopy.splice(i, 1);
            }
          }
          return { count: before - workingCopy.length };
        },
        createMany: async ({ data }: { data: StoredChunk[] }) => {
          sawCreate = true;
          if (shouldFailInsert) {
            throw new Error("Simulated database failure during chunk insert");
          }
          for (const row of data) workingCopy.push({ ...row });
          return { count: data.length };
        },
      },
      outboxEvent: {
        create: async () => ({ id: "evt-1" }),
      },
    };

    const result = await fn(tx);
    // Commit only if fn(tx) resolved without throwing.
    committedChunks = workingCopy;
    return result;
  };

  await assert.rejects(
    indexCandidateResume({
      candidateId,
      resumeId,
      organizationId: orgId,
      headline: "Updated Principal Engineer",
      skills: ["Rust", "Distributed Systems"],
      text: "Replacement resume text that should not wipe old chunks on failure.",
    }),
    /Simulated database failure during chunk insert/,
  );

  assert.equal(topLevelMutated, false, "mutations must run inside transaction client");
  assert.equal(sawRowLock, true, "transaction should lock CandidateProfile row FOR UPDATE");
  assert.equal(sawDelete, true, "deleteMany executed inside transaction");
  assert.equal(sawCreate, true, "createMany attempted inside transaction");
  assert.deepEqual(
    committedChunks,
    initialChunks,
    "all previously searchable chunks must remain intact after insert failure",
  );

  // Confirm a subsequent successful retry replaces the old chunks cleanly.
  shouldFailInsert = false;
  await indexCandidateResume({
    candidateId,
    resumeId,
    organizationId: orgId,
    headline: "Updated Principal Engineer",
    skills: ["Rust", "Distributed Systems"],
    text: "Replacement resume text committed on retry.",
  });

  assert.equal(committedChunks.length, 2);
  assert.equal(committedChunks[0].section, "profile_summary");
  assert.match(committedChunks[0].text, /Updated Principal Engineer/);
  assert.equal(committedChunks[1].section, "resume_part_1");
  assert.match(committedChunks[1].text, /Replacement resume text committed on retry/);
});
