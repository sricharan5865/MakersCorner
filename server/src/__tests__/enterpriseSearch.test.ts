import assert from "node:assert/strict";
import test from "node:test";
import { buildOpenSearchQueryBody, sanitizeLuceneQuery } from "../services/openSearchService";
import { buildQdrantPointId } from "../services/qdrantService";
import {
  buildOpenSearchDocFromCandidate,
  fuseResultsWithRrf,
} from "../services/enterpriseSearch";
import { CircuitBreaker } from "../lib/circuitBreaker";
import { getEmbeddingMetadata } from "../services/embeddingService";
import { isReadReplicaConfigured } from "../lib/prisma";

test("buildOpenSearchQueryBody applies BM25F weights, filters, and DPDP privacy rules", () => {
  const body = buildOpenSearchQueryBody({
    query: "Java Spring Boot",
    mandatory: true,
    requiredSkills: ["Kafka"],
    locationTerms: ["Bengaluru"],
    minExp: 3,
    maxExp: 8,
    minSalary: 12,
    maxSalary: 30,
    activeInDays: 30,
    verifiedMobile: true,
    attachedResume: true,
    callerOrgName: "Acme Corp",
    isSuperAdmin: false,
    requireDirectView: true,
    requireAiMatching: true,
    offset: 20,
    limit: 15,
  }) as {
    from: number;
    size: number;
    _source: boolean;
    query: { bool: { must: any[]; filter: any[]; must_not: any[] } };
  };

  assert.equal(body.from, 20);
  assert.equal(body.size, 15);
  assert.equal(body._source, false);
  assert.equal(body.query.bool.must[0].multi_match.operator, "and");
  assert.ok(body.query.bool.must[0].multi_match.fields.includes("skills^5"));

  // DPDP privacy must be enforced in must_not for non-super-admins
  const serializedMustNot = JSON.stringify(body.query.bool.must_not);
  assert.ok(serializedMustNot.includes("private"));
  assert.ok(serializedMustNot.includes("allowRecruiterDirectView"));
  assert.ok(serializedMustNot.includes("allowAiMatching"));
  assert.ok(serializedMustNot.includes("acme corp"));

  const serializedFilter = JSON.stringify(body.query.bool.filter);
  assert.ok(serializedFilter.includes("experienceYears"));
  assert.ok(serializedFilter.includes("expectedCtcLakhs"));
  assert.ok(serializedFilter.includes("Kafka"));
  assert.ok(serializedFilter.includes("Bengaluru"));
  assert.ok(serializedFilter.includes("hasPhone"));
  assert.ok(serializedFilter.includes("hasResume"));
});

test("buildOpenSearchQueryBody uses query_string in boolean mode", () => {
  const body = buildOpenSearchQueryBody({
    query: "(Java OR Kotlin) AND Microservices",
    booleanMode: true,
    isSuperAdmin: true,
  }) as {
    query: { bool: { must: any[]; must_not: any[] } };
  };

  assert.equal(body.query.bool.must[0].query_string.query, "( Java OR Kotlin ) AND Microservices");
  assert.equal(body.query.bool.must_not.length, 0);
});

test("buildQdrantPointId is deterministic and UUID-formatted", () => {
  const id1 = buildQdrantPointId("cand-1", "res-1", "resume_part_1");
  const id2 = buildQdrantPointId("cand-1", "res-1", "resume_part_1");
  const id3 = buildQdrantPointId("cand-1", "res-1", "resume_part_2");
  assert.equal(id1, id2);
  assert.notEqual(id1, id3);
  assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("fuseResultsWithRrf rewards candidates appearing in both OpenSearch and Qdrant", () => {
  const fused = fuseResultsWithRrf(
    [
      { id: "only-bm25", score: 12.5, highlight: "Java developer" },
      { id: "both", score: 10.2, highlight: "Senior Java + Spring" },
    ],
    [
      { candidateId: "only-vec", score: 0.91, text: "Distributed backend systems" },
      { candidateId: "both", score: 0.88, text: "Java microservices architecture" },
    ],
  );

  assert.equal(fused[0].id, "both");
  assert.equal(fused[0].bm25Rank, 2);
  assert.equal(fused[0].vectorRank, 2);
  assert.ok(fused[0].rrfScore > fused[1].rrfScore);
  assert.equal(fused.length, 3);
});

test("buildOpenSearchDocFromCandidate normalizes experience, salary, and DPDP privacy", () => {
  const doc = buildOpenSearchDocFromCandidate({
    id: "cand-42",
    phone: "+91 9876543210",
    headline: "Senior Backend Engineer · 6+ years",
    city: " Bengaluru ",
    summary: "Built Java microservices",
    skills: ["Java", "Spring Boot"],
    experienceJson: [{ role: "Staff Engineer", company: "TechCorp" }],
    currentCtc: "22 LPA",
    expectedCtc: "3000000",
    noticePeriod: "30 days",
    resumeText: "Java Kafka PostgreSQL",
    privacyJson: {
      visibilityMode: "Active",
      blockedCompanies: ["Blocked Ltd"],
      dpdpConsents: {
        allowRecruiterDirectView: true,
        allowAiMatching: false,
      },
    },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-06-01T00:00:00.000Z"),
    user: { fullName: "Asha Rao", email: "asha@example.com" },
    resumes: [
      {
        id: "res-1",
        title: "Backend CV",
        targetRole: "Backend Engineer",
        primarySkills: ["Java"],
        extractedText: "Docker Kubernetes",
      },
    ],
  });

  assert.equal(doc.cityNormalized, "bengaluru");
  assert.equal(doc.experienceYears, 6);
  assert.equal(doc.currentCtcLakhs, 22);
  assert.equal(doc.expectedCtcLakhs, 30);
  assert.equal(doc.visibilityMode, "active");
  assert.deepEqual(doc.blockedCompanies, ["blocked ltd"]);
  assert.equal(doc.allowRecruiterDirectView, true);
  assert.equal(doc.allowAiMatching, false);
  assert.ok(doc.resumeText.includes("Docker Kubernetes"));
});

test("read replica flag defaults to false when DATABASE_READ_URL is unset", () => {
  if (!process.env.DATABASE_READ_URL) {
    assert.equal(isReadReplicaConfigured, false);
  }
});

test("sanitizeLuceneQuery escapes reserved chars while preserving Boolean operators and phrases", () => {
  const sanitized = sanitizeLuceneQuery('(C++ OR "Node.js developer") AND NOT Java:8');
  assert.equal(sanitized, '( C\\+\\+ OR "Node.js developer" ) AND NOT Java\\:8');
});

test("buildOpenSearchQueryBody supports search_after cursor and facet aggregations", () => {
  const body = buildOpenSearchQueryBody({
    query: "React",
    searchAfter: [4.2, "2026-06-01T00:00:00.000Z", "cand-1"],
    includeFacets: true,
    isSuperAdmin: true,
  }) as {
    from?: number;
    search_after?: Array<string | number>;
    aggs?: Record<string, unknown>;
  };

  assert.equal(body.from, undefined);
  assert.deepEqual(body.search_after, [4.2, "2026-06-01T00:00:00.000Z", "cand-1"]);
  assert.ok(body.aggs?.cities);
  assert.ok(body.aggs?.skills);
  assert.ok(body.aggs?.noticePeriods);
  assert.ok(body.aggs?.experienceBuckets);
});

test("CircuitBreaker opens after threshold failures and closes after successful probe", () => {
  const cb = new CircuitBreaker("test", { failureThreshold: 3, cooldownMs: 10_000 });
  assert.equal(cb.canAttempt(1000), true);
  cb.recordFailure("err1", 1000);
  cb.recordFailure("err2", 2000);
  assert.equal(cb.snapshot(2500).state, "closed");

  cb.recordFailure("err3", 3000);
  assert.equal(cb.snapshot(3500).state, "open");
  assert.equal(cb.canAttempt(5000), false);

  // After cooldown expires -> half-open probe allowed
  assert.equal(cb.canAttempt(13_000), true);
  assert.equal(cb.snapshot(13_000).state, "half-open");

  cb.recordSuccess();
  assert.equal(cb.snapshot(13_100).state, "closed");
  assert.equal(cb.snapshot(13_100).consecutiveFailures, 0);
});

test("getEmbeddingMetadata returns hash-bow-64 fallback when no provider configured", () => {
  const meta = getEmbeddingMetadata();
  assert.equal(meta.model, "hash-bow-64");
  assert.equal(meta.dim, 64);
});

test("buildOpenSearchQueryBody handles maxExp without minExp, includeNoSalary, and wildcard blocklist", () => {
  const body = buildOpenSearchQueryBody({
    maxExp: 5,
    minSalary: 10,
    includeNoSalary: true,
    callerOrgName: "Acme Corp",
    isSuperAdmin: false,
  }) as {
    query: { bool: { filter: any[]; must_not: any[] } };
  };

  const filterJson = JSON.stringify(body.query.bool.filter);
  const mustNotJson = JSON.stringify(body.query.bool.must_not);
  // maxExp without minExp must include profiles where experienceYears is absent
  assert.ok(filterJson.includes('"field":"experienceYears"'));
  // includeNoSalary must require both expectedCtcLakhs and currentCtcLakhs absent
  assert.ok(filterJson.includes('"field":"expectedCtcLakhs"'));
  assert.ok(filterJson.includes('"field":"currentCtcLakhs"'));
  // blockedCompanies must use case-insensitive wildcard substring matching
  assert.ok(mustNotJson.includes('"wildcard"'));
  assert.ok(mustNotJson.includes("*acme corp*"));
});

test("buildEventIdempotencyKey is deterministic per candidate event identity", async () => {
  const { buildEventIdempotencyKey } = await import("../lib/events");
  const k1 = buildEventIdempotencyKey("candidate.indexed", { candidateId: "c1" });
  const k2 = buildEventIdempotencyKey("candidate.indexed", { candidateId: "c1" });
  assert.equal(k1, k2);
  const k3 = buildEventIdempotencyKey("candidate.indexed", { candidateId: "c2" });
  assert.notEqual(k1, k3);
});
