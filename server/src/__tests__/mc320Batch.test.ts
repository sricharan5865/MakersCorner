import test from "node:test";
import assert from "node:assert/strict";
import { hashChunkText, partitionChunksForEmbedding } from "../services/ragSearch";
import { calculateBulkScoringCapacity } from "../services/aiProvider";
import {
  computeRuleRevision,
  evaluateAutomationChainGuard,
  matchAutomationRules,
} from "../services/automationRunner";

test("MC-193: partitionChunksForEmbedding reuses unchanged chunks and only embeds modified ones", () => {
  const unchangedText = "Senior TypeScript engineer with 8 years of Node.js and PostgreSQL.";
  const oldChangedText = "Led a team of 4 engineers building search pipelines.";
  const newChangedText = "Led a team of 6 engineers building hybrid RAG search pipelines.";

  const unchangedEmb = [0.1, 0.2, 0.3];
  const oldEmb = [0.4, 0.5, 0.6];

  const existing = [
    {
      text: unchangedText,
      embedding: unchangedEmb,
      metadata: { textHash: hashChunkText(unchangedText), embeddingModel: "nomic-embed-text" },
    },
    {
      text: oldChangedText,
      embedding: oldEmb,
      metadata: { textHash: hashChunkText(oldChangedText), embeddingModel: "nomic-embed-text" },
    },
  ];

  const result = partitionChunksForEmbedding(
    [
      { section: "resume_part_1", text: `  ${unchangedText.replace(/ /g, "  ")}  ` },
      { section: "resume_part_2", text: newChangedText },
    ],
    existing,
    "nomic-embed-text",
  );

  assert.deepEqual(result.embeddings[0], unchangedEmb);
  assert.equal(result.embeddings[1], null);
  assert.deepEqual(result.textsToEmbed, [newChangedText]);
  assert.deepEqual(result.indicesToEmbed, [1]);
});

test("MC-193: partitionChunksForEmbedding re-embeds when embeddingModel changes", () => {
  const text = "Built distributed queues in Redis.";
  const result = partitionChunksForEmbedding(
    [{ section: "resume_part_1", text }],
    [
      {
        text,
        embedding: [0.9, 0.8],
        metadata: { textHash: hashChunkText(text), embeddingModel: "old-model" },
      },
    ],
    "new-model",
  );

  assert.equal(result.embeddings[0], null);
  assert.deepEqual(result.textsToEmbed, [text]);
});

test("MC-221: calculateBulkScoringCapacity reports covered count and shortfall when batch exceeds budget", () => {
  const estimate = calculateBulkScoringCapacity({
    monthKey: "2026-12",
    monthlySpendCapUsd: 10,
    spentUsd: 9.5,
    recentCostsUsd: [0.02, 0.03, 0.025, 0],
    requestedBatchSize: 50,
  });

  assert.equal(estimate.remainingBudgetUsd, 0.5);
  assert.equal(estimate.recentCallCount, 3);
  assert.equal(estimate.avgCostPerResumeUsd, 0.025);
  assert.equal(estimate.estimatedRemainingResumes, 20);
  assert.equal(estimate.canCoverBatch, false);
  assert.equal(estimate.shortfallResumes, 30);
});

test("MC-221: calculateBulkScoringCapacity handles uncapped budget and no historical cost data", () => {
  const uncapped = calculateBulkScoringCapacity({
    monthKey: "2026-12",
    monthlySpendCapUsd: null,
    spentUsd: 2,
    recentCostsUsd: [0.05],
    requestedBatchSize: 10,
  });
  assert.equal(uncapped.remainingBudgetUsd, null);
  assert.equal(uncapped.estimatedRemainingResumes, null);
  assert.equal(uncapped.canCoverBatch, null);
  assert.equal(uncapped.shortfallResumes, 0);

  const noData = calculateBulkScoringCapacity({
    monthKey: "2026-12",
    monthlySpendCapUsd: 10,
    spentUsd: 0,
    recentCostsUsd: [],
    requestedBatchSize: 10,
  });
  assert.equal(noData.avgCostPerResumeUsd, null);
  assert.equal(noData.estimatedRemainingResumes, null);
  assert.equal(noData.canCoverBatch, null);
});

test("MC-304: matchAutomationRules attaches a deterministic ruleRevision that changes on edit", () => {
  const v1 = [
    {
      id: "rule-1",
      name: "Stage alert",
      trigger: "application.status_changed",
      condition: "shortlist",
      action: "notify_recruiter",
      active: true,
    },
  ];
  const v2 = [{ ...v1[0], condition: "interview" }];

  const [m1] = matchAutomationRules(v1, "application.status_changed", "Moved to shortlist");
  const [m2] = matchAutomationRules(v2, "application.status_changed", "Moved to interview");

  assert.ok(m1 && m2);
  assert.equal(m1.ruleRevision, computeRuleRevision(m1));
  assert.notEqual(m1.ruleRevision, m2.ruleRevision);
});

test("MC-307: evaluateAutomationChainGuard halts circular chains and max depth with full trace", () => {
  const ok = evaluateAutomationChainGuard({
    ruleId: "rule-b",
    depth: 1,
    maxDepth: 5,
    visitedRuleIds: ["rule-a"],
    chainTrace: ["rule-a"],
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.reason, null);
  assert.deepEqual(ok.trace, ["rule-a", "rule-b"]);

  const cycle = evaluateAutomationChainGuard({
    ruleId: "rule-a",
    depth: 2,
    maxDepth: 5,
    visitedRuleIds: ["rule-a", "rule-b"],
    chainTrace: ["rule-a", "rule-b"],
  });
  assert.equal(cycle.allowed, false);
  assert.equal(cycle.reason, "cycle");
  assert.deepEqual(cycle.trace, ["rule-a", "rule-b", "rule-a"]);

  const tooDeep = evaluateAutomationChainGuard({
    ruleId: "rule-f",
    depth: 5,
    maxDepth: 5,
    visitedRuleIds: ["rule-a", "rule-b", "rule-c", "rule-d", "rule-e"],
    chainTrace: ["rule-a", "rule-b", "rule-c", "rule-d", "rule-e"],
  });
  assert.equal(tooDeep.allowed, false);
  assert.equal(tooDeep.reason, "max_depth");
  assert.deepEqual(tooDeep.trace, ["rule-a", "rule-b", "rule-c", "rule-d", "rule-e", "rule-f"]);
});
