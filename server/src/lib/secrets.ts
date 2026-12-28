import crypto from "node:crypto";

/**
 * Authenticated encryption for provider credentials stored in AISettings.
 *
 * Ciphertext is prefixed with "enc:v1:" so existing plaintext rows keep
 * working and are transparently upgraded the next time they are written.
 * The key is derived from a dedicated secret when present, otherwise from
 * JWT_SECRET, so no new deployment requirement is introduced.
 */

const PREFIX = "enc:v1:";
const IV_BYTES = 12;

let cachedKey: Buffer | null = null;

function getKey(): Buffer {
  if (cachedKey) return cachedKey;

  const dedicated = process.env.SECRET_ENCRYPTION_KEY?.trim();
  const material = dedicated || process.env.JWT_SECRET?.trim() || "";

  if (material.length < 16) {
    throw new Error(
      "SECRET_ENCRYPTION_KEY (or JWT_SECRET) must be set to at least 16 characters to store credentials",
    );
  }

  if (!dedicated) {
    // Deriving the credential key from JWT_SECRET ties storage to auth: any
    // token-secret rotation silently makes every stored provider key decrypt
    // to "". Warn loudly so operators set a dedicated key before that happens.
    console.warn(
      "[secrets] SECRET_ENCRYPTION_KEY is not set; provider credentials are encrypted with " +
        "a key derived from JWT_SECRET. Rotating JWT_SECRET will make stored API keys unusable.",
    );
  }

  cachedKey = crypto.createHash("sha256").update(material).digest();
  return cachedKey;
}

export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return "";
  if (isEncrypted(plaintext)) return plaintext;

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return `${PREFIX}${Buffer.concat([iv, tag, ciphertext]).toString("base64")}`;
}

export function decryptSecret(stored: string | null | undefined): string {
  if (!stored) return "";
  if (!isEncrypted(stored)) return stored;

  try {
    const raw = Buffer.from(stored.slice(PREFIX.length), "base64");
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + 16);
    const ciphertext = raw.subarray(IV_BYTES + 16);
    const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch (err) {
    // Wrong/rotated key or tampered ciphertext: log error class only (never secret content).
    const errName = err instanceof Error ? err.name : "UnknownError";
    console.warn(`[secrets] Failed to decrypt stored credential (${errName})`);
    return "";
  }
}
