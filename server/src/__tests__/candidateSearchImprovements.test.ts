import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compileCandidateKeywordQuery,
  matchesExactSkill,
  validateBooleanParentheses,
} from "../lib/candidateSearchQuery";
import { decodeSearchCursor, encodeSearchCursor } from "../lib/postgresKeywordSearch";

describe("Candidate Search Improvements (MC-005, MC-007, MC-008)", () => {
  it("MC-008: pinpoints unmatched closing parenthesis", () => {
    const res = validateBooleanParentheses("React OR Node.js)");
    assert.equal(res.valid, false);
    assert.equal(res.offendingChar, ")");
    assert.equal(res.offendingIndex, 16);
    assert.match(res.error ?? "", /position 17/i);
  });

  it("MC-008: pinpoints unclosed opening parenthesis", () => {
    const res = validateBooleanParentheses("(React AND (TypeScript OR Node)");
    assert.equal(res.valid, false);
    assert.equal(res.offendingChar, "(");
    assert.equal(res.offendingIndex, 0);
    assert.match(res.error ?? "", /position 1/i);
  });

  it("MC-008: ignores parentheses inside quotes and passes balanced queries", () => {
    assert.equal(validateBooleanParentheses('("C++ (modern)" AND React)').valid, true);
    const compiled = compileCandidateKeywordQuery("(React AND TypeScript", true, true);
    assert.ok(compiled.queryWarning);
    assert.match(compiled.queryWarning, /unclosed opening parenthesis/i);
  });

  it("MC-007: matches exact skills with word boundaries", () => {
    assert.equal(matchesExactSkill("Skills: Java, Spring Boot", "Java"), true);
    assert.equal(matchesExactSkill("Skills: JavaScript, TypeScript", "Java"), false);
    assert.equal(matchesExactSkill("Languages: C, Python, Go", "C"), true);
    assert.equal(matchesExactSkill("Languages: C++, C#, React", "C"), false);
    assert.equal(matchesExactSkill("Languages: C++", "C++"), true);
  });

  it("MC-005: encodes and decodes stable search cursors with id tie-breaker", () => {
    const raw = encodeSearchCursor({
      sortBy: "relevance",
      updatedAt: "2026-12-26T00:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
      score: 92.5,
      id: "cand-123",
    });
    const decoded = decodeSearchCursor(raw);
    assert.ok(decoded);
    assert.equal(decoded.sortBy, "relevance");
    assert.equal(decoded.id, "cand-123");
    assert.equal(decoded.score, 92.5);
    assert.equal(decodeSearchCursor("not-valid-base64!!!"), null);
    assert.equal(decodeSearchCursor(undefined), null);
  });
});
