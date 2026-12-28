import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  UnsafeUrlError,
  assertSafeHostname,
  assertSafeServiceUrl,
  isPrivateHostname,
} from "../lib/urlSafety";
import {
  compileCandidateKeywordQuery,
  evalBooleanAst,
  parseBooleanAst,
  tokenizeBooleanQuery,
  tokenizeSimpleQuery,
} from "../lib/candidateSearchQuery";
import { isCandidateBlockedForOrg } from "../lib/privacy";
import { CircuitBreaker } from "../lib/circuitBreaker";
import {
  calculateDeterministicJobMatch,
  calculateTotalExperience,
} from "../services/atsScoring";
import { parseCompensationAmount } from "../services/offerDocxGenerator";
import { generateInterviewIcs } from "../lib/ics";

function withEnv(
  vars: Record<string, string | undefined>,
  fn: () => void,
): void {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    previous[key] = process.env[key];
    const next = vars[key];
    if (next === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = next;
    }
  }
  try {
    fn();
  } finally {
    for (const key of Object.keys(vars)) {
      const prev = previous[key];
      if (prev === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev;
      }
    }
  }
}

describe("urlSafety", () => {
  it("allows numeric-label DNS domains", () => {
    withEnv({ NODE_ENV: "production", OLLAMA_ALLOW_PRIVATE: undefined, IMAP_ALLOW_PRIVATE: undefined }, () => {
      assert.equal(assertSafeHostname("163.com", "IMAP host"), "163.com");
      assert.equal(assertSafeHostname("123.example.com", "IMAP host"), "123.example.com");

      assert.deepEqual(
        assertSafeServiceUrl("https://163.com", { label: "Service URL" }),
        { url: "https://163.com", allowPrivate: false },
      );
      assert.deepEqual(
        assertSafeServiceUrl("https://123.example.com", { label: "Service URL" }),
        { url: "https://123.example.com", allowPrivate: false },
      );
    });
  });

  it("blocks IPv6 zone IDs and reserved/special IPv6 ranges", () => {
    withEnv({ NODE_ENV: "production", OLLAMA_ALLOW_PRIVATE: undefined, IMAP_ALLOW_PRIVATE: undefined }, () => {
      assert.throws(() => assertSafeHostname("fe80::1%eth0", "IMAP host"), UnsafeUrlError);
      assert.throws(() => assertSafeHostname("[fe80::1%eth0]", "IMAP host"), UnsafeUrlError);

      for (const ip of ["64:ff9b:1::1", "::ffff:127.0.0.1", "100::1", "ff02::1"]) {
        assert.equal(isPrivateHostname(ip), true, `Expected ${ip} to be classified as private`);
        assert.throws(
          () => assertSafeServiceUrl(`http://[${ip}]/`, { label: "Service URL" }),
          UnsafeUrlError,
        );
        assert.throws(() => assertSafeHostname(ip, "IMAP host"), UnsafeUrlError);
      }
    });
  });

  it("blocks private IPv4 and loopback outside development when OLLAMA_ALLOW_PRIVATE is unset", () => {
    withEnv({ NODE_ENV: "production", OLLAMA_ALLOW_PRIVATE: undefined }, () => {
      const blocked = [
        "http://127.0.0.1:11434",
        "http://localhost:11434",
        "http://[::1]:11434",
        "http://10.0.0.5:11434",
        "http://172.16.0.1:11434",
        "http://192.168.1.10:11434",
        "http://169.254.169.254/latest/meta-data/",
      ];
      for (const target of blocked) {
        assert.throws(
          () =>
            assertSafeServiceUrl(target, {
              label: "Ollama URL",
              allowLoopbackInDev: true,
            }),
          UnsafeUrlError,
          `Expected ${target} to be blocked`,
        );
      }
    });
  });
});

describe("candidateSearchQuery", () => {
  it("treats quoted Boolean operators as literal terms", () => {
    for (const op of ["AND", "OR", "NOT"]) {
      const ast = parseBooleanAst(`"${op}"`);
      assert.deepEqual(ast, { type: "TERM", value: op.toLowerCase() });
    }

    assert.equal(evalBooleanAst(parseBooleanAst('"AND"'), "drag and drop"), true);
    assert.equal(evalBooleanAst(parseBooleanAst('"AND"'), "android developer"), false);
    assert.equal(evalBooleanAst(parseBooleanAst('"OR"'), "either or both"), true);
    assert.equal(evalBooleanAst(parseBooleanAst('"OR"'), "oracle dba"), false);
    assert.equal(evalBooleanAst(parseBooleanAst('"NOT"'), "not applicable"), true);
    assert.equal(evalBooleanAst(parseBooleanAst('"NOT"'), "notion expert"), false);
  });

  it("does not leak quotes into terms when quotes are unclosed", () => {
    const boolTokens = tokenizeBooleanQuery('"react developer');
    assert.deepEqual(boolTokens, [{ value: "react developer", quoted: true }]);
    assert.equal(boolTokens.some((t) => t.value.includes('"')), false);

    const simpleTokens = tokenizeSimpleQuery('"react developer');
    assert.deepEqual(simpleTokens, ["react developer"]);
    assert.equal(simpleTokens.some((t) => t.includes('"')), false);

    const compiled = compileCandidateKeywordQuery('"react developer', true, true);
    assert.equal(compiled.queryWarning, null);
    assert.equal(compiled.matches("Senior React Developer"), true);
    assert.equal(compiled.matches("Senior Angular Developer"), false);
  });

  it("evaluates Boolean terms with word boundaries", () => {
    const ast = parseBooleanAst("java");
    assert.equal(evalBooleanAst(ast, "javascript engineer"), false);
    assert.equal(evalBooleanAst(ast, "java spring boot engineer"), true);
  });
});

describe("privacy", () => {
  it("matches blocked company names on word boundaries and exact match for short names", () => {
    assert.equal(
      isCandidateBlockedForOrg({ blockedCompanies: ["Meta"] }, "Meta Platforms"),
      true,
    );
    assert.equal(
      isCandidateBlockedForOrg({ blockedCompanies: ["Meta"] }, "Metadata"),
      false,
    );
    assert.equal(
      isCandidateBlockedForOrg({ blockedCompanies: ["Meta"] }, "meta"),
      true,
    );

    assert.equal(isCandidateBlockedForOrg({ blockedCompanies: ["IT"] }, "IT"), true);
    assert.equal(isCandidateBlockedForOrg({ blockedCompanies: ["IT"] }, "it"), true);
    assert.equal(
      isCandidateBlockedForOrg({ blockedCompanies: ["IT"] }, "IT Services"),
      false,
    );
    assert.equal(
      isCandidateBlockedForOrg({ blockedCompanies: ["IT"] }, "Capital IT"),
      false,
    );
  });
});

describe("circuitBreaker", () => {
  it("auto-releases a half-open probe lock after probeTimeoutMs expires", () => {
    const breaker = new CircuitBreaker("search", {
      failureThreshold: 1,
      cooldownMs: 1_000,
      probeTimeoutMs: 1_000,
    });

    breaker.recordFailure("timeout", 0);
    assert.equal(breaker.snapshot(500).state, "open");
    assert.equal(breaker.canAttempt(500), false);

    // Cooldown elapsed: first caller acquires half-open probe lease.
    assert.equal(breaker.canAttempt(1_000), true);
    assert.equal(breaker.snapshot(1_000).state, "half-open");

    // Within probeTimeoutMs lease: concurrent caller is blocked.
    assert.equal(breaker.canAttempt(1_500), false);

    // After probeTimeoutMs lease expires: probe auto-releases for a retry.
    assert.equal(breaker.canAttempt(2_000), true);

    breaker.recordSuccess();
    assert.equal(breaker.snapshot(2_100).state, "closed");
    assert.equal(breaker.canAttempt(2_100), true);
  });
});

describe("atsScoring", () => {
  it("parses unspaced hyphenated experience ranges and preserves fractional years", () => {
    const yearRange = calculateTotalExperience([{ duration: "2020-2023" }]);
    assert.equal(yearRange.years, 3.1);
    assert.equal(yearRange.label, "3 years 1 month");

    const monthYearRange = calculateTotalExperience([{ duration: "Jan 2021-Dec 2023" }]);
    assert.equal(monthYearRange.years, 3);
    assert.equal(monthYearRange.label, "3 years");

    const fractionalRange = calculateTotalExperience([{ duration: "Jan 2022-Jun 2023" }]);
    assert.equal(fractionalRange.years, 1.5);
    assert.equal(fractionalRange.label, "1 year 6 months");
  });

  it("avoids substring false positives in deterministic job matching", () => {
    const jsCandidate = {
      headline: "JavaScript Developer",
      skills: ["JavaScript"],
      summary: "Builds frontend applications in JavaScript.",
    };
    const javaJob = {
      title: "Backend Engineer",
      requirementsChecklist: ["Java"],
    };
    const jsAgainstJava = calculateDeterministicJobMatch(jsCandidate, javaJob);
    assert.deepEqual(jsAgainstJava.matchingSkills, []);
    assert.deepEqual(jsAgainstJava.missingSkills, ["Java"]);

    const javaCandidate = {
      headline: "Java Developer",
      skills: ["Java"],
      summary: "Builds backend services in Java.",
    };
    const jsJob = {
      title: "Frontend Engineer",
      requirementsChecklist: ["JavaScript"],
    };
    const javaAgainstJs = calculateDeterministicJobMatch(javaCandidate, jsJob);
    assert.deepEqual(javaAgainstJs.matchingSkills, []);
    assert.deepEqual(javaAgainstJs.missingSkills, ["JavaScript"]);
  });
});

describe("offerDocxGenerator", () => {
  it("parses monthly amounts, trailing range units, and mixed ranges accurately", () => {
    assert.equal(parseCompensationAmount("80k/month"), 960_000);
    assert.equal(parseCompensationAmount("18 - 22 LPA"), 1_800_000);
    assert.equal(parseCompensationAmount("18L - 1.2 Cr"), 1_800_000);
  });
});

describe("ics", () => {
  it("quotes ORGANIZER;CN= when containing commas, semicolons, or colons", () => {
    const start = new Date("2026-01-15T10:00:00.000Z");
    const ics = generateInterviewIcs({
      uid: "int-1",
      title: "Technical Screen",
      description: "First round",
      location: "Google Meet",
      start,
      durationMins: 60,
      organizerName: "Acme, Inc.; HR: Team",
    });
    assert.match(
      ics,
      /ORGANIZER;CN="Acme, Inc\.; HR: Team":MAILTO:noreply@makerscorner\.ai/,
    );
  });

  it("handles non-finite durationMins without throwing and defaults to 45 minutes", () => {
    const start = new Date("2026-01-15T10:00:00.000Z");
    for (const durationMins of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.doesNotThrow(() => {
        const ics = generateInterviewIcs({
          uid: "int-2",
          title: "Panel Interview",
          description: "System design",
          location: "Zoom",
          start,
          durationMins,
        });
        assert.match(ics, /DTSTART:20260115T100000Z/);
        assert.match(ics, /DTEND:20260115T104500Z/);
      });
    }
  });
});
