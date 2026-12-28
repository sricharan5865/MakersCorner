import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  recordProviderCallOutcome,
  getProviderAttemptMetrics,
  resetProviderAttemptMetrics,
  finalizeOllamaTiming,
  classifyAIRequestQueue,
  DocumentQueueScheduler,
  comparePromptRevisionOutputs,
  createBulkAIRun,
  markBulkAIRunItemComplete,
  cancelBulkAIRun,
  getBulkAIRunStatus,
  isBulkAIRunCancelled,
  clearBulkAIRuns,
  recordExtractionCorrection,
  getExtractionCorrectionDrift,
  resetExtractionCorrectionStats,
  expireAIApprovalsForClosedJob,
} from "../services/aiProvider";

import {
  recordIndexingLagSample,
  getIndexingLagSummary,
  resetIndexingLagSamples,
  recordPostgresFallback,
  getPostgresFallbackSummary,
  resetPostgresFallbackEvents,
  compareIndexPlan,
  buildFastFirstPageResult,
  advanceCursorThroughFilteredPages,
  recordSearchEfficiencySample,
  getSearchEfficiencySummary,
  resetSearchEfficiencySamples,
  verifyAliasSwitchSentinels,
} from "../lib/postgresKeywordSearch";

import { reconcileDeletionRequest } from "../routes/ops";

import {
  categorizeInterviewCounts,
  capTodayList,
  buildDrillDownFilterParams,
  filterRecordsForDrillDown,
  computeCohortStageConversion,
  computeMultiApplicationStats,
  reconcilePipelineSnapshots,
} from "../lib/reportingMetrics";

import {
  EventBurstCoalescer,
  AccountStreamCoordinator,
  ScopedTtlCache,
  resolveCachedDashboardRefresh,
  PortalStateSliceController,
  buildFolderMembershipPatch,
  applyFolderMembershipPatch,
} from "../lib/portalPerfGuards";

import {
  benchmarkSearchCacheStates,
  RequestSequenceGuard,
  compareSearchSubmissionParity,
  measureJsonBytes,
  comparePayloadBodySizes,
  verifyDeploymentSubpathUrls,
  summarizeSlowestBrowserChecks,
} from "../lib/releaseQualityChecks";

describe("AI operations (MC-222..MC-230)", () => {
  it("MC-222: meters retries separately from successful first attempts", () => {
    resetProviderAttemptMetrics();
    const afterRetrySuccess = recordProviderCallOutcome("gemini", false, 2, true);
    assert.equal(afterRetrySuccess.totalCalls, 2);
    assert.equal(afterRetrySuccess.retries, 1);
    assert.equal(afterRetrySuccess.firstAttemptSuccesses, 0);
    assert.equal(afterRetrySuccess.completedTasks, 1);

    recordProviderCallOutcome("gemini", true, 1, true);
    const [summary] = getProviderAttemptMetrics("gemini");
    assert.equal(summary.totalCalls, 3);
    assert.equal(summary.retries, 1);
    assert.equal(summary.firstAttemptSuccesses, 1);
    assert.equal(summary.completedTasks, 2);
  });

  it("MC-224: reports Ollama queue duration and generation duration independently", () => {
    const timing = finalizeOllamaTiming(1000, 1450, 2250);
    assert.equal(timing.queueDurationMs, 450);
    assert.equal(timing.generationDurationMs, 800);
    assert.equal(timing.totalDurationMs, 1250);
  });

  it("MC-225: routes long resumes to document_batch so interactive prompts bypass the queue", async () => {
    assert.equal(classifyAIRequestQueue("Short question?"), "interactive");
    assert.equal(classifyAIRequestQueue("x".repeat(5000)), "document_batch");

    const scheduler = new DocumentQueueScheduler(1);
    const order: string[] = [];
    let releaseDoc!: () => void;
    const docGate = new Promise<void>((resolve) => {
      releaseDoc = resolve;
    });

    const doc1 = scheduler.run("document_batch", async () => {
      order.push("doc1:start");
      await docGate;
      order.push("doc1:end");
    });
    const doc2 = scheduler.run("document_batch", async () => {
      order.push("doc2:start");
    });
    const interactive = scheduler.run("interactive", async () => {
      order.push("interactive:done");
      return "ok";
    });

    assert.equal(await interactive, "ok");
    assert.equal(scheduler.getStats().documentBatchQueued, 1);
    releaseDoc();
    await Promise.all([doc1, doc2]);
    assert.deepEqual(order, ["doc1:start", "interactive:done", "doc1:end", "doc2:start"]);
  });

  it("MC-227: compares prompt revisions and flags newly missing evidence fields", () => {
    const report = comparePromptRevisionOutputs([
      {
        id: "ex-1",
        baselineOutput: { candidateName: "Asha", employmentDates: ["2021-2024"], city: "Bengaluru" },
        proposedOutput: { candidateName: "Asha", employmentDates: [], city: "Bengaluru" },
      },
    ]);
    assert.equal(report.safeToPublish, false);
    assert.equal(report.examplesWithRegressions, 1);
    assert.deepEqual(report.newlyMissingFields, ["employmentDates"]);
  });

  it("MC-228: cancels pending bulk AI work while keeping completed scores available", () => {
    clearBulkAIRuns();
    createBulkAIRun<number>("run-1", 4);
    assert.equal(markBulkAIRunItemComplete("run-1", "c1", 82), true);
    assert.equal(markBulkAIRunItemComplete("run-1", "c2", 91), true);

    const cancelled = cancelBulkAIRun<number>("run-1");
    assert.equal(cancelled?.state, "CANCELLED");
    assert.equal(isBulkAIRunCancelled("run-1"), true);
    assert.equal(markBulkAIRunItemComplete("run-1", "c3", 70), false);

    const status = getBulkAIRunStatus<number>("run-1");
    assert.equal(status?.completedItems, 2);
    assert.equal(status?.pendingItems, 2);
    assert.deepEqual(status?.completedResults, { c1: 82, c2: 91 });
  });

  it("MC-229: tracks extraction corrections separately by model and field", () => {
    resetExtractionCorrectionStats();
    recordExtractionCorrection({ model: "llama3.2:3b", field: "employmentDates" });
    recordExtractionCorrection({ model: "llama3.2:3b", field: "employmentDates" });
    recordExtractionCorrection({ model: "llama3.2:3b", field: "city" });
    recordExtractionCorrection({ model: "gemini-2.0-flash", field: "city" });

    const llamaDrift = getExtractionCorrectionDrift("llama3.2:3b");
    assert.equal(llamaDrift.length, 2);
    assert.equal(llamaDrift[0].field, "employmentDates");
    assert.equal(llamaDrift[0].count, 2);
    assert.equal(llamaDrift[1].field, "city");
    assert.equal(llamaDrift[1].count, 1);
  });

  it("MC-230: expires unreviewed AI approvals when underlying job closes", () => {
    const { updated, expiredCount } = expireAIApprovalsForClosedJob(
      [
        { id: "a1", jobId: "job-1", status: "PENDING", canApprove: true },
        { id: "a2", jobId: "job-1", status: "APPROVED", canApprove: false },
        { id: "a3", jobId: "job-2", status: "PENDING", canApprove: true },
      ],
      "job-1",
      "CLOSED",
      "2026-12-26T00:00:00.000Z",
    );
    assert.equal(expiredCount, 1);
    assert.equal(updated[0].status, "EXPIRED");
    assert.equal(updated[0].canApprove, false);
    assert.equal(updated[1].status, "APPROVED");
    assert.equal(updated[2].status, "PENDING");
    assert.equal(updated[2].canApprove, true);
  });
});

describe("Search infrastructure (MC-232..MC-240)", () => {
  it("MC-232: records indexing-lag sample from edit save to search visibility", () => {
    resetIndexingLagSamples();
    const sample = recordIndexingLagSample({
      candidateId: "cand-1",
      savedAt: "2026-12-26T00:00:00.000Z",
      visibleInSearchAt: "2026-12-26T00:00:02.300Z",
    });
    assert.equal(sample.lagMs, 2300);
    const summary = getIndexingLagSummary();
    assert.equal(summary.count, 1);
    assert.equal(summary.avgLagMs, 2300);
    assert.equal(summary.p95LagMs, 2300);
  });

  it("MC-234: distinguishes unsupported_filter from service_failure fallback reasons", () => {
    resetPostgresFallbackEvents();
    recordPostgresFallback({ reason: "unsupported_filter", detail: "boolean designation AST", queryType: "designation" });
    recordPostgresFallback({ reason: "service_failure", detail: "OpenSearch ECONNREFUSED" });
    const summary = getPostgresFallbackSummary();
    assert.equal(summary.total, 2);
    assert.equal(summary.byReason.unsupported_filter, 1);
    assert.equal(summary.byReason.service_failure, 1);
  });

  it("MC-235: compares read savings vs write cost for proposed indexes", () => {
    const plan = compareIndexPlan({
      indexName: "idx_candidate_salary_exp",
      beforeReadCostMs: 120,
      afterReadCostMs: 18,
      writeOverheadMs: 6,
      beforeRowsScanned: 50000,
      afterRowsScanned: 800,
    });
    assert.equal(plan.readSavingsMs, 102);
    assert.equal(plan.writeCostMs, 6);
    assert.equal(plan.recommend, true);
  });

  it("MC-237: returns fast first page with explicit pending count before exact total", () => {
    const pending = buildFastFirstPageResult({ items: ["c1", "c2"], hasMore: true, countTimeoutReached: true });
    assert.equal(pending.countStatus, "pending");
    assert.equal(pending.countPending, true);
    assert.equal(pending.total, null);

    const exact = buildFastFirstPageResult({ items: ["c1", "c2"], hasMore: true, exactTotal: 142 });
    assert.equal(exact.countStatus, "exact");
    assert.equal(exact.countPending, false);
    assert.equal(exact.total, 142);
  });

  it("MC-238: advances cursor across fully suppressed stale pages without looping", async () => {
    const pages: Record<string, { items: Array<{ id: string; stale: boolean }>; nextCursor: string | null }> = {
      start: { items: [{ id: "s1", stale: true }, { id: "s2", stale: true }], nextCursor: "p2" },
      p2: { items: [{ id: "ok1", stale: false }], nextCursor: null },
    };
    const result = await advanceCursorThroughFilteredPages({
      fetchPage: async (cursor) => pages[cursor ?? "start"],
      isEligible: (item) => !item.stale,
      limit: 5,
    });
    assert.deepEqual(result.items.map((x) => x.id), ["ok1"]);
    assert.equal(result.pagesFetched, 2);
    assert.equal(result.suppressedCount, 2);
    assert.equal(result.stoppedReason, "exhausted");
  });

  it("MC-239: samples rows examined per displayed search card", () => {
    resetSearchEfficiencySamples();
    const broad = recordSearchEfficiencySample({ queryLabel: "broad", rowsExamined: 400, displayedCards: 20 });
    const narrow = recordSearchEfficiencySample({ queryLabel: "narrow", rowsExamined: 40, displayedCards: 20 });
    assert.equal(broad.rowsPerCard, 20);
    assert.equal(narrow.rowsPerCard, 2);
    assert.equal(getSearchEfficiencySummary().length, 2);
  });

  it("MC-240: stops alias promotion when any sentinel profile is missed", async () => {
    const failed = await verifyAliasSwitchSentinels({
      previousAlias: "candidates_v1",
      candidateAlias: "candidates_v2",
      sentinels: [{ query: "rust kubernetes", expectedProfileId: "sentinel-99" }],
      runQuery: async () => ["other-1"],
    });
    assert.equal(failed.promoted, false);
    assert.equal(failed.activeAlias, "candidates_v1");
    assert.equal(failed.missedSentinels.length, 1);

    const passed = await verifyAliasSwitchSentinels({
      previousAlias: "candidates_v1",
      candidateAlias: "candidates_v2",
      sentinels: [{ query: "rust kubernetes", expectedProfileId: "sentinel-99" }],
      runQuery: async () => ["sentinel-99"],
    });
    assert.equal(passed.promoted, true);
    assert.equal(passed.activeAlias, "candidates_v2");
  });
});

describe("Workflow recovery (MC-310)", () => {
  it("MC-310: reports partial deletion unresolved stores and retries only those stores", () => {
    const result = reconcileDeletionRequest({
      requestId: "del-42",
      stores: [
        { store: "files", status: "DELETED" },
        { store: "search_index", status: "FAILED", error: "timeout" },
        { store: "derived_ai", status: "PENDING" },
      ],
    });
    assert.equal(result.status, "PARTIAL");
    assert.deepEqual(result.completedStores, ["files"]);
    assert.deepEqual(result.storesToRetry, ["search_index", "derived_ai"]);
  });
});

describe("Data and reporting (MC-283..MC-290)", () => {
  it("MC-283: distinguishes upcoming, completed, and cancelled interviews", () => {
    const now = new Date("2026-12-26T10:00:00.000Z");
    const counts = categorizeInterviewCounts(
      [
        { id: "i1", status: "SCHEDULED", scheduledAt: "2026-12-27T10:00:00.000Z" },
        { id: "i2", status: "COMPLETED", scheduledAt: "2026-12-25T10:00:00.000Z" },
        { id: "i3", status: "CANCELLED", scheduledAt: "2026-12-28T10:00:00.000Z" },
      ],
      now,
    );
    assert.deepEqual(counts, { upcoming: 1, completed: 1, cancelled: 1, totalHistory: 3 });
  });

  it("MC-285: caps Today list at 25 and reports remaining count", () => {
    const items = Array.from({ length: 31 }, (_, i) => `item-${i}`);
    const capped = capTodayList(items, 25);
    assert.equal(capped.visibleCount, 25);
    assert.equal(capped.remainingCount, 6);
    assert.equal(capped.truncated, true);
  });

  it("MC-286: drill-downs reuse exact date, scope, and stage filters", () => {
    const spec = {
      organizationId: "org-1",
      stage: "shortlisted",
      dateFrom: "2026-12-01T00:00:00.000Z",
      dateTo: "2026-12-31T23:59:59.000Z",
    };
    const qs = buildDrillDownFilterParams(spec);
    assert.equal(qs.get("organizationId"), "org-1");
    assert.equal(qs.get("stage"), "shortlisted");

    const filtered = filterRecordsForDrillDown(
      [
        { id: "a1", organizationId: "org-1", stage: "Shortlisted", createdAt: "2026-12-10T00:00:00.000Z" },
        { id: "a2", organizationId: "org-2", stage: "Shortlisted", createdAt: "2026-12-10T00:00:00.000Z" },
        { id: "a3", organizationId: "org-1", stage: "Rejected", createdAt: "2026-12-10T00:00:00.000Z" },
      ],
      spec,
    );
    assert.deepEqual(filtered.map((r) => r.id), ["a1"]);
  });

  it("MC-287: excludes immature recent applicants from completed 30-day cohort conversion", () => {
    const asOf = new Date("2026-12-26T00:00:00.000Z");
    const report = computeCohortStageConversion(
      [
        { id: "m1", enteredAt: "2026-11-01T00:00:00.000Z", stage: "hired" },
        { id: "m2", enteredAt: "2026-11-10T00:00:00.000Z", stage: "applied" },
        { id: "r1", enteredAt: "2026-12-25T00:00:00.000Z", stage: "applied" },
      ],
      { cohortWindowDays: 30, targetStage: "hired", asOf },
    );
    assert.equal(report.matureCount, 2);
    assert.equal(report.immatureExcludedCount, 1);
    assert.equal(report.convertedCount, 1);
    assert.equal(report.conversionRatePct, 50);
  });

  it("MC-289: counts one person with three active applications correctly", () => {
    const stats = computeMultiApplicationStats([
      { applicationId: "app-1", applicantId: "p1", active: true },
      { applicationId: "app-2", applicantId: "p1", active: true },
      { applicationId: "app-3", applicantId: "p1", active: true },
      { applicationId: "app-4", applicantId: "p2", active: false },
    ]);
    assert.equal(stats.uniqueApplicants, 1);
    assert.equal(stats.totalActiveApplications, 3);
    assert.equal(stats.applicantsWithMultipleActive, 1);
  });

  it("MC-290: reconciles opening + entries - exits against closing snapshot", () => {
    const balanced = reconcilePipelineSnapshots({ openingCount: 100, entries: 25, exits: 15, closingCount: 110 });
    assert.equal(balanced.isBalanced, true);
    assert.equal(balanced.discrepancy, 0);

    const drift = reconcilePipelineSnapshots({ openingCount: 100, entries: 25, exits: 15, closingCount: 112 });
    assert.equal(drift.isBalanced, false);
    assert.equal(drift.discrepancy, 2);
  });
});

describe("Portal performance (MC-273..MC-280)", () => {
  it("MC-273: coalesces bursts of events into one refresh per resource", () => {
    const flushes: Array<Map<string, number>> = [];
    const coalescer = new EventBurstCoalescer((map) => flushes.push(map), 10_000);
    for (let i = 0; i < 10; i += 1) {
      coalescer.push("applications:list");
    }
    const flushed = coalescer.flushNow();
    assert.equal(flushes.length, 1);
    assert.equal(flushed.get("applications:list"), 10);
  });

  it("MC-274: shares one upstream stream across three tabs for same account", () => {
    const coordinator = new AccountStreamCoordinator<string>();
    let opened = 0;
    let closed = 0;
    let emitFn!: (payload: string) => void;
    const open = (emit: (payload: string) => void) => {
      opened += 1;
      emitFn = emit;
      return {
        close: () => {
          closed += 1;
        },
      };
    };

    const received: string[][] = [[], [], []];
    const u1 = coordinator.subscribe("acct-1", open, (m) => received[0].push(m));
    const u2 = coordinator.subscribe("acct-1", open, (m) => received[1].push(m));
    const u3 = coordinator.subscribe("acct-1", open, (m) => received[2].push(m));
    assert.equal(opened, 1);
    emitFn("ping");
    assert.deepEqual(received, [["ping"], ["ping"], ["ping"]]);
    u1();
    u2();
    assert.equal(closed, 0);
    u3();
    assert.equal(closed, 1);
  });

  it("MC-276: reuses job options within 30 seconds", async () => {
    const cache = new ScopedTtlCache<string[]>(30_000);
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return ["job-1", "job-2"];
    };
    await cache.getOrLoad("org-1:jobs", loader, 1000);
    await cache.getOrLoad("org-1:jobs", loader, 15_000);
    assert.equal(calls, 1);
    await cache.getOrLoad("org-1:jobs", loader, 40_000);
    assert.equal(calls, 2);
  });

  it("MC-277: preserves cached dashboard counters and exposes age + retry on refresh failure", async () => {
    const result = await resolveCachedDashboardRefresh({
      cachedData: { openJobs: 12 },
      cachedAt: 1000,
      nowMs: 121_000,
      fetchFresh: async () => {
        throw new Error("Network down");
      },
    });
    assert.equal(result.stale, true);
    assert.equal(result.canRetry, true);
    assert.deepEqual(result.data, { openJobs: 12 });
    assert.equal(result.lastUpdatedLabel, "Last updated 2m ago");
  });

  it("MC-279: isolates application state updates from profile state subscribers", () => {
    const controller = new PortalStateSliceController({ stage: "Applied" }, { headline: "Engineer" });
    let appHits = 0;
    let profileHits = 0;
    controller.subscribeApplication(() => {
      appHits += 1;
    });
    controller.subscribeProfile(() => {
      profileHits += 1;
    });
    controller.updateApplication({ stage: "Shortlisted" });
    assert.equal(appHits, 1);
    assert.equal(profileHits, 0);
  });

  it("MC-280: persists folder memberships as minimal deltas independent of profile content", () => {
    const patch = buildFolderMembershipPatch({
      userId: "u1",
      candidateId: "c1",
      folderId: "f1",
      action: "ADD",
      nowIso: "2026-12-26T00:00:00.000Z",
    });
    assert.deepEqual(Object.keys(patch).sort(), ["action", "candidateId", "folderId", "updatedAt", "userId"]);
    const updated = applyFolderMembershipPatch({}, patch);
    assert.deepEqual(updated, { f1: ["c1"] });
  });
});

describe("Quality and release (MC-292..MC-300)", () => {
  it("MC-292: benchmarks empty, fresh, and expired cache scenarios distinctly", async () => {
    const report = await benchmarkSearchCacheStates({
      empty: async () => ({ networkRequests: 1, cacheHit: false }),
      fresh: async () => ({ networkRequests: 0, cacheHit: true }),
      expired: async () => ({ networkRequests: 1, cacheHit: false }),
    });
    assert.deepEqual(report.map((r) => r.scenario), ["empty", "fresh", "expired"]);
    assert.equal(report[1].networkRequests, 0);
    assert.equal(report[1].cacheHit, true);
  });

  it("MC-294: rejects stale overlapping responses and responses after route close", () => {
    const guard = new RequestSequenceGuard();
    const t1 = guard.nextRequestToken();
    const t2 = guard.nextRequestToken();
    assert.equal(guard.shouldApply(t1), false);
    assert.equal(guard.shouldApply(t2), true);
    guard.closeRoute();
    assert.equal(guard.shouldApply(t2), false);
  });

  it("MC-296: verifies keyboard and button search submission parity", () => {
    const parity = compareSearchSubmissionParity(
      { orderedIds: ["c1", "c2"], totalCount: 2, accessibleStatus: "2 results found" },
      { orderedIds: ["c1", "c2"], totalCount: 2, accessibleStatus: "2 results found" },
    );
    assert.equal(parity.matches, true);
  });

  it("MC-297: detects payload size regression when document text bloats a search card", () => {
    const baselineBytes = measureJsonBytes({ id: "c1", name: "Asha", skills: ["React"] });
    const bloatedBytes = measureJsonBytes({ id: "c1", name: "Asha", skills: ["React"], resumeText: "x".repeat(2000) });
    const diff = comparePayloadBodySizes({ label: "search-card", baselineBytes, candidateBytes: bloatedBytes });
    assert.equal(diff.regressed, true);
  });

  it("MC-298: validates bundle scripts and home link under deployment subpath", () => {
    const ok = verifyDeploymentSubpathUrls({
      basePath: "/app",
      directRoute: "/app/employer/search",
      scriptSrcs: ["/app/assets/index.js"],
      homeHref: "/app/",
    });
    assert.equal(ok.passed, true);

    const bad = verifyDeploymentSubpathUrls({
      basePath: "/app",
      directRoute: "/app/employer/search",
      scriptSrcs: ["/assets/index.js"],
      homeHref: "/",
    });
    assert.equal(bad.passed, false);
    assert.deepEqual(bad.invalidScripts, ["/assets/index.js"]);
  });

  it("MC-300: reports slowest browser check per portal and retains flaky retry history", () => {
    const report = summarizeSlowestBrowserChecks([
      {
        portal: "employer",
        testName: "search filter flow",
        attempts: [
          { passed: false, durationMs: 3200 },
          { passed: true, durationMs: 2800 },
        ],
      },
      {
        portal: "employer",
        testName: "quick nav",
        attempts: [{ passed: true, durationMs: 500 }],
      },
    ]);
    assert.equal(report.length, 1);
    assert.equal(report[0].testName, "search filter flow");
    assert.equal(report[0].flaky, true);
    assert.equal(report[0].retryCount, 1);
    assert.equal(report[0].finalPassed, true);
  });
});
