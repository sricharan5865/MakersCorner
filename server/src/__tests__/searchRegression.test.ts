import test from "node:test";
import assert from "node:assert/strict";
import { matchesJobAlert } from "../services/jobAlerts";
import { normalizeWorkModeBase, parseJobSearchTerms } from "../lib/jobSearch";
import { compileCandidateKeywordQuery } from "../lib/candidateSearchQuery";

const javaHybridJob = {
  title: "Java Developer",
  department: "Engineering",
  skills: ["Java", "Spring Boot", "PostgreSQL"],
  location: "Bengaluru",
  workMode: "Hybrid · Full-time",
  organization: { name: "iSpatial Techno Solution" },
};

test("S06: job alerts match Find Jobs semantics for city and work mode in location/keywords", () => {
  assert.equal(
    matchesJobAlert({ keywords: "Java Bengaluru", location: "", workMode: null }, javaHybridJob),
    true,
  );
  assert.equal(
    matchesJobAlert({ keywords: "Java", location: "Hybrid", workMode: null }, javaHybridJob),
    true,
  );
  assert.equal(
    matchesJobAlert({ keywords: "Java", location: "Bengaluru", workMode: "Hybrid" }, javaHybridJob),
    true,
  );
  assert.equal(
    matchesJobAlert({ keywords: "Java", location: "Mumbai", workMode: null }, javaHybridJob),
    false,
  );
  assert.equal(
    matchesJobAlert({ keywords: "Java", location: "", workMode: "Remote" }, javaHybridJob),
    false,
  );
});

test("S09 & S10: job search term tokenization and work-mode normalization", () => {
  assert.deepEqual(parseJobSearchTerms("Java, Spring Boot"), ["java", "spring", "boot"]);
  assert.deepEqual(parseJobSearchTerms("test, test"), ["test"]);
  assert.equal(normalizeWorkModeBase("Hybrid · Full-time"), "hybrid");
  assert.equal(normalizeWorkModeBase("On-site"), "onsite");
  assert.equal(normalizeWorkModeBase("Onsite · Contract"), "onsite");
  assert.equal(normalizeWorkModeBase("Remote"), "remote");
});

test("S13: non-Boolean operator words and punctuation-only queries do not match all candidates", () => {
  const nonBoolOr = compileCandidateKeywordQuery("OR", false, true);
  assert.equal(nonBoolOr.queryWarning, null);
  assert.equal(nonBoolOr.matches("senior java developer"), false);
  assert.equal(nonBoolOr.matches("react or vue engineer"), true);

  const nonBoolAnd = compileCandidateKeywordQuery("AND", false, true);
  assert.equal(nonBoolAnd.matches("android developer"), false);
  assert.equal(nonBoolAnd.matches("html and css"), true);

  const nonBoolNot = compileCandidateKeywordQuery("NOT", false, true);
  assert.equal(nonBoolNot.matches("annotation specialist"), false);
  assert.equal(nonBoolNot.matches("did not pass"), true);

  const boolBareOr = compileCandidateKeywordQuery("OR", true, true);
  assert.ok(boolBareOr.queryWarning);
  assert.equal(boolBareOr.matches("senior java developer"), false);

  const punctOnly = compileCandidateKeywordQuery("()", false, true);
  assert.ok(punctOnly.queryWarning);
  assert.equal(punctOnly.matches("senior java developer"), false);

  const quotedPhrase = compileCandidateKeywordQuery('"Spring Boot"', true, true);
  assert.equal(quotedPhrase.queryWarning, null);
  assert.equal(quotedPhrase.matches("java spring boot engineer"), true);
  assert.equal(quotedPhrase.matches("java spring engineer"), false);

  for (const invalidQuery of ["Java AND (", "Java OR", ")", "(Java", "Java )", "AND Java", "Java AND NOT", "()"]) {
    const compiled = compileCandidateKeywordQuery(invalidQuery, true, true);
    assert.ok(compiled.queryWarning, `Expected warning for malformed Boolean query: ${invalidQuery}`);
    assert.equal(compiled.matches("senior java developer"), false);
  }

  const validComplex = compileCandidateKeywordQuery('("React" OR "Next.js") AND NOT "PHP"', true, true);
  assert.equal(validComplex.queryWarning, null);
  assert.equal(validComplex.matches("react typescript developer"), true);
  assert.equal(validComplex.matches("react php developer"), false);
});
