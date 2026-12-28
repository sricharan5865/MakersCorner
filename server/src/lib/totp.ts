import crypto from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map<string, number>(
  Array.from(BASE32_ALPHABET).map((char, index) => [char, index]),
);

const DEFAULT_PERIOD_SEC = 30;
const DEFAULT_DIGITS = 6;

/**
 * Generates an RFC 4648 base32-encoded random secret without padding.
 */
export function generateBase32Secret(bytes = 20): string {
  if (!Number.isInteger(bytes) || bytes < 10) {
    throw new Error("TOTP secret must be at least 10 bytes");
  }
  const raw = crypto.randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of raw) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

function decodeBase32(encoded: string): Buffer {
  const cleaned = encoded.replace(/[\s=-]+/g, "").toUpperCase();
  if (!cleaned) {
    throw new Error("Base32 secret is empty");
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const char of cleaned) {
    const idx = BASE32_LOOKUP.get(char);
    if (idx === undefined) {
      throw new Error(`Invalid base32 character: ${char}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Computes an RFC 6238 TOTP code using HMAC-SHA1.
 */
export function generateTotpCode(
  secretBase32: string,
  timestampMs: number = Date.now(),
  periodSec: number = DEFAULT_PERIOD_SEC,
  digits: number = DEFAULT_DIGITS,
): string {
  const key = decodeBase32(secretBase32);
  const counter = BigInt(Math.floor(timestampMs / 1000 / periodSec));
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(counter, 0);

  const hmac = crypto.createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const modulo = 10 ** digits;
  return (binary % modulo).toString().padStart(digits, "0");
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code using constant-time comparison
 * across [-windowSteps, +windowSteps] time steps, returning the matched step
 * and rejecting any step <= lastUsedStep (replay protection).
 */
export function verifyTotpStep(
  secretBase32: string,
  code: string,
  windowSteps: number = 1,
  lastUsedStep?: number | null,
  timestampMs: number = Date.now(),
): { valid: boolean; step: number | null } {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false, step: null };
  }

  const currentStep = Math.floor(timestampMs / 1000 / DEFAULT_PERIOD_SEC);
  let matchedStep: number | null = null;
  const providedBuf = Buffer.from(normalized, "utf8");

  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const candidateStep = currentStep + offset;
    const candidate = generateTotpCode(
      secretBase32,
      candidateStep * DEFAULT_PERIOD_SEC * 1000,
      DEFAULT_PERIOD_SEC,
      DEFAULT_DIGITS,
    );
    const candidateBuf = Buffer.from(candidate, "utf8");
    if (
      candidateBuf.length === providedBuf.length &&
      crypto.timingSafeEqual(candidateBuf, providedBuf)
    ) {
      matchedStep = candidateStep;
    }
  }

  if (matchedStep === null) {
    return { valid: false, step: null };
  }

  if (typeof lastUsedStep === "number" && Number.isFinite(lastUsedStep) && matchedStep <= lastUsedStep) {
    return { valid: false, step: null };
  }

  return { valid: true, step: matchedStep };
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code using constant-time comparison
 * across [-windowSteps, +windowSteps] time steps.
 */
export function verifyTotpCode(
  secretBase32: string,
  code: string,
  windowSteps: number = 1,
  timestampMs: number = Date.now(),
): boolean {
  return verifyTotpStep(secretBase32, code, windowSteps, null, timestampMs).valid;
}

/**
 * Builds an otpauth://totp/... URI compatible with Google Authenticator,
 * 1Password, Authy, and other standard authenticator apps.
 */
export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secretBase32: string;
}): string {
  const label = `${encodeURIComponent(params.issuer)}:${encodeURIComponent(params.accountName)}`;
  const query = new URLSearchParams({
    secret: params.secretBase32.replace(/\s+/g, "").toUpperCase(),
    issuer: params.issuer,
    algorithm: "SHA1",
    digits: String(DEFAULT_DIGITS),
    period: String(DEFAULT_PERIOD_SEC),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]+/g, "").toUpperCase();
}

/**
 * Normalizes and hashes a recovery code using salted scrypt.
 * Format: `scrypt:<saltHex>:<hashHex>`
 */
export function hashRecoveryCodeScrypt(code: string): string {
  const normalized = normalizeRecoveryCode(code);
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(normalized, salt, 32);
  return `scrypt:${salt.toString("hex")}:${derived.toString("hex")}`;
}

/**
 * Normalizes and hashes a recovery code using salted scrypt.
 */
export function hashRecoveryCode(code: string): string {
  return hashRecoveryCodeScrypt(code);
}

/**
 * Verifies a recovery code against either a salted scrypt hash
 * (`scrypt:<saltHex>:<hashHex>`) or a legacy SHA-256 hex digest using
 * constant-time comparison.
 */
export function verifyRecoveryCode(code: string, storedHash: string): boolean {
  if (typeof code !== "string" || typeof storedHash !== "string" || !storedHash) {
    return false;
  }
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) return false;

  if (storedHash.startsWith("scrypt:")) {
    const parts = storedHash.split(":");
    if (parts.length !== 3) return false;
    const [, saltHex, expectedHex] = parts;
    if (!saltHex || !expectedHex || !/^[a-f0-9]+$/i.test(saltHex) || !/^[a-f0-9]+$/i.test(expectedHex)) {
      return false;
    }
    const salt = Buffer.from(saltHex, "hex");
    const expectedBuf = Buffer.from(expectedHex, "hex");
    if (salt.length === 0 || expectedBuf.length === 0) return false;
    const derived = crypto.scryptSync(normalized, salt, expectedBuf.length);
    return derived.length === expectedBuf.length && crypto.timingSafeEqual(derived, expectedBuf);
  }

  // Legacy SHA-256 hex digest compatibility
  if (!/^[a-f0-9]{64}$/i.test(storedHash)) {
    return false;
  }
  const providedBuf = crypto.createHash("sha256").update(normalized).digest();
  const storedBuf = Buffer.from(storedHash, "hex");
  return providedBuf.length === storedBuf.length && crypto.timingSafeEqual(providedBuf, storedBuf);
}

/**
 * Generates one-time MFA recovery codes (80 bits entropy) along with their
 * salted scrypt hashes.
 */
export function generateRecoveryCodes(count: number = 8): {
  plain: string[];
  hashed: string[];
} {
  const plain: string[] = [];
  const hashed: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const hex = crypto.randomBytes(10).toString("hex").toUpperCase();
    const formatted = `${hex.slice(0, 5)}-${hex.slice(5, 10)}-${hex.slice(10, 15)}-${hex.slice(15, 20)}`;
    plain.push(formatted);
    hashed.push(hashRecoveryCodeScrypt(formatted));
  }

  return { plain, hashed };
}
