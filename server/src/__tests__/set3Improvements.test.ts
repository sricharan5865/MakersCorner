import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createSignedDownloadToken, verifySignedDownloadToken } from "../lib/signedLinks";
import { checkOfferConsistency } from "../lib/offerConsistency";
import { inspectEnvSecrets } from "../lib/secretRotation";

describe("signedLinks (IMP3-044)", () => {
  it("mints and verifies valid HMAC-signed download tokens and rejects tampering", () => {
    const { token, expiresAt } = createSignedDownloadToken({
      resourceType: "resume",
      resourceId: "res_123",
      userId: "usr_456",
      ttlSeconds: 120,
    });
    assert.ok(token.includes("."));
    assert.ok(new Date(expiresAt).getTime() > Date.now());

    const ok = verifySignedDownloadToken(token);
    assert.equal(ok.valid, true);
    assert.equal(ok.payload?.rt, "resume");
    assert.equal(ok.payload?.rid, "res_123");

    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    const bad = verifySignedDownloadToken(tampered);
    assert.equal(bad.valid, false);
  });
});

describe("offerConsistency (IMP3-054)", () => {
  it("passes when role, compensation, joining date, and location match", () => {
    const report = checkOfferConsistency(
      {
        roleTitle: "Senior Engineer",
        compensation: "24 LPA",
        joiningDate: "2027-01-15",
        location: "Hyderabad",
      },
      "We are pleased to offer you the role of Senior Engineer in Hyderabad at a compensation of 24 LPA starting 2027-01-15."
    );
    assert.equal(report.consistent, true);
    assert.equal(report.issues.length, 0);
  });

  it("flags mismatched role title and compensation as errors", () => {
    const report = checkOfferConsistency(
      {
        roleTitle: "Staff Engineer",
        compensation: "35 LPA",
      },
      "We offer you the role of Junior Analyst at 12 LPA."
    );
    assert.equal(report.consistent, false);
    assert.ok(report.issues.some((i) => i.field === "roleTitle" && i.severity === "error"));
    assert.ok(report.issues.some((i) => i.field === "compensation" && i.severity === "error"));
  });
});

describe("secretRotation (IMP3-103)", () => {
  it("returns strength metadata without ever leaking raw secret values", () => {
    const secretVal = "super-secret-value-that-must-never-appear-anywhere-123456";
    const report = inspectEnvSecrets({
      JWT_SECRET: secretVal,
      SECRET_ENCRYPTION_KEY: "short",
      DATABASE_URL: "postgresql://localhost:5432/db",
    });
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes(secretVal), false);

    const jwt = report.find((s) => s.name === "JWT_SECRET");
    const enc = report.find((s) => s.name === "SECRET_ENCRYPTION_KEY");
    const wa = report.find((s) => s.name === "WHATSAPP_APP_SECRET");
    assert.equal(jwt?.strengthTier, "strong");
    assert.equal(enc?.strengthTier, "weak");
    assert.equal(wa?.strengthTier, "missing");
  });
});
