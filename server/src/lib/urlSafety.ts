/**
 * Guards admin-supplied outbound URLs (currently the Ollama base URL) against
 * server-side request forgery: cloud metadata endpoints, loopback and RFC1918
 * ranges, and internal-only DNS names.
 *
 * Local models are a first-class use case, so loopback/private targets are
 * still allowed when the operator opts in with OLLAMA_ALLOW_PRIVATE=1.
 */

const PRIVATE_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

function isIpv4Private(host: string): boolean {
  const parts = host.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

function isIpv6Private(host: string): boolean {
  const normalized = host.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe80")
  );
}

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export interface ParsedServiceUrl {
  url: string;
  allowPrivate: boolean;
}

export function assertSafeServiceUrl(
  raw: string,
  options: { label: string; env?: string },
): ParsedServiceUrl {
  const label = options.label;
  const value = raw.trim();
  if (!value) return { url: "", allowPrivate: false };

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new UnsafeUrlError(`${label} must be a valid absolute URL`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsafeUrlError(`${label} must use http or https`);
  }
  if (parsed.username || parsed.password) {
    throw new UnsafeUrlError(`${label} must not embed credentials`);
  }

  const allowPrivate =
    (options.env ? process.env[options.env] : process.env.OLLAMA_ALLOW_PRIVATE) === "1";

  if (allowPrivate) {
    return { url: parsed.toString().replace(/\/+$/, ""), allowPrivate };
  }

  const host = parsed.hostname.toLowerCase();
  const isPrivate =
    PRIVATE_HOSTNAMES.has(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isIpv4Private(host) ||
    isIpv6Private(host) ||
    host === "0.0.0.0" ||
    host === "169.254.169.254";

  if (isPrivate) {
    throw new UnsafeUrlError(
      `${label} must not point at a private, loopback, or link-local address. ` +
        "Set OLLAMA_ALLOW_PRIVATE=1 to permit a local model deliberately.",
    );
  }

  return { url: parsed.toString().replace(/\/+$/, ""), allowPrivate };
}
