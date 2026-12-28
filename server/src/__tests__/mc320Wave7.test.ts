import { describe, it } from "node:test";
import assert from "node:assert/strict";
import prisma from "../lib/prisma";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import {
  buildRagFallbackCandidateWhere,
  computeRrfDiagnostics,
  filterVisibleRagSources,
} from "../services/ragSearch";
import {
  appendAtsScoreHistory,
  buildAtsScoreHistoryKey,
  buildFactorChallengePayload,
  diffRoleRequirements,
  type StoredAtsAssessment,
} from "../services/atsScoring";
import {
  computeApprovalDigest,
  isApprovalDigestValid,
} from "../lib/approvals";
import {
  compareIndexRevision,
  parseNormalizedExperienceYears,
  parseNormalizedPayLacs,
  parseNumericFilterRange,
} from "../lib/postgresKeywordSearch";

function makeAssessment(overrides: Partial<StoredAtsAssessment> = {}): StoredAtsAssessment {
  return {
    atsScore: 78,
    ownCategoryScore: 78,
    ownCategoryMatchingSkills: ["TypeScript"],
    ownCategoryMissingSkills: [],
    ownCategoryReasoning: "Strong match",
    redFlags: [],
    jobId: null,
    jobTitle: null,
    jobMatchScore: null,
    jobMatchingSkills: [],
    jobMissingSkills: [],
    jobReasoning: "",
    checklist: [],
    passedCoreSkills: null,
    totalExperience: "5 years",
    method: "deterministic",
    scoredAt: "2026-12-26T00:00:00.000Z",
    ...overrides,
  };
}

describe("MC-201: Query-term-filtered RAG fallback candidate selection", () => {
  it("scopes org candidates with query-term OR clauses across profile and chunk fields", () => {
    const where = buildRagFallbackCandidateWhere({
      queryTokens: ["Rust", "kubernetes", "a", "RUST"],
      organizationId: "org-123",
      isSuperAdmin: false,
    }) as { AND?: Array<Record<string, unknown>> };

    assert.ok(Array.isArray(where.AND), "should combine org scope and query filter with AND");
    assert.equal(where.AND?.length, 2);
    assert.deepEqual(where.AND?.[0], {
      applications: { some: { job: { organizationId: "org-123" } } },
    });

    const orClauses = (where.AND?.[1] as { OR: Array<Record<string, unknown>> }).OR;
    assert.ok(Array.isArray(orClauses));
    // 2 deduplicated valid tokens ("rust", "kubernetes") * 6 field predicates = 12
    assert.equal(orClauses.length, 12);
    assert.deepEqual(orClauses[4], { skills: { hasSome: ["rust"] } });
    assert.deepEqual(orClauses[5], {
      resumeChunks: { some: { text: { contains: "rust", mode: "insensitive" } } },
    });
  });

  it("denies access without orgId for non-admin and omits org filter for superAdmin", () => {
    const unauth = buildRagFallbackCandidateWhere({
      queryTokens: ["python"],
      organizationId: null,
      isSuperAdmin: false,
    }) as { AND: Array<Record<string, unknown>> };
    assert.deepEqual(unauth.AND[0], { id: "__none__" });

    const admin = buildRagFallbackCandidateWhere({
      queryTokens: ["golang"],
      organizationId: null,
      isSuperAdmin: true,
    }) as { OR?: Array<Record<string, unknown>> };
    assert.ok(Array.isArray(admin.OR));
    assert.equal(admin.OR?.length, 6);

    const adminEmpty = buildRagFallbackCandidateWhere({
      queryTokens: [],
      organizationId: null,
      isSuperAdmin: true,
    });
    assert.deepEqual(adminEmpty, {});
  });
});

describe("MC-202: Separate keywordRank and vectorRank RRF diagnostics", () => {
  it("reports keywordRank, vectorRank, rrfScore, and retrievalOrigin distinctly", () => {
    const diag = computeRrfDiagnostics([
      { id: "cand-both", bm25Score: 4.5, vectorScore: 0.91 },
      { id: "cand-kw", bm25Score: 3.2, vectorScore: 0 },
      { id: "cand-vec", bm25Score: 0, vectorScore: 0.85 },
      { id: "cand-none", bm25Score: 0, vectorScore: 0 },
    ]);

    assert.deepEqual(diag.get("cand-both"), {
      keywordRank: 1,
      vectorRank: 1,
      rrfScore: Number((1 / 61 + 1 / 61).toFixed(6)),
      retrievalOrigin: "both",
    });

    assert.deepEqual(diag.get("cand-kw"), {
      keywordRank: 2,
      vectorRank: null,
      rrfScore: Number((1 / 62).toFixed(6)),
      retrievalOrigin: "keyword",
    });

    assert.deepEqual(diag.get("cand-vec"), {
      keywordRank: null,
      vectorRank: 2,
      rrfScore: Number((1 / 62).toFixed(6)),
      retrievalOrigin: "vector",
    });

    assert.deepEqual(diag.get("cand-none"), {
      keywordRank: null,
      vectorRank: null,
      rrfScore: 0,
      retrievalOrigin: "none",
    });
  });
});

describe("MC-211: ATS score-history keying by { jobId, resumeVersionId }", () => {
  it("keeps standalone and two role histories distinguishable for the same CV", () => {
    let history: Record<string, StoredAtsAssessment[]> = {};

    history = appendAtsScoreHistory(
      history,
      makeAssessment({ atsScore: 72 }),
      { jobId: null, resumeVersionId: "cv-v1" },
    );
    history = appendAtsScoreHistory(
      history,
      makeAssessment({ jobId: "role-a", jobMatchScore: 84 }),
      { jobId: "role-a", resumeVersionId: "cv-v1" },
    );
    history = appendAtsScoreHistory(
      history,
      makeAssessment({ jobId: "role-b", jobMatchScore: 61 }),
      { jobId: "role-b", resumeVersionId: "cv-v1" },
    );

    assert.equal(buildAtsScoreHistoryKey({ resumeVersionId: "cv-v1" }), "standalone:cv-v1");
    assert.equal(
      buildAtsScoreHistoryKey({ jobId: "role-a", resumeVersionId: "cv-v1" }),
      "job:role-a:resume:cv-v1",
    );
    assert.equal(Object.keys(history).length, 3);
    assert.equal(history["standalone:cv-v1"][0]?.atsScore, 72);
    assert.equal(history["job:role-a:resume:cv-v1"][0]?.jobMatchScore, 84);
    assert.equal(history["job:role-b:resume:cv-v1"][0]?.jobMatchScore, 61);
  });

  it("caps retained history entries per key", () => {
    let history: Record<string, StoredAtsAssessment[]> = {};
    for (let i = 1; i <= 4; i += 1) {
      history = appendAtsScoreHistory(
        history,
        makeAssessment({ jobId: "role-a", jobMatchScore: 50 + i }),
        { jobId: "role-a", resumeVersionId: "cv-v2" },
        2,
      );
    }
    const entries = history["job:role-a:resume:cv-v2"];
    assert.equal(entries.length, 2);
    assert.deepEqual(
      entries.map((e) => e.jobMatchScore),
      [53, 54],
    );
  });
});

describe("MC-214: Role requirement diff between scoring runs", () => {
  it("records added, removed, changed, and unchanged requirements", () => {
    const diff = diffRoleRequirements(
      [
        "5+ years of TypeScript experience",
        "Experience with PostgreSQL databases",
        "AWS Solutions Architect certification",
      ],
      [
        "5+ years of TypeScript experience",
        "Experience with PostgreSQL and Redis databases",
        "Kubernetes production operations",
      ],
    );

    assert.equal(diff.hasChanges, true);
    assert.deepEqual(diff.unchanged, ["5+ years of TypeScript experience"]);
    assert.deepEqual(diff.changed, [
      {
        previous: "Experience with PostgreSQL databases",
        current: "Experience with PostgreSQL and Redis databases",
      },
    ]);
    assert.deepEqual(diff.added, ["Kubernetes production operations"]);
    assert.deepEqual(diff.removed, ["AWS Solutions Architect certification"]);
  });

  it("reports hasChanges=false for identical requirement sets", () => {
    const diff = diffRoleRequirements(
      [{ requirement: "React 19" }, { requirement: "GraphQL" }],
      ["react 19", "GraphQL"],
    );
    assert.equal(diff.hasChanges, false);
    assert.equal(diff.unchanged.length, 2);
  });
});

describe("MC-217: Single-factor ATS score challenge validator/builder", () => {
  it("builds a PENDING_REVIEW challenge while keeping source score visible", () => {
    const result = buildFactorChallengePayload({
      factorKey: "years_experience",
      sourceScore: 64,
      reason: "Candidate has 2 years of concurrent internships plus 4 full-time years.",
      challengedBy: "recruiter-42",
      candidateId: "cand-1",
      jobId: "job-9",
      resumeVersionId: "cv-3",
      evidenceNote: "Verified on LinkedIn and offer letters",
    });

    assert.equal(result.valid, true);
    if (result.valid) {
      assert.equal(result.payload.status, "PENDING_REVIEW");
      assert.equal(result.payload.sourceScoreVisible, true);
      assert.equal(result.payload.sourceScore, 64);
      assert.equal(result.payload.factorKey, "years_experience");
      assert.equal(result.payload.jobId, "job-9");
    }
  });

  it("rejects missing factorKey, invalid score, short reason, or missing challenger", () => {
    const result = buildFactorChallengePayload({
      factorKey: "  ",
      sourceScore: 150,
      reason: "too short",
      challengedBy: "",
    });
    assert.equal(result.valid, false);
    if (!result.valid) {
      assert.equal(result.errors.length, 4);
    }
  });
});

describe("MC-223: Deterministic approval digest binding draft, audience, and prompt revision", () => {
  it("produces identical digest regardless of object key order", () => {
    const d1 = computeApprovalDigest({
      draft: { subject: "Interview", body: "Hi there" },
      audience: { role: "Backend", ids: ["c1", "c2"] },
      promptRevision: "rev-2026-12",
    });
    const d2 = computeApprovalDigest({
      draft: { body: "Hi there", subject: "Interview" },
      audience: { ids: ["c1", "c2"], role: "Backend" },
      promptRevision: "rev-2026-12",
    });
    assert.equal(d1, d2);
    assert.equal(
      isApprovalDigestValid(d1, {
        draft: { subject: "Interview", body: "Hi there" },
        audience: { role: "Backend", ids: ["c1", "c2"] },
        promptRevision: "rev-2026-12",
      }),
      true,
    );
  });

  it("invalidates approval when audience, draft, or promptRevision changes", () => {
    const base = {
      draft: "Hello candidate",
      audience: ["cand-1"],
      promptRevision: "v1",
    };
    const approvedDigest = computeApprovalDigest(base);

    assert.equal(
      isApprovalDigestValid(approvedDigest, { ...base, audience: ["cand-1", "cand-2"] }),
      false,
    );
    assert.equal(
      isApprovalDigestValid(approvedDigest, { ...base, draft: "Hello candidate!" }),
      false,
    );
    assert.equal(
      isApprovalDigestValid(approvedDigest, { ...base, promptRevision: "v2" }),
      false,
    );
  });
});

describe("MC-231: Index revision comparison during search-card hydration", () => {
  it("flags stale ISO timestamp, numeric version, and hash mismatches", () => {
    const staleDate = compareIndexRevision(
      "2026-12-01T10:00:00.000Z",
      "2026-12-01T12:00:00.000Z",
    );
    assert.equal(staleDate.status, "stale");
    assert.equal(staleDate.isStale, true);

    const freshDate = compareIndexRevision(
      new Date("2026-12-01T12:00:00.000Z"),
      new Date("2026-12-01T12:00:00.000Z"),
    );
    assert.equal(freshDate.status, "fresh");
    assert.equal(freshDate.isStale, false);

    assert.equal(compareIndexRevision("v2", "v3").status, "stale");
    assert.equal(compareIndexRevision("v3", "v3").status, "fresh");
    assert.equal(compareIndexRevision("abc123", "def456").status, "stale");
    assert.equal(compareIndexRevision(null, "v3").status, "missing_index_revision");
    assert.equal(compareIndexRevision("v3", null).status, "missing_db_revision");
  });
});

describe("MC-233: Cross-engine privacy parity for linked applicant visibility changes", () => {
  it("keeps keyword search and RAG visibility decisions aligned across stealth and blocklist toggles", async () => {
    const orgName = "iSpatial Techno Solution";
    let currentPrivacy: Record<string, unknown> = {
      visibilityMode: "public",
      blockedCompanies: [],
      dpdpConsents: {
        allowRecruiterDirectView: true,
        allowAiMatching: true,
      },
    };

    const origOrgFind = prisma.organization.findUnique;
    const origCandFindMany = prisma.candidateProfile.findMany;

    (prisma.organization as any).findUnique = async () => ({ name: orgName });
    (prisma.candidateProfile as any).findMany = async () => [
      { id: "cand-linked-1", privacyJson: currentPrivacy },
    ];

    try {
      const checkBothEngines = async () => {
        const keywordVisible = isCandidateDiscoverableToOrg(currentPrivacy, orgName, {
          requireDirectView: true,
        });
        const ragVisible =
          (
            await filterVisibleRagSources(
              [{ candidateId: "cand-linked-1" }],
              "org-1",
              false,
            )
          ).length === 1;
        assert.equal(
          keywordVisible,
          ragVisible,
          "keyword and RAG engines must agree on candidate visibility",
        );
        return keywordVisible;
      };

      // Initially visible
      assert.equal(await checkBothEngines(), true);

      // Toggle stealth on -> hidden on both engines
      currentPrivacy = { ...currentPrivacy, visibilityMode: "stealth" };
      assert.equal(await checkBothEngines(), false);

      // Restore public -> visible again on both engines
      currentPrivacy = { ...currentPrivacy, visibilityMode: "public" };
      assert.equal(await checkBothEngines(), true);

      // Add caller org to blocklist -> hidden on both engines
      currentPrivacy = { ...currentPrivacy, blockedCompanies: ["iSpatial Techno Solution"] };
      assert.equal(await checkBothEngines(), false);

      // Remove caller org from blocklist -> visible again on both engines
      currentPrivacy = { ...currentPrivacy, blockedCompanies: [] };
      assert.equal(await checkBothEngines(), true);
    } finally {
      (prisma.organization as any).findUnique = origOrgFind;
      (prisma.candidateProfile as any).findMany = origCandFindMany;
    }
  });
});

describe("MC-236: Normalized numeric experience and pay filter parser", () => {
  it("parses years, months, years+months, LPA, Cr, and raw INR safely", () => {
    assert.equal(parseNormalizedExperienceYears("18 months"), 1.5);
    assert.equal(parseNormalizedExperienceYears("2 years 6 months"), 2.5);
    assert.equal(parseNormalizedExperienceYears("4+ yrs"), 4);
    assert.equal(parseNormalizedExperienceYears(-3), null);
    assert.equal(parseNormalizedExperienceYears("invalid"), null);

    assert.equal(parseNormalizedPayLacs("12.5 LPA"), 12.5);
    assert.equal(parseNormalizedPayLacs("1.2 Cr"), 120);
    assert.equal(parseNormalizedPayLacs("₹18,00,000"), 18);
    assert.equal(parseNormalizedPayLacs("0 LPA"), null);
    assert.equal(parseNormalizedPayLacs("-5 LPA"), null);

    const parsed = parseNumericFilterRange({
      minExp: "18 months",
      maxExp: "5 yrs",
      minSalary: "12 LPA",
      maxSalary: "bad",
    });
    assert.equal(parsed.minExp, 1.5);
    assert.equal(parsed.maxExp, 5);
    assert.equal(parsed.minSalary, 12);
    assert.equal(parsed.maxSalary, null);
    assert.equal(parsed.warnings.length, 1);
  });
});
