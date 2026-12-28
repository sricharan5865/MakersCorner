import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma";
import { compileCandidateKeywordQuery } from "../lib/candidateSearchQuery";
import {
  findCandidateSearchPage,
  parseExperienceYears,
  parseSalaryLacs,
  sqlBoolAst,
  sqlLiteralTerm,
  type PostgresCandidateSearchParams,
} from "../lib/postgresKeywordSearch";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import { buildOpenSearchDocFromCandidate } from "../services/enterpriseSearch";
import { buildOpenSearchQueryBody } from "../services/openSearchService";

function baseSearchParams(overrides: Partial<PostgresCandidateSearchParams> = {}): PostgresCandidateSearchParams {
  return {
    compiledQuery: compileCandidateKeywordQuery("", false, true),
    mandatory: true,
    scope: "entire_resume",
    orgId: null,
    orgName: "Acme Corp",
    admin: false,
    excludeTerms: [],
    requiredSkills: [],
    locationTerms: [],
    includeRelocate: false,
    excludeLocTerms: [],
    minExp: null,
    maxExp: null,
    minSalary: null,
    maxSalary: null,
    includeNoSalary: true,
    company: "",
    excludeCompany: "",
    department: "",
    industry: "",
    designation: "",
    designationBoolean: false,
    noticeTerms: [],
    education: "",
    ugQual: "",
    pgQual: "",
    ppgQual: "",
    gender: "",
    careerBreak: false,
    differentlyAbled: "",
    defence: "",
    candidateCategory: "",
    jobType: "",
    employmentType: "",
    workPermit: "",
    displayShow: "all",
    activeSince: undefined,
    verifiedMobile: false,
    verifiedEmail: false,
    attachedResume: false,
    offset: 0,
    limit: 50,
    ...overrides,
  };
}

test("SQL literal and Boolean builders parameterize terms instead of interpolating raw input", () => {
  const compiled = compileCandidateKeywordQuery(`"React" AND (TypeScript OR "C++") AND NOT Java`, true, true);
  assert.ok(compiled.ast);
  const fakeCol = Prisma.sql`d.full_haystack`;
  const sql = sqlBoolAst(fakeCol, compiled.ast);
  assert.ok(!sql.sql.includes("react"));
  assert.ok(!sql.sql.includes("c++"));
  assert.deepEqual(sql.values, [
    "(^|[^[:alnum:]])react($|[^[:alnum:]])",
    "(^|[^[:alnum:]])typescript($|[^[:alnum:]])",
    "(^|[^[:alnum:]])c\\+\\+($|[^[:alnum:]])",
    "(^|[^[:alnum:]])java($|[^[:alnum:]])",
  ]);

  const opSql = sqlLiteralTerm(fakeCol, "and");
  assert.ok(opSql.sql.includes("~*"));
  assert.deepEqual(opSql.values, ["(^|[^[:alnum:]])and($|[^[:alnum:]])"]);

  const injSql = sqlLiteralTerm(fakeCol, "'; DROP TABLE \"User\"; --");
  assert.ok(!injSql.sql.includes("DROP TABLE"));
  assert.deepEqual(injSql.values, ["'; drop table \"user\"; --"]);
});

test("parseExperienceYears and parseSalaryLacs match candidate search rules", () => {
  assert.equal(parseExperienceYears("Dev", "5+ yrs experience", []), 5);
  assert.equal(parseExperienceYears("Dev", "", [{ period: "3 years" }]), 3);
  assert.equal(parseExperienceYears("Dev", "", [{ role: "A" }, { role: "B" }]), 4);
  assert.equal(parseExperienceYears("Dev", "", []), null);

  assert.equal(parseSalaryLacs("18 LPA"), 18);
  assert.equal(parseSalaryLacs("1.2 Cr"), 120);
  assert.equal(parseSalaryLacs("1500000"), 15);
  assert.equal(parseSalaryLacs(""), null);
});

test("OpenSearch and JS privacy eligibility agree for direct recruiter view rules", () => {
  const now = new Date();
  const baseCandidate = {
    id: "cand-1",
    phone: "+919999999999",
    headline: "Senior React Engineer",
    city: "Bengaluru",
    summary: "6 years building web apps",
    skills: ["React", "TypeScript"],
    experienceJson: [{ role: "Senior Engineer", company: "BetaLabs", period: "4 yrs" }],
    currentCtc: "24 LPA",
    expectedCtc: "30 LPA",
    noticePeriod: "30 days",
    resumeText: "React TypeScript Node.js",
    createdAt: now,
    updatedAt: now,
    user: { fullName: "Test Dev", email: "test@example.invalid" },
    resumes: [{ id: "r1", title: "Resume", targetRole: "Engineer", primarySkills: ["React"], extractedText: "" }],
  };

  const cases = [
    { privacy: { visibilityMode: "active" }, expected: true },
    { privacy: { visibilityMode: "stealth" }, expected: false },
    { privacy: { visibilityMode: "hidden" }, expected: false },
    { privacy: { visibilityMode: "private" }, expected: false },
    { privacy: { visibilityMode: "active", dpdpConsents: { allowRecruiterDirectView: false } }, expected: false },
    { privacy: { visibilityMode: "active", blockedCompanies: ["acme"] }, expected: false },
    { privacy: { visibilityMode: "active", blockedCompanies: ["other"] }, expected: true },
  ];

  for (const c of cases) {
    const jsAllowed = isCandidateDiscoverableToOrg(c.privacy, "Acme Corp", { requireDirectView: true });
    assert.equal(jsAllowed, c.expected);
    const osDoc = buildOpenSearchDocFromCandidate({ ...baseCandidate, privacyJson: c.privacy });
    assert.equal(osDoc.allowRecruiterDirectView, c.privacy.dpdpConsents?.allowRecruiterDirectView !== false);
    if (c.privacy.blockedCompanies) {
      assert.deepEqual(osDoc.blockedCompanies, c.privacy.blockedCompanies);
    }
  }

  const queryBody = buildOpenSearchQueryBody({
    callerOrgId: "org-acme",
    callerOrgName: "Acme Corp",
    isSuperAdmin: false,
    requireDirectView: true,
    verifiedMobile: true,
    verifiedEmail: true,
    attachedResume: true,
  }) as any;
  const filterJson = JSON.stringify(queryBody.query.bool.filter);
  const mustNotJson = JSON.stringify(queryBody.query.bool.must_not);
  assert.ok(filterJson.includes('"linkedOrgIds":"org-acme"'));
  assert.ok(filterJson.includes("stealth"));
  assert.ok(filterJson.includes("allowRecruiterDirectView"));
  // blockedCompanies must sit in top-level must_not so linkedOrgIds cannot bypass it (#123).
  assert.ok(mustNotJson.includes("blockedCompanies"));

  // AI matching mode stays strictly gated on DPDP even when callerOrgId is present.
  const aiBody = buildOpenSearchQueryBody({
    callerOrgId: "org-acme",
    callerOrgName: "Acme Corp",
    isSuperAdmin: false,
    requireAiMatching: true,
  }) as any;
  const aiMustNot = JSON.stringify(aiBody.query.bool.must_not);
  assert.ok(aiMustNot.includes("allowAiMatching"));
  assert.ok(aiMustNot.includes("stealth"));

  // Experience & salary normalization match PostgreSQL helpers (`Cr`, `period`, `* 2` fallback).
  const parityDoc = buildOpenSearchDocFromCandidate({
    ...baseCandidate,
    headline: "Engineer",
    summary: "",
    experienceJson: [{ role: "Dev", company: "X", period: "3 yrs" }],
    currentCtc: "1.2 Cr",
    expectedCtc: "1500000",
    privacyJson: { visibilityMode: "stealth" },
    applications: [{ job: { organizationId: "org-acme" } }],
  });
  assert.equal(parityDoc.experienceYears, 3);
  assert.equal(parityDoc.currentCtcLakhs, 120);
  assert.equal(parityDoc.expectedCtcLakhs, 15);
  assert.deepEqual(parityDoc.linkedOrgIds, ["org-acme"]);
});

test("PostgreSQL pushdown matches expected eligible candidates across representative filters", {
  skip: process.env.RUN_WORKFLOW_DB_TESTS !== "1",
}, async () => {
  const rollback = new Error("Rollback search parity fixtures");
  const tag = `srchpar-${randomUUID().slice(0, 8)}`;

  try {
    await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: `Acme ${tag}` } });
      const job = await tx.job.create({ data: { organizationId: org.id, title: "Parity Role", skills: ["React"] } });

      async function seedCandidate(spec: {
        name: string;
        headline: string;
        city: string;
        phone?: string;
        skills: string[];
        summary: string;
        exp: Array<Record<string, string>>;
        currentCtc?: string;
        expectedCtc?: string;
        noticePeriod?: string;
        resumeText?: string;
        extractedText?: string;
        withResume?: boolean;
        privacyJson?: Record<string, unknown>;
        linkToOrg?: boolean;
        oldCreated?: boolean;
      }) {
        const createdAt = spec.oldCreated ? new Date(Date.now() - 60 * 86_400_000) : new Date();
        const user = await tx.user.create({
          data: {
            email: `${tag}-${spec.name.toLowerCase().replace(/\s+/g, "-")}@example.invalid`,
            fullName: `${spec.name} ${tag}`,
            passwordHash: "fixture",
            role: "CANDIDATE",
          },
        });
        const profile = await tx.candidateProfile.create({
          data: {
            userId: user.id,
            headline: spec.headline,
            city: spec.city,
            phone: spec.phone ?? "",
            skills: spec.skills,
            summary: spec.summary,
            experienceJson: spec.exp,
            currentCtc: spec.currentCtc ?? "",
            expectedCtc: spec.expectedCtc ?? "",
            noticePeriod: spec.noticePeriod ?? "30 days",
            resumeText: spec.resumeText ?? "",
            privacyJson: (spec.privacyJson ?? { visibilityMode: "active" }) as any,
            createdAt,
            updatedAt: spec.oldCreated ? createdAt : new Date(createdAt.getTime() + 5_000),
          },
        });
        if (spec.withResume !== false) {
          await tx.resumeVersion.create({
            data: {
              candidateId: profile.id,
              title: `${spec.name} CV`,
              fileName: `${spec.name}.pdf`,
              targetRole: spec.headline,
              isDefault: true,
              primarySkills: spec.skills,
              extractedText: spec.extractedText ?? "",
            },
          });
        }
        if (spec.linkToOrg) {
          await tx.application.create({ data: { candidateId: profile.id, jobId: job.id } });
        }
        return profile.id;
      }

      const idReact = await seedCandidate({
        name: "Alpha",
        headline: "Senior React Engineer",
        city: "Bengaluru",
        phone: "9999999991",
        skills: ["React", "TypeScript", "Node.js"],
        summary: "Built web apps and returned from a career break. B.Tech CSE.",
        exp: [{ role: "Senior Engineer", company: "BetaLabs", period: "5 years" }],
        currentCtc: "22 LPA",
        noticePeriod: "Immediate",
        extractedText: "GraphQL experience and Python tooling",
      });

      const idJava = await seedCandidate({
        name: "Bravo",
        headline: "Java Backend Architect",
        city: "Gurugram",
        phone: "",
        skills: ["Java", "Spring Boot"],
        summary: "Microservices and Kafka. M.Tech CS.",
        exp: [{ role: "Staff Engineer", company: "GammaCorp", period: "8 years" }],
        currentCtc: "35 LPA",
        noticePeriod: "60 days",
        resumeText: "Distributed systems and PostgreSQL",
        oldCreated: true,
      });

      const idStealth = await seedCandidate({
        name: "Charlie",
        headline: "React Specialist",
        city: "Mumbai",
        phone: "9999999993",
        skills: ["React"],
        summary: "Stealth candidate",
        exp: [{ role: "Engineer", company: "Delta", period: "2 years" }],
        privacyJson: { visibilityMode: "stealth" },
      });

      const idStealthLinked = await seedCandidate({
        name: "Delta",
        headline: "React Specialist",
        city: "Mumbai",
        phone: "9999999994",
        skills: ["React"],
        summary: "Stealth but applied to org",
        exp: [{ role: "Engineer", company: "Epsilon", period: "3 years" }],
        privacyJson: { visibilityMode: "stealth" },
        linkToOrg: true,
      });

      const idBlocked = await seedCandidate({
        name: "Echo",
        headline: "Java Developer",
        city: "Pune",
        skills: ["Java"],
        summary: "Blocked Acme org",
        exp: [{ role: "Developer", company: "Zeta", period: "4 years" }],
        privacyJson: { visibilityMode: "active", blockedCompanies: [`Acme ${tag}`] },
      });

      const idNoSalary = await seedCandidate({
        name: "Foxtrot",
        headline: "Full Stack Lead",
        city: "Noida",
        skills: ["React", "Java"],
        summary: "Uses and operator word literally",
        exp: [],
        withResume: false,
        resumeText: "React Java plain text resume without file",
      });

      const run = (overrides: Partial<PostgresCandidateSearchParams>) =>
        findCandidateSearchPage(
          tx,
          baseSearchParams({
            orgId: org.id,
            orgName: `Acme ${tag}`,
            // Scope fixtures strictly to this synthetic test run via unique tag.
            excludeTerms: [],
            requiredSkills: [],
            ...overrides,
          }),
        );

      const tagQuery = (q: string, booleanMode = false, mandatory = true) =>
        compileCandidateKeywordQuery(
          booleanMode ? `"${tag}" AND (${q})` : `${tag}, ${q}`,
          booleanMode,
          mandatory,
        );

      // 1. Privacy & org-linked override
      const allTag = await run({ compiledQuery: compileCandidateKeywordQuery(tag, false, true) });
      assert.deepEqual(new Set(allTag.ids), new Set([idReact, idJava, idStealthLinked, idNoSalary]));
      assert.equal(allTag.total, 4);
      assert.ok(!allTag.ids.includes(idStealth));
      assert.ok(!allTag.ids.includes(idBlocked));

      // 2. Super admin sees stealth and blocked too
      const allAdmin = await run({ compiledQuery: compileCandidateKeywordQuery(tag, false, true), admin: true });
      assert.equal(allAdmin.total, 6);

      // 3. Boolean AST with NOT and parentheses
      const boolRes = await run({
        compiledQuery: tagQuery(`"React" AND ("TypeScript" OR "Node.js") AND NOT "GraphQL"`, true),
      });
      assert.deepEqual(boolRes.ids, []);

      const boolMatch = await run({
        compiledQuery: tagQuery(`"React" AND ("TypeScript" OR "Java")`, true),
      });
      assert.deepEqual(new Set(boolMatch.ids), new Set([idReact, idNoSalary]));

      // 4. Multi-word mandatory + excludeTerms
      const multiRes = await run({
        compiledQuery: tagQuery("React, Java", false, true),
      });
      assert.deepEqual(multiRes.ids, [idNoSalary]);

      const exclRes = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        excludeTerms: ["graphql"],
      });
      assert.ok(!exclRes.ids.includes(idReact));

      // 5. Location alias (Bangalore -> Bengaluru) and area (Delhi NCR -> Gurugram, Noida)
      const blrRes = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        locationTerms: ["Bangalore"],
      });
      assert.deepEqual(blrRes.ids, [idReact]);

      const ncrRes = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        locationTerms: ["Delhi NCR"],
      });
      assert.deepEqual(new Set(ncrRes.ids), new Set([idJava, idNoSalary]));

      // 6. Exclusion location
      const exLoc = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        excludeLocTerms: ["Mumbai"],
      });
      assert.ok(!exLoc.ids.includes(idStealthLinked));

      // 7. Notice period alias (0 - 15 days must not match 30/60 days), company, designation Boolean
      const npRes = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        noticeTerms: ["immediate", "0 day", "0-15", "0 - 15", "15"],
      });
      assert.deepEqual(npRes.ids, [idReact]);

      const compRes = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        company: "gammacorp",
      });
      assert.deepEqual(compRes.ids, [idJava]);

      const desigBool = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        designation: "Senior OR Staff",
        designationBoolean: true,
      });
      assert.deepEqual(new Set(desigBool.ids), new Set([idReact, idJava]));

      // 8. Experience & salary ranges (with includeNoSalary)
      const expRes = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        minExp: 5,
      });
      assert.deepEqual(new Set(expRes.ids), new Set([idReact, idJava]));

      const salNoBlank = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        minSalary: 20,
        maxSalary: 30,
        includeNoSalary: false,
      });
      assert.deepEqual(salNoBlank.ids, [idReact]);

      const salWithBlank = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        minSalary: 20,
        maxSalary: 30,
        includeNoSalary: true,
      });
      assert.deepEqual(new Set(salWithBlank.ids), new Set([idReact, idStealthLinked, idNoSalary]));

      // 9. UG/PG "none" regexes, career break, displayShow, verifiedMobile, attachedResume
      const ugNone = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        ugQual: "none",
      });
      assert.ok(!ugNone.ids.includes(idReact));

      const pgNone = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        pgQual: "none",
      });
      assert.ok(!pgNone.ids.includes(idJava));

      const cbRes = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        careerBreak: true,
      });
      assert.deepEqual(cbRes.ids, [idReact]);

      const newOnly = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        displayShow: "new",
      });
      assert.ok(!newOnly.ids.includes(idJava));

      const mobileOnly = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        verifiedMobile: true,
      });
      assert.deepEqual(new Set(mobileOnly.ids), new Set([idReact, idStealthLinked]));

      const resumeOnly = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        attachedResume: true,
      });
      assert.ok(!resumeOnly.ids.includes(idNoSalary));

      // 10. Pagination offset & limit preserve exact total
      const page1 = await run({
        compiledQuery: compileCandidateKeywordQuery(tag, false, true),
        offset: 0,
        limit: 2,
      });
      assert.equal(page1.ids.length, 2);
      assert.equal(page1.total, 4);

      throw rollback;
    }, { timeout: 30_000 });
  } catch (err) {
    if (err !== rollback) throw err;
  } finally {
    await prisma.$disconnect();
  }
});
