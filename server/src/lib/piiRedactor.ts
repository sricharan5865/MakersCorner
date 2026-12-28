/**
 * Zero-dependency PII redaction helper for logs, error reports, and AI prompt traces (IMP-059).
 */

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const BEARER_RE = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PHONE_RE = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4}\b/g;

export function redactPiiText(input: string): string {
  if (!input) return input;
  return input
    .replace(BEARER_RE, "Bearer [REDACTED]")
    .replace(EMAIL_RE, "[EMAIL_REDACTED]")
    .replace(PAN_RE, "[PAN_REDACTED]")
    .replace(AADHAAR_RE, "[ID_REDACTED]")
    .replace(PHONE_RE, (match) => {
      const digits = match.replace(/\D/g, "");
      if (digits.length >= 10 && digits.length <= 13) {
        return "[PHONE_REDACTED]";
      }
      return match;
    });
}

const SENSITIVE_KEY_RE = /(password|secret|token|apikey|authorization|cookie|pan|aadhaar|ssn)/i;

export function redactPiiObject<T>(value: T, depth = 0): T {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === "string") return redactPiiText(value) as unknown as T;
  if (Array.isArray(value)) {
    return value.map((item) => redactPiiObject(item, depth + 1)) as unknown as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactPiiObject(v, depth + 1);
      }
    }
    return out as T;
  }
  return value;
}
