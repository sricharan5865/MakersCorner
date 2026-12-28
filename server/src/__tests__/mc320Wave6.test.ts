import { describe, it } from "node:test";
import assert from "node:assert/strict";
import prisma from "../lib/prisma";
import {
  buildResumeChunks,
  filterVisibleRagSources,
  hashChunkText,
  isStaleIndexingRevision,
  MAX_RESUME_INDEX_CHARS,
} from "../services/ragSearch";
import {
  extractReferenceIds,
  matchInboundEmailThread,
  normalizeSubjectForThreading,
} from "../services/emailSourcing";
import {
  parseProviderTimestampMs,
  reconcileWhatsAppStatusTransition,
  sortWhatsAppStatusEvents,
} from "../routes/whatsapp";

describe("MC-191: Long résumé indexing beyond 9,000 chars", () => {
  it("indexes projects and certifications appearing after 9,000 characters", () => {
    const padding = "Experience with distributed systems and TypeScript. ".repeat(220); // ~11,440 chars
    const tailProject = "PROJECTS: Built QuantumLedger-9X observability engine using eBPF. CERTIFICATIONS: CKA-2026.";
    const resumeText = `${padding}\n${tailProject}`;
    assert.ok(resumeText.length > 9000);
    assert.ok(resumeText.length <= MAX_RESUME_INDEX_CHARS);

    const chunks = buildResumeChunks({
      text: resumeText,
      skills: ["TypeScript", "eBPF"],
      headline: "Staff Systems Engineer",
    });

    const combined = chunks.map((c) => c.text).join("\n");
    assert.equal(chunks[0]?.section, "profile_summary");
    assert.ok(combined.includes("QuantumLedger-9X"), "tail project must be indexed");
    assert.ok(combined.includes("CKA-2026"), "tail certification must be indexed");
  });

  it("preserves head and tail sections for résumés exceeding 30,000 characters", () => {
    const headMarker = "HEAD_SKILL_RUST_KERNEL";
    const tailMarker = "TAIL_CERT_CISSP_SPECIALIST";
    const middle = "A".repeat(MAX_RESUME_INDEX_CHARS + 5000);
    const resumeText = `${headMarker} ${middle} ${tailMarker}`;

    const chunks = buildResumeChunks({ text: resumeText });
    const sections = chunks.map((c) => c.section);
    const combined = chunks.map((c) => c.text).join("\n");

    assert.ok(sections.some((s) => s.startsWith("resume_part_")));
    assert.ok(sections.some((s) => s.startsWith("resume_tail_")));
    assert.ok(combined.includes(headMarker));
    assert.ok(combined.includes(tailMarker));
  });
});

describe("MC-194: Stale résumé indexing revision guard", () => {
  it("discards a delayed worker when source updatedAt advanced", () => {
    const older = new Date("2026-01-01T10:00:00.000Z");
    const newer = new Date("2026-01-01T10:05:00.000Z");
    const hash = hashChunkText("same text");

    assert.equal(
      isStaleIndexingRevision(
        { sourceUpdatedAt: older, sourceTextHash: hash },
        { sourceUpdatedAt: newer, sourceTextHash: hash },
      ),
      true,
    );
  });

  it("discards a delayed worker when source text hash changed or newer chunk revision exists", () => {
    const t0 = new Date("2026-01-01T10:00:00.000Z");
    assert.equal(
      isStaleIndexingRevision(
        { sourceUpdatedAt: t0, sourceTextHash: hashChunkText("v1 resume") },
        { sourceUpdatedAt: t0, sourceTextHash: hashChunkText("v2 resume") },
      ),
      true,
    );

    assert.equal(
      isStaleIndexingRevision(
        { sourceUpdatedAt: t0, sourceTextHash: hashChunkText("v1 resume") },
        {
          sourceUpdatedAt: t0,
          sourceTextHash: hashChunkText("v1 resume"),
          existingChunkRevisionMs: t0.getTime() + 60_000,
        },
      ),
      true,
    );

    assert.equal(
      isStaleIndexingRevision(
        { sourceUpdatedAt: t0, sourceTextHash: hashChunkText("v1 resume") },
        {
          sourceUpdatedAt: t0,
          sourceTextHash: hashChunkText("v1 resume"),
          existingChunkRevisionMs: t0.getTime(),
        },
      ),
      false,
    );
  });
});

describe("MC-204: Recheck current visibility for RAG cited profiles", () => {
  it("filters out profiles made private or blocking the org after retrieval", async () => {
    const origOrgFind = prisma.organization.findUnique;
    const origCandFind = prisma.candidateProfile.findMany;

    try {
      (prisma.organization as unknown as { findUnique: unknown }).findUnique = async () => ({
        name: "Acme Corp",
      });
      (prisma.candidateProfile as unknown as { findMany: unknown }).findMany = async () => [
        {
          id: "cand-visible",
          privacyJson: {
            visibilityMode: "open",
            blockedCompanies: [],
            dpdpConsents: { allowAiMatching: true },
          },
        },
        {
          id: "cand-private",
          privacyJson: {
            visibilityMode: "private",
            blockedCompanies: [],
            dpdpConsents: { allowAiMatching: true },
          },
        },
        {
          id: "cand-blocked",
          privacyJson: {
            visibilityMode: "open",
            blockedCompanies: ["Acme Corp"],
            dpdpConsents: { allowAiMatching: true },
          },
        },
      ];

      const filtered = await filterVisibleRagSources(
        [
          { candidateId: "cand-visible" },
          { candidateId: "cand-private" },
          { candidateId: "cand-blocked" },
        ],
        "org-acme",
        false,
      );

      assert.deepEqual(filtered, [{ candidateId: "cand-visible" }]);
    } finally {
      (prisma.organization as unknown as { findUnique: unknown }).findUnique = origOrgFind;
      (prisma.candidateProfile as unknown as { findMany: unknown }).findMany = origCandFind;
    }
  });
});

describe("MC-245: Inbound email reply threading by headers before subject", () => {
  it("routes two candidates with identical subjects to different threads via In-Reply-To", () => {
    const existing = [
      {
        messageId: "<msg-alice-1@mail.example>",
        subject: "Re: Interview Availability",
        candidateId: "cand-alice",
        fromEmail: "alice@example.com",
      },
      {
        messageId: "<msg-bob-1@mail.example>",
        subject: "Re: Interview Availability",
        candidateId: "cand-bob",
        fromEmail: "bob@example.com",
      },
    ];

    const aliceReply = matchInboundEmailThread(
      {
        inReplyTo: "<msg-alice-1@mail.example>",
        subject: "Re: Re: Interview Availability",
        fromEmail: "alice.alt@example.com",
      },
      existing,
    );
    const bobReply = matchInboundEmailThread(
      {
        references: "<root@mail.example> <msg-bob-1@mail.example>",
        subject: "Re: Interview Availability",
        fromEmail: "bob.alt@example.com",
      },
      existing,
    );

    assert.equal(aliceReply.matchedBy, "header");
    assert.equal(aliceReply.matched?.candidateId, "cand-alice");
    assert.equal(bobReply.matchedBy, "header");
    assert.equal(bobReply.matched?.candidateId, "cand-bob");
  });

  it("extracts ordered reference IDs and avoids merging ambiguous subject-only matches", () => {
    assert.deepEqual(
      extractReferenceIds({
        inReplyTo: "<direct@host>",
        references: "<older@host> <direct@host> <chain@host>",
      }),
      ["direct@host", "older@host", "chain@host"],
    );
    assert.equal(normalizeSubjectForThreading("Re: Fwd:  Final Round  "), "final round");

    const existing = [
      {
        messageId: "<m1@host>",
        subject: "Quick question",
        candidateId: "c1",
        fromEmail: "one@example.com",
      },
      {
        messageId: "<m2@host>",
        subject: "Quick question",
        candidateId: "c2",
        fromEmail: "two@example.com",
      },
    ];

    const ambiguous = matchInboundEmailThread(
      { subject: "Re: Quick question", fromEmail: "three@example.com" },
      existing,
    );
    assert.equal(ambiguous.matched, null);
    assert.equal(ambiguous.matchedBy, "none");

    const sameSender = matchInboundEmailThread(
      { subject: "Re: Quick question", fromEmail: "two@example.com" },
      existing,
    );
    assert.equal(sameSender.matchedBy, "subject");
    assert.equal(sameSender.matched?.candidateId, "c2");
  });
});

describe("MC-259: WhatsApp out-of-order delivery event reconciliation", () => {
  it("prevents delayed SENT/QUEUED/FAILED events from downgrading READ or DELIVERED", () => {
    assert.equal(reconcileWhatsAppStatusTransition("READ", "SENT").apply, false);
    assert.equal(reconcileWhatsAppStatusTransition("READ", "DELIVERED").apply, false);
    assert.equal(reconcileWhatsAppStatusTransition("DELIVERED", "SENT").apply, false);
    assert.equal(reconcileWhatsAppStatusTransition("SENT", "QUEUED").apply, false);
    assert.equal(reconcileWhatsAppStatusTransition("READ", "FAILED").apply, false);
    assert.equal(reconcileWhatsAppStatusTransition("DELIVERED", "FAILED").apply, false);
  });

  it("guards terminal FAILED against delayed SENT/QUEUED and allows normal forward progression", () => {
    assert.equal(reconcileWhatsAppStatusTransition("FAILED", "SENT").apply, false);
    assert.equal(reconcileWhatsAppStatusTransition("FAILED", "QUEUED").apply, false);
    assert.equal(reconcileWhatsAppStatusTransition("QUEUED", "SENT").apply, true);
    assert.equal(reconcileWhatsAppStatusTransition("SENT", "DELIVERED").apply, true);
    assert.equal(reconcileWhatsAppStatusTransition("DELIVERED", "READ").apply, true);
  });

  it("sorts out-of-order events by normalized provider timestamp then precedence", () => {
    assert.equal(parseProviderTimestampMs("1700000001"), 1700000001000);
    const ordered = sortWhatsAppStatusEvents([
      { id: "wamid.1", status: "read", timestamp: "1700000003" },
      { id: "wamid.1", status: "sent", timestamp: "1700000001" },
      { id: "wamid.1", status: "delivered", timestamp: "1700000002" },
    ]);
    assert.deepEqual(
      ordered.map((e) => e.status),
      ["sent", "delivered", "read"],
    );
  });
});
