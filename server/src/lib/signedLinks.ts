import crypto from "node:crypto";

export interface SignedDownloadPayload {
  rt: "resume" | "document" | "offer";
  rid: string;
  uid: string;
  exp: number;
}

let devFallbackKey: Buffer | null = null;

function getSigningKey(): Buffer {
  const raw =
    process.env.SIGNED_LINK_SECRET?.trim() ||
    process.env.SECRET_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET?.trim();
  if (!raw) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Signed download link signing key is not configured");
    }
    if (!devFallbackKey) {
      devFallbackKey = crypto.randomBytes(32);
    }
    return devFallbackKey;
  }
  return crypto.createHash("sha256").update(`signed-dl:${raw}`).digest();
}

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf).toString("base64url");
}

function sign(data: string): string {
  return crypto.createHmac("sha256", getSigningKey()).update(data).digest("base64url");
}

/**
 * Generates a short-lived HMAC-SHA256 signed download token (IMP3-044).
 * Default TTL is 5 minutes (300s), clamped to 30s..3600s.
 */
export function createSignedDownloadToken(params: {
  resourceType: SignedDownloadPayload["rt"];
  resourceId: string;
  userId: string;
  ttlSeconds?: number;
}): { token: string; expiresAt: string } {
  const ttl = Math.max(30, Math.min(3600, Math.round(params.ttlSeconds ?? 300)));
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const payload: SignedDownloadPayload = {
    rt: params.resourceType,
    rid: params.resourceId,
    uid: params.userId,
    exp,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = sign(body);
  return {
    token: `${body}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifySignedDownloadToken(token: string): {
  valid: boolean;
  payload?: SignedDownloadPayload;
  reason?: string;
} {
  if (!token || typeof token !== "string") {
    return { valid: false, reason: "Missing token" };
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "Malformed token" };
  }
  const [body, sig] = parts;
  const expected = sign(body);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: "Invalid signature" };
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SignedDownloadPayload;
    if (!parsed || !parsed.rt || !parsed.rid || !parsed.uid || typeof parsed.exp !== "number") {
      return { valid: false, reason: "Invalid payload" };
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return { valid: false, reason: "Token expired" };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, reason: "Invalid JSON payload" };
  }
}
