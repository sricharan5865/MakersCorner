import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  splitTextAtBoundaries,
  resolveChunkPageSpan,
  buildResumeChunks,
  planVectorCollectionRollout,
  promoteVectorCollection,
  scheduleFairIndexingQueue,
  batchChunksForEmbedding,
  deduplicateCandidatePassages,
  limitPassagesPerCandidate,
  describeRetrievalMode,
  expandRoleAbbreviations,
  evaluateRecallByLayout,
  buildSimilaritySourceRef,
  compareRankingRevisions,
  excludePassagesFromChunks,
} from "../services/ragSearch";
import {
  findSupportingSentence,
  computeChecklistCoverage,
  calculateDeterministicChecklistMatch,
  deduplicateAliasedRequirements,
  calculateTotalExperienceRange,
  evaluateSectionOrderConsistency,
  classifyLowAtsScore,
} from "../services/atsScoring";

describe("MC-320 Intelligence Final Batch — Résumé Indexing", () => {
  it("MC-192: splitTextAtBoundaries keeps project title with its first evidence sentence", () => {
    const intro = "A".repeat(860) + ". ";
    const project = "Project Atlas: Reduced API latency by 42% using Redis caching.";
    const full = `${intro}\n\n${project}\n\nMore details about deployment and rollout.`;
    const slices = splitTextAtBoundaries(full, 900);
    assert.ok(slices.length >= 2);
    const projectSlice = slices.find((s) => s.text.includes("Project Atlas:"));
    assert.ok(projectSlice, "Project title slice should exist");
    assert.ok(
      projectSlice!.text.includes("Reduced API latency by 42%"),
      "Project title and first evidence sentence should remain together",
    );
  });

  it("MC-195: resolveChunkPageSpan & buildResumeChunks persist page and character range", () => {
    const text = "Page one summary content.\fPage two systems architecture details.";
    const span1 = resolveChunkPageSpan(text, 0, 25, { resumeId: "res_v2" });
    assert.equal(span1.pageNumber, 1);
    assert.equal(span1.startOffset, 0);
    assert.equal(span1.endOffset, 25);
    assert.equal(span1.resumeId, "res_v2");

    const secondStart = text.indexOf("Page two");
    const span2 = resolveChunkPageSpan(text, secondStart, text.length, { resumeId: "res_v2" });
    assert.equal(span2.pageNumber, 2);

    const chunks = buildResumeChunks({ text, resumeId: "res_v2" });
    assert.ok(chunks.length >= 1);
    assert.equal(typeof chunks[0].pageNumber, "number");
    assert.equal(typeof chunks[0].startOffset, "number");
    assert.equal(typeof chunks[0].endOffset, "number");
  });

  it("MC-196: planVectorCollectionRollout builds blue/green replacement on dimension change", () => {
    const reuse = planVectorCollectionRollout({
      baseName: "candidates",
      currentDims: 768,
      targetDims: 768,
    });
    assert.equal(reuse.action, "reuse");
    assert.equal(reuse.candidateCollection, null);

    const plan = planVectorCollectionRollout({
      baseName: "candidates",
      currentDims: 768,
      targetDims: 1536,
      modelVersion: "embed-v3",
    });
    assert.equal(plan.action, "rebuild_blue_green");
    assert.equal(plan.activeCollection, "candidates");
    assert.equal(plan.candidateCollection, "candidates_d1536_embed_v3");

    const failedPromotion = promoteVectorCollection(plan, false);
    assert.equal(failedPromotion.promoted, false);
    assert.equal(failedPromotion.activeCollection, "candidates");

    const okPromotion = promoteVectorCollection(plan, true);
    assert.equal(okPromotion.promoted, true);
    assert.equal(okPromotion.activeCollection, "candidates_d1536_embed_v3");
    assert.equal(okPromotion.retiredCollection, "candidates");
  });

  it("MC-198: scheduleFairIndexingQueue interleaves employers so a new CV runs early", () => {
    const scheduled = scheduleFairIndexingQueue([
      { id: "a1", organizationId: "orgA", candidateId: "c1", enqueuedAt: 1 },
      { id: "a2", organizationId: "orgA", candidateId: "c2", enqueuedAt: 2 },
      { id: "a3", organizationId: "orgA", candidateId: "c3", enqueuedAt: 3 },
      { id: "b1", organizationId: "orgB", candidateId: "c4", priority: "interactive", enqueuedAt: 4 },
    ]);
    assert.equal(scheduled[0].id, "b1");
    assert.equal(scheduled[1].id, "a1");
  });

  it("MC-199: batchChunksForEmbedding splits by total text size and count", () => {
    const chunks = [
      { text: "x".repeat(400) },
      { text: "y".repeat(400) },
      { text: "z".repeat(400) },
    ];
    const batches = batchChunksForEmbedding(chunks, { maxItems: 10, maxChars: 900 });
    assert.equal(batches.length, 2);
    assert.equal(batches[0].length, 2);
    assert.equal(batches[1].length, 1);
  });

  it("MC-200: deduplicateCandidatePassages keeps repeated passages once and measures ratio", () => {
    const res = deduplicateCandidatePassages([
      { candidateId: "c1", text: "Built distributed PostgreSQL indexing pipeline.", score: 0.9 },
      { candidateId: "c1", text: "Built distributed PostgreSQL indexing pipeline.", score: 0.8 },
      { candidateId: "c2", text: "Built distributed PostgreSQL indexing pipeline.", score: 0.7 },
    ]);
    assert.equal(res.unique.length, 2);
    assert.equal(res.duplicateCount, 1);
    assert.equal(res.duplicateRatio, Number((1 / 3).toFixed(4)));
  });
});

describe("MC-320 Intelligence Final Batch — Semantic Retrieval", () => {
  it("MC-203: limitPassagesPerCandidate caps evidence slots per candidate", () => {
    const limited = limitPassagesPerCandidate(
      [
        { candidateId: "c1", score: 0.95 },
        { candidateId: "c1", score: 0.92 },
        { candidateId: "c1", score: 0.9 },
        { candidateId: "c2", score: 0.85 },
      ],
      { maxPerCandidate: 2, totalLimit: 3 },
    );
    assert.equal(limited.length, 3);
    assert.equal(limited.filter((p) => p.candidateId === "c1").length, 2);
    assert.equal(limited.filter((p) => p.candidateId === "c2").length, 1);
  });

  it("MC-205: describeRetrievalMode reports degraded keyword-only fallback", () => {
    const mode = describeRetrievalMode({
      vectorAvailable: false,
      keywordAvailable: true,
      vectorError: "Qdrant timeout",
    });
    assert.equal(mode.activeMethod, "keyword_only");
    assert.equal(mode.degraded, true);
    assert.equal(mode.reason, "Qdrant timeout");
  });

  it("MC-206: expandRoleAbbreviations expands QA differently by role context", () => {
    const testRole = expandRoleAbbreviations("Strong QA background", "Senior Test Engineer");
    const auditRole = expandRoleAbbreviations("Strong QA background", "ISO Quality Audit Specialist");
    assert.equal(testRole.roleDomain, "software_testing");
    assert.equal(auditRole.roleDomain, "quality_audit");
    assert.ok(testRole.expandedText.includes("software testing"));
    assert.ok(auditRole.expandedText.includes("quality audit compliance"));
  });

  it("MC-207: evaluateRecallByLayout reports recall separately per document layout", () => {
    const report = evaluateRecallByLayout([
      { queryId: "q1", layout: "one_page", expectedIds: ["a", "b"], retrievedIds: ["a", "b"] },
      { queryId: "q2", layout: "scanned", expectedIds: ["c", "d"], retrievedIds: ["c"] },
      { queryId: "q3", layout: "multi_column", expectedIds: ["e"], retrievedIds: [] },
    ]);
    assert.equal(report.byLayout.one_page.recall, 1);
    assert.equal(report.byLayout.scanned.recall, 0.5);
    assert.deepEqual(report.byLayout.scanned.missedIds, ["d"]);
    assert.equal(report.byLayout.multi_column.recall, 0);
    assert.deepEqual(report.byLayout.multi_column.missedIds, ["e"]);
  });

  it("MC-208: buildSimilaritySourceRef distinguishes retired CV from current version", () => {
    const current = buildSimilaritySourceRef({
      resumeId: "r2",
      versionLabel: "v2",
      activeResumeId: "r2",
    });
    assert.equal(current.status, "current");
    assert.equal(current.isCurrent, true);

    const retired = buildSimilaritySourceRef({
      resumeId: "r1",
      versionLabel: "v1",
      activeResumeId: "r2",
    });
    assert.equal(retired.status, "retired");
    assert.equal(retired.isCurrent, false);
  });

  it("MC-209: compareRankingRevisions reports gained and lost relevant results", () => {
    const cmp = compareRankingRevisions({
      queries: [{ queryId: "q1", query: "React engineer", relevantIds: ["a", "b", "c"] }],
      baseline: { q1: ["a", "x", "y"] },
      candidate: { q1: ["b", "c", "x"] },
      topK: 3,
    });
    assert.deepEqual(cmp.perQuery[0].gained, ["b", "c"]);
    assert.deepEqual(cmp.perQuery[0].lost, ["a"]);
    assert.ok(cmp.deltaRecall > 0);
  });

  it("MC-210: excludePassagesFromChunks removes misleading passage without mutating source", () => {
    const source = [
      { id: "ch1", section: "s1", text: "Misleading unrelated note." },
      { id: "ch2", section: "s2", text: "Core TypeScript and GraphQL experience." },
    ];
    const res = excludePassagesFromChunks(source, ["Misleading unrelated note."]);
    assert.equal(res.excludedCount, 1);
    assert.equal(res.retained.length, 1);
    assert.equal(res.retained[0].id, "ch2");
    assert.equal(source.length, 2);
    assert.equal(res.sourcePreserved, true);
  });
});

describe("MC-320 Intelligence Final Batch — ATS Scoring", () => {
  it("MC-213: findSupportingSentence attaches source sentence to met checklist items", () => {
    const text = "Summary line. Built scalable Node.js microservices handling 10k RPS. Footer.";
    const support = findSupportingSentence("Node.js microservices", text);
    assert.ok(support);
    assert.equal(support!.sentence, "Built scalable Node.js microservices handling 10k RPS.");
    assert.equal(text.slice(support!.startOffset, support!.endOffset), support!.sentence);

    const checklist = calculateDeterministicChecklistMatch(
      { skills: ["Node.js"], extractedText: text },
      { title: "Backend Engineer", requirementsChecklist: ["Node.js microservices"] },
    );
    assert.equal(checklist.checklist[0].met, true);
    assert.equal(
      checklist.checklist[0].sourceSentence,
      "Built scalable Node.js microservices handling 10k RPS.",
    );
  });

  it("MC-215: computeChecklistCoverage calculates 60% coverage for 3 of 5 assessable items", () => {
    const coverage = computeChecklistCoverage([
      { requirement: "R1", met: true, evidence: "ok", evidenceStatus: "met" },
      { requirement: "R2", met: true, evidence: "ok", evidenceStatus: "met" },
      { requirement: "R3", met: false, evidence: "expired", evidenceStatus: "contradicted" },
      { requirement: "R4", met: false, evidence: "unknown", evidenceStatus: "missing" },
      { requirement: "R5", met: false, evidence: "unknown", evidenceStatus: "missing" },
    ]);
    assert.equal(coverage.totalItems, 5);
    assert.equal(coverage.assessableItems, 3);
    assert.equal(coverage.unassessableItems, 2);
    assert.equal(coverage.coveragePercent, 60);
    assert.equal(coverage.isIncomplete, true);
  });

  it("MC-216: deduplicateAliasedRequirements collapses PostgreSQL and Postgres", () => {
    const res = deduplicateAliasedRequirements(["PostgreSQL", "Postgres", "Kubernetes", "k8s", "Go"]);
    assert.deepEqual(res.uniqueRequirements, ["PostgreSQL", "Kubernetes", "Go"]);
    assert.equal(res.aliasGroups.length, 2);
  });

  it("MC-218: calculateTotalExperienceRange shows uncertainty for year-only dates", () => {
    const range = calculateTotalExperienceRange([
      { role: "Engineer", duration: "2021 - 2023" },
    ]);
    assert.equal(range.isApproximate, true);
    assert.ok(range.minYears < range.maxYears);
    assert.ok(range.rangeLabel?.includes("approx."));

    const exact = calculateTotalExperienceRange([
      { role: "Engineer", duration: "Jan 2021 - Dec 2023" },
    ]);
    assert.equal(exact.isApproximate, false);
    assert.equal(exact.rangeLabel, null);
  });

  it("MC-219: evaluateSectionOrderConsistency flags large score change on unchanged evidence", () => {
    const ok = evaluateSectionOrderConsistency({
      baseScore: 78,
      reorderedScores: [76, 80],
      tolerance: 5,
    });
    assert.equal(ok.consistent, true);
    assert.equal(ok.needsReview, false);

    const bad = evaluateSectionOrderConsistency({
      baseScore: 78,
      reorderedScores: [62, 81],
      tolerance: 5,
    });
    assert.equal(bad.consistent, false);
    assert.equal(bad.needsReview, true);
    assert.equal(bad.maxDelta, 19);
  });

  it("MC-220: classifyLowAtsScore prompts extraction review for unreadable documents", () => {
    const unreadable = classifyLowAtsScore({
      score: null,
      method: "unscorable",
      extractedTextLength: 10,
      skillCount: 0,
      experienceCount: 0,
    });
    assert.equal(unreadable.classification, "extraction_review");
    assert.equal(unreadable.promptExtractionReview, true);

    const missing = classifyLowAtsScore({
      score: 30,
      method: "deterministic",
      extractedTextLength: 1200,
      skillCount: 4,
      experienceCount: 2,
    });
    assert.equal(missing.classification, "missing_skills");
    assert.equal(missing.promptExtractionReview, false);
  });
});
