import test from "node:test";
import assert from "node:assert/strict";
import { ALLOWED_STAGES, TERMINAL_STAGES, isAllowedStage, isPermittedTerminalTransition } from "../lib/stages";
import {
  buildEventIdempotencyKey,
  getDomainEventMetrics,
  resetDomainEventStateForTests,
  runWithRetry,
} from "../lib/events";
import { generateInterviewIcs } from "../lib/ics";
import { isCandidateBlockedForOrg, isCandidateDiscoverableToOrg } from "../lib/privacy";
import { parseCompensationAmount } from "../services/offerDocxGenerator";

test("hired applications can join without reopening other terminal stages", () => {
  assert.equal(isPermittedTerminalTransition("Hired", "Joined"), true);
  assert.equal(isPermittedTerminalTransition("Hired", "Shortlisted"), false);
  assert.equal(isPermittedTerminalTransition("Joined", "Interview"), false);
  assert.equal(isPermittedTerminalTransition("Withdrawn", "Applied"), false);
  assert.equal(isPermittedTerminalTransition("Interview", "Hired"), true);
});
import { computeOpeningDelta } from "../lib/stageTransitions";
import { enqueueOutboxEvent } from "../lib/outboxWorker";

test("pipeline stages validate allowed and terminal states", () => {
  assert.ok(isAllowedStage("Applied"));
  assert.ok(isAllowedStage("Under review"));
  assert.ok(isAllowedStage("Offer Released"));
  assert.ok(isAllowedStage("Hired"));
  assert.equal(isAllowedStage("Invalid Stage"), false);

  assert.ok(TERMINAL_STAGES.has("Hired"));
  assert.ok(TERMINAL_STAGES.has("Joined"));
  assert.ok(TERMINAL_STAGES.has("Withdrawn"));
  assert.equal(TERMINAL_STAGES.has("Shortlisted"), false);
  assert.ok(ALLOWED_STAGES.length >= 10);
});

test("domain events retry transient failures and track metrics", async () => {
  resetDomainEventStateForTests();
  let calls = 0;

  const result = await runWithRetry(
    "application.status_changed",
    "app-retry-1",
    async () => {
      calls += 1;
      if (calls < 3) throw new Error("transient DB error");
    },
    { maxAttempts: 3, baseDelayMs: 0, dedupeWindowMs: 5000 },
  );

  assert.equal(result.ok, true);
  assert.equal(result.attempts, 3);
  assert.equal(calls, 3);

  const metrics = getDomainEventMetrics();
  assert.equal(metrics.succeeded, 1);
  assert.equal(metrics.retried, 2);
  assert.equal(metrics.failed, 0);
  assert.equal(metrics.deadLetterCount, 0);
});

test("domain events suppress duplicates within the dedupe window", async () => {
  resetDomainEventStateForTests();
  let calls = 0;
  const key = buildEventIdempotencyKey("offer.accepted", {
    offerId: "off-1",
    applicationId: "app-1",
    candidateId: "cand-1",
    organizationId: "org-1",
    roleTitle: "Engineer",
    candidateName: "Sri Charan",
  });

  const first = await runWithRetry(
    "offer.accepted",
    key,
    async () => {
      calls += 1;
    },
    { baseDelayMs: 0, dedupeWindowMs: 60_000 },
  );
  const second = await runWithRetry(
    "offer.accepted",
    key,
    async () => {
      calls += 1;
    },
    { baseDelayMs: 0, dedupeWindowMs: 60_000 },
  );

  assert.equal(first.ok, true);
  assert.equal(second.deduplicated, true);
  assert.equal(calls, 1);
  assert.equal(getDomainEventMetrics().deduplicated, 1);
});

test("domain events record permanent failures in dead-letter queue and allow re-dispatch", async () => {
  resetDomainEventStateForTests();

  const failed = await runWithRetry(
    "document.uploaded",
    "doc-fail-1",
    async () => {
      throw new Error("SMTP timeout");
    },
    { maxAttempts: 2, baseDelayMs: 0, dedupeWindowMs: 60_000 },
  );

  assert.equal(failed.ok, false);
  assert.equal(failed.attempts, 2);
  const metrics = getDomainEventMetrics();
  assert.equal(metrics.failed, 1);
  assert.equal(metrics.deadLetterCount, 1);
  assert.equal(metrics.recentFailures[0]?.error, "SMTP timeout");

  // Dedupe entry should be cleared on failure so a later retry succeeds.
  const recovered = await runWithRetry(
    "document.uploaded",
    "doc-fail-1",
    async () => undefined,
    { maxAttempts: 1, baseDelayMs: 0, dedupeWindowMs: 60_000 },
  );
  assert.equal(recovered.ok, true);
});

test("candidate privacy enforces blocklist, stealth mode, and DPDP consents", () => {
  const blockedPrefs = {
    visibilityMode: "public",
    blockedCompanies: ["Acme Corp"],
    dpdpConsents: { allowAiMatching: true, allowRecruiterDirectView: true },
  };
  assert.equal(isCandidateBlockedForOrg(blockedPrefs, "Acme Corp India"), true);
  assert.equal(isCandidateBlockedForOrg(blockedPrefs, "Beta Labs"), false);
  assert.equal(isCandidateDiscoverableToOrg(blockedPrefs, "Acme Corp"), false);
  assert.equal(isCandidateDiscoverableToOrg(blockedPrefs, "Beta Labs"), true);

  assert.equal(
    isCandidateDiscoverableToOrg({ visibilityMode: "stealth" }, "Beta Labs"),
    false,
  );
  assert.equal(
    isCandidateDiscoverableToOrg(
      { dpdpConsents: { allowAiMatching: false } },
      "Beta Labs",
      { requireAiMatching: true },
    ),
    false,
  );
});

test("interview ICS generator outputs RFC-5545 calendar with VALARM and escaping", () => {
  const ics = generateInterviewIcs({
    uid: "iv-123",
    title: "Technical Round; React, Node.js",
    description: "Line 1\nLine 2",
    location: "Google Meet",
    start: new Date("2026-12-25T10:00:00.000Z"),
    durationMins: 45,
  });

  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /UID:iv-123@makerscorner\.ai/);
  assert.match(ics, /DTSTART:20261225T100000Z/);
  assert.match(ics, /DTEND:20261225T104500Z/);
  assert.match(ics, /SUMMARY:Technical Round\\; React\\, Node\.js/);
  assert.match(ics, /DESCRIPTION:Line 1\\nLine 2/);
  assert.match(ics, /BEGIN:VALARM/);
  assert.match(ics, /TRIGGER:-PT60M/);
});

test("offer compensation parser handles LPA ranges, Cr, and k safely", () => {
  assert.equal(parseCompensationAmount("18-24 LPA"), 1800000);
  assert.equal(parseCompensationAmount("1.5 Cr"), 15000000);
  assert.equal(parseCompensationAmount("24 LPA"), 2400000);
  assert.equal(parseCompensationAmount("80k"), 80000);
  assert.equal(parseCompensationAmount(""), 0);
});

test("shared stage opening delta prevents double-consuming hired seats", () => {
  assert.equal(computeOpeningDelta("Offer Released", "Hired"), -1);
  assert.equal(computeOpeningDelta("Shortlisted", "Joined"), -1);
  assert.equal(computeOpeningDelta("Hired", "Joined"), 0);
  assert.equal(computeOpeningDelta("Joined", "Hired"), 0);
  assert.equal(computeOpeningDelta("Hired", "Shortlisted"), 1);
  assert.equal(computeOpeningDelta("Applied", "Shortlisted"), 0);
});

test("outbox enqueue is idempotent on duplicate unique keys", async () => {
  const seen = new Set<string>();
  const fakeClient = {
    domainEventOutbox: {
      create: async (args: { data: { idempotencyKey: string } }) => {
        if (seen.has(args.data.idempotencyKey)) {
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        }
        seen.add(args.data.idempotencyKey);
        return args.data;
      },
    },
  } as unknown as Parameters<typeof enqueueOutboxEvent>[0];

  const payload = {
    offerId: "off-99",
    applicationId: "app-99",
    candidateId: "cand-99",
    organizationId: "org-99",
    roleTitle: "Staff Engineer",
    candidateName: "Sri Charan",
  };
  const first = await enqueueOutboxEvent(fakeClient, "offer.accepted", payload);
  const second = await enqueueOutboxEvent(fakeClient, "offer.accepted", payload);

  assert.equal(first.enqueued, true);
  assert.equal(second.enqueued, false);
  assert.equal(first.idempotencyKey, second.idempotencyKey);
});
