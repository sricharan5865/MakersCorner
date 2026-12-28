import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOtpAuthUri,
  generateBase32Secret,
  generateRecoveryCodes,
  generateTotpCode,
  hashRecoveryCode,
  verifyRecoveryCode,
  verifyTotpCode,
  verifyTotpStep,
} from "../lib/totp";
import { matchAutomationRules } from "../services/automationRunner";

test("generateBase32Secret produces valid unpadded base32 secrets", () => {
  const secret = generateBase32Secret(20);
  assert.match(secret, /^[A-Z2-7]{32}$/);

  const other = generateBase32Secret(20);
  assert.notEqual(secret, other);
});

test("generateTotpCode matches RFC 6238 SHA-1 test vector", () => {
  // Base32("12345678901234567890")
  const rfcSecret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  // At T = 59s, RFC 6238 SHA-1 8-digit code is 94287082 -> 6-digit code is 287082
  const code = generateTotpCode(rfcSecret, 59_000, 30, 6);
  assert.equal(code, "287082");
  assert.equal(verifyTotpCode(rfcSecret, code, 1, 59_000), true);
});

test("verifyTotpCode accepts ±1 step drift and rejects ±2 steps and invalid codes", () => {
  const secret = generateBase32Secret(20);
  const baseMs = 1_700_000_000_000;

  const currentCode = generateTotpCode(secret, baseMs);
  const prevCode = generateTotpCode(secret, baseMs - 30_000);
  const nextCode = generateTotpCode(secret, baseMs + 30_000);
  const tooOldCode = generateTotpCode(secret, baseMs - 60_000);
  const tooNewCode = generateTotpCode(secret, baseMs + 60_000);

  assert.equal(verifyTotpCode(secret, currentCode, 1, baseMs), true);
  assert.equal(verifyTotpCode(secret, prevCode, 1, baseMs), true);
  assert.equal(verifyTotpCode(secret, nextCode, 1, baseMs), true);

  assert.equal(verifyTotpCode(secret, tooOldCode, 1, baseMs), false);
  assert.equal(verifyTotpCode(secret, tooNewCode, 1, baseMs), false);

  const wrongCode = currentCode === "000000" ? "111111" : "000000";
  assert.equal(verifyTotpCode(secret, wrongCode, 1, baseMs), false);
  assert.equal(verifyTotpCode(secret, "12345", 1, baseMs), false);
  assert.equal(verifyTotpCode(secret, "abcdef", 1, baseMs), false);
});

test("buildOtpAuthUri produces a valid otpauth://totp URI", () => {
  const secret = "JBSWY3DPEHPK3PXP";
  const uri = buildOtpAuthUri({
    issuer: "MakersCorner",
    accountName: "user@example.com",
    secretBase32: secret,
  });

  assert.ok(uri.startsWith("otpauth://totp/MakersCorner:user%40example.com?"));
  const parsed = new URL(uri);
  assert.equal(parsed.protocol, "otpauth:");
  assert.equal(parsed.searchParams.get("secret"), secret);
  assert.equal(parsed.searchParams.get("issuer"), "MakersCorner");
  assert.equal(parsed.searchParams.get("algorithm"), "SHA1");
  assert.equal(parsed.searchParams.get("digits"), "6");
  assert.equal(parsed.searchParams.get("period"), "30");
});

test("verifyTotpStep rejects replayed codes at or before lastUsedStep", () => {
  const secret = generateBase32Secret(20);
  const baseMs = 1_700_000_000_000;
  const code = generateTotpCode(secret, baseMs);
  const first = verifyTotpStep(secret, code, 1, null, baseMs);
  assert.equal(first.valid, true);
  assert.equal(typeof first.step, "number");

  const replay = verifyTotpStep(secret, code, 1, first.step, baseMs);
  assert.equal(replay.valid, false);
  assert.equal(replay.step, null);
});

test("generateRecoveryCodes and verifyRecoveryCode use salted scrypt hashes", () => {
  const { plain, hashed } = generateRecoveryCodes(8);
  assert.equal(plain.length, 8);
  assert.equal(hashed.length, 8);
  assert.equal(new Set(plain).size, 8);
  assert.equal(new Set(hashed).size, 8);

  for (let i = 0; i < plain.length; i += 1) {
    assert.match(hashed[i], /^scrypt:[a-f0-9]+:[a-f0-9]+$/);
    assert.equal(verifyRecoveryCode(plain[i], hashed[i]), true);
    // Normalized ignoring case, hyphens, and whitespace
    assert.equal(
      verifyRecoveryCode(`  ${plain[i].toLowerCase().replace(/-/g, "")}  `, hashed[i]),
      true,
    );
    assert.equal(verifyRecoveryCode("INVALID-CODE-0000", hashed[i]), false);
    // Salted hashes produce unique digests for the same input
    assert.notEqual(hashRecoveryCode(plain[i]), hashed[i]);
  }
});

test("matchAutomationRules matches application.status_changed and offer.accepted and ignores inactive rules", () => {
  const rules = [
    {
      id: "r1",
      name: "Stage alert",
      trigger: "application.status_changed",
      condition: "shortlist",
      action: "Notify hiring manager",
      active: true,
    },
    {
      id: "r2",
      name: "Offer accepted alert",
      trigger: "offer.accepted",
      condition: "accepted",
      action: "Start onboarding",
      active: true,
    },
    {
      id: "r3",
      name: "Paused stage alert",
      trigger: "application.status_changed",
      condition: "shortlist",
      action: "Should not run",
      active: false,
    },
    {
      id: "r4",
      name: "Inactive offer rule",
      trigger: "offer.accepted",
      condition: "",
      action: "Should not run",
      status: "inactive",
    },
  ];

  const statusMatches = matchAutomationRules(
    rules,
    "application.status_changed",
    "Candidate moved to shortlist stage",
  );
  assert.deepEqual(
    statusMatches.map((r) => r.id),
    ["r1"],
  );

  const offerMatches = matchAutomationRules(
    rules,
    "offer.accepted",
    "Candidate accepted the offer letter",
  );
  assert.deepEqual(
    offerMatches.map((r) => r.id),
    ["r2"],
  );

  const noMatches = matchAutomationRules(
    rules,
    "community.post_created",
    "New discussion posted in forum",
  );
  assert.equal(noMatches.length, 0);
});
