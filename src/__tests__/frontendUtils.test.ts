import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { t, formatCurrencyINR, formatLocaleDate } from "../lib/i18n";
import { explainJobMatch } from "../lib/matchExplain";

describe("i18n (IMP-094)", () => {
  it("translates keys for en, hi, te and falls back to en", () => {
    assert.equal(t("nav.jobs", "en"), "Jobs");
    assert.equal(t("nav.jobs", "hi"), "नौकरियाँ");
    assert.equal(t("nav.jobs", "te"), "ఉద్యోగాలు");
    assert.equal(t("nonexistent.key", "hi"), "nonexistent.key");
  });

  it("formats INR currency and dates safely", () => {
    const formatted = formatCurrencyINR(1200000, "en");
    assert.ok(formatted.includes("12,00,000"));
    assert.equal(formatCurrencyINR(Number.NaN), "—");
    assert.equal(formatLocaleDate("invalid-date"), "—");
    assert.ok(formatLocaleDate("2026-12-25", "en").includes("2026"));
  });
});

describe("explainJobMatch (IMP-017)", () => {
  it("derives up to 3 factual reasons from real fields without fabricating data", () => {
    const reasons = explainJobMatch(
      {
        skills: ["React", "TypeScript", "Node.js"],
        city: "Hyderabad",
        expectedCtc: "18 LPA",
      },
      {
        skills: ["react", "TypeScript", "Postgres"],
        location: "Hyderabad, India",
        workMode: "Remote",
        salaryMax: 2400000,
      }
    );

    assert.equal(reasons.length, 3);
    assert.equal(reasons[0].kind, "skill");
    assert.ok(reasons[0].label.includes("2 skills match"));
    assert.equal(reasons[1].kind, "location");
    assert.equal(reasons[2].kind, "mode");
  });

  it("returns empty array when no attributes overlap", () => {
    const reasons = explainJobMatch({ skills: ["Rust"], city: "Pune" }, { skills: ["Java"], location: "Delhi" });
    assert.deepEqual(reasons, []);
  });
});
