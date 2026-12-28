import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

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
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 192 && b === 0) return true;
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

/**
 * Rewrites the non-canonical IPv4 spellings `URL` accepts as a hostname
 * (decimal `2130706433`, hex `0x7f000001`, octal-ish `0177.0.0.1`, and the
 * short forms `127.1` / `10.1.2`) into a canonical dotted quad, or returns
 * null when the host is not an IPv4 literal at all.
 */
function normalizeLooseIpv4(host: string): string | null {
  const raw = host.trim().toLowerCase().replace(/\.$/, "");
  if (!raw) return null;

  const parsePart = (part: string): number | null => {
    if (/^0x[0-9a-f]+$/.test(part)) return Number.parseInt(part.slice(2), 16);
    if (/^\d+$/.test(part)) {
      // A leading zero in inet_aton means octal; accept it as such.
      if (/^0[0-7]+$/.test(part)) return Number.parseInt(part, 8);
      return Number.parseInt(part, 10);
    }
    return null;
  };

  if (!raw.includes(".")) {
    const single = parsePart(raw);
    if (single === null || !Number.isFinite(single) || single < 0 || single > 0xffffffff) {
      return null;
    }
    const unsigned = single >>> 0;
    return [
      (unsigned >>> 24) & 0xff,
      (unsigned >>> 16) & 0xff,
      (unsigned >>> 8) & 0xff,
      unsigned & 0xff,
    ].join(".");
  }

  const parts = raw.split(".");
  if (parts.length > 4) return null;

  const numbers = parts.map(parsePart);
  if (numbers.some((n) => n === null || !Number.isFinite(n) || n < 0)) return null;
  const values = numbers as number[];

  // inet_aton: the final part fills the remaining bytes (`127.1` = 127.0.0.1).
  const last = values[values.length - 1];
  const head = values.slice(0, -1);
  if (head.some((n) => n > 255)) return null;
  const remainingBytes = 4 - head.length;
  if (last >= 256 ** remainingBytes) return null;

  const bytes = [...head];
  for (let i = remainingBytes - 1; i >= 0; i -= 1) {
    bytes.push(Math.floor(last / 256 ** i) % 256);
  }
  return bytes.join(".");
}

function isPrivateIpv4Literal(host: string): boolean {
  const canonical = normalizeLooseIpv4(host);
  return canonical !== null && isIpv4Private(canonical);
}

/** Expands an IPv6 literal into its eight 16-bit groups, or null if malformed. */
function ipv6Groups(host: string): number[] | null {
  const value = host.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!value.includes(":")) return null;
  if (value.split("::").length > 2) return null;

  const toGroups = (part: string): string[] | null => {
    if (!part) return [];
    const pieces = part.split(":");
    const out: string[] = [];
    for (let i = 0; i < pieces.length; i += 1) {
      const piece = pieces[i];
      if (piece.includes(".")) {
        if (i !== pieces.length - 1) return null;
        const v4 = piece.split(".").map(Number);
        if (
          v4.length !== 4 ||
          v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
        ) {
          return null;
        }
        out.push(((v4[0] << 8) | v4[1]).toString(16));
        out.push(((v4[2] << 8) | v4[3]).toString(16));
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(piece)) return null;
        out.push(piece);
      }
    }
    return out;
  };

  const hasCompression = value.includes("::");
  const [leftRaw, rightRaw] = value.split("::");
  const left = toGroups(leftRaw ?? "");
  const right = toGroups(rightRaw ?? "");
  if (!left || !right) return null;

  const fill = 8 - left.length - right.length;
  if (hasCompression ? fill < 1 : fill !== 0) return null;

  const groups = [
    ...left,
    ...Array.from({ length: hasCompression ? fill : 0 }, () => "0"),
    ...right,
  ];
  if (groups.length !== 8) return null;
  return groups.map((group) => Number.parseInt(group, 16));
}

function isIpv6Private(host: string): boolean {
  const groups = ipv6Groups(host);
  if (!groups) return false;

  // :: and ::1
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] <= 1) return true;

  // IPv4-mapped (::ffff:0:0/96) — reject unconditionally to prevent mapped-address bypasses.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return true;
  }

  // IPv4-translated (::ffff:0:0:0/96, RFC 2765) — reject unconditionally as well.
  if (groups.slice(0, 4).every((g) => g === 0) && groups[4] === 0xffff && groups[5] === 0) {
    return true;
  }

  // IPv4-compatible (::a.b.c.d) addresses.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0) {
    const v4 = [
      groups[6] >> 8,
      groups[6] & 0xff,
      groups[7] >> 8,
      groups[7] & 0xff,
    ].join(".");
    if (isIpv4Private(v4)) return true;
  }

  // Discard-only prefix 100::/64 (RFC 6666).
  if (groups[0] === 0x0100 && groups.slice(1, 4).every((g) => g === 0)) return true;

  // Multicast ff00::/8.
  if ((groups[0] & 0xff00) === 0xff00) return true;

  // NAT64 well-known prefix 64:ff9b::/96 embeds an IPv4 address.
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
    const v4 = [
      groups[6] >> 8,
      groups[6] & 0xff,
      groups[7] >> 8,
      groups[7] & 0xff,
    ].join(".");
    if (isIpv4Private(v4)) return true;
  }

  // RFC 8215 local-use NAT64 prefix 64:ff9b:1::/48.
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups[2] === 1) return true;

  // 6to4 (2002::/16) embeds an IPv4 address in groups[1..2].
  if (groups[0] === 0x2002) {
    const v4 = [
      groups[1] >> 8,
      groups[1] & 0xff,
      groups[2] >> 8,
      groups[2] & 0xff,
    ].join(".");
    if (isIpv4Private(v4)) return true;
  }

  // Teredo (2001:0000::/32) can tunnel arbitrary private IPv4 targets.
  if (groups[0] === 0x2001 && groups[1] === 0x0000) return true;

  // fd00::/8 (unique local), fe80::/10 and fec0::/10 (link/site local).
  const first = groups[0];
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xffc0) === 0xfec0) return true;

  return false;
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
  resolvedAddress?: string;
  resolvedFamily?: number;
}

export function isPrivateHostname(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return (
    PRIVATE_HOSTNAMES.has(normalized) ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized.endsWith(".localhost") ||
    isPrivateIpv4Literal(normalized) ||
    isIpv6Private(normalized)
  );
}

/**
 * Validates a bare hostname (no scheme), as used by the IMAP/SMTP settings.
 * Returns the trimmed host or throws, since these values are dialled by the
 * server and would otherwise be a blind SSRF primitive.
 */
export function assertSafeHostname(raw: string, label: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (/[\s/\\?#@%]/.test(value)) {
    throw new UnsafeUrlError(`${label} must be a plain hostname without a path, zone ID, or credentials`);
  }

  const allowPrivate = process.env.IMAP_ALLOW_PRIVATE === "1";
  if (allowPrivate) return value.toLowerCase();

  const isBracketed = value.startsWith("[") && value.endsWith("]");
  const host = isBracketed ? value.slice(1, -1) : value;
  const isIpv6 = host.includes(":");

  if (isIpv6) {
    if (!ipv6Groups(host)) throw new UnsafeUrlError(`${label} must be a valid IPv6 address`);
    if (isIpv6Private(host)) {
      throw new UnsafeUrlError(
        `${label} must not point at a private, loopback, or link-local address.`,
      );
    }
    return `[${host.toLowerCase()}]`;
  }

  if (isPrivateHostname(host)) {
    throw new UnsafeUrlError(
      `${label} must not point at a private, loopback, or link-local address.`,
    );
  }

  // Reject anything that is not a syntactically valid DNS name.
  const labels = host.split(".");
  const looksLikeIp =
    labels.length > 0 && labels.every((lbl) => /^(?:\d+|0x[0-9a-f]+)$/i.test(lbl));
  if (looksLikeIp) {
    if (!normalizeLooseIpv4(host)) {
      throw new UnsafeUrlError(`${label} must be a valid hostname or IP address`);
    }
    return host.toLowerCase();
  }
  if (
    labels.length < 2 ||
    labels.some(
      (label) =>
        label.length === 0 ||
        label.length > 63 ||
        !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(label),
    )
  ) {
    throw new UnsafeUrlError(`${label} must be a valid DNS hostname`);
  }
  return host.toLowerCase();
}

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLoopbackHostname(raw: string): boolean {
  const host = raw.trim().toLowerCase().replace(/\.$/, "");
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (LOOPBACK_HOSTNAMES.has(host) || LOOPBACK_HOSTNAMES.has(bare)) return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(bare);
}

export function assertSafeServiceUrl(
  raw: string,
  options: { label: string; env?: string; allowLoopbackInDev?: boolean },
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

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const isDev = process.env.NODE_ENV === "development";

  // Strict loopback-only allowance in dev (permits 127.0.0.1 / localhost / ::1
  // without enabling global private-IP / metadata SSRF bypass).
  if (options.allowLoopbackInDev && isDev && isLoopbackHostname(host)) {
    return { url: parsed.toString().replace(/\/+$/, ""), allowPrivate: true };
  }

  const allowPrivate =
    (options.env ? process.env[options.env] : process.env.OLLAMA_ALLOW_PRIVATE) === "1";

  if (allowPrivate) {
    return { url: parsed.toString().replace(/\/+$/, ""), allowPrivate };
  }

  const isSingleLabelInternal =
    net.isIP(host.replace(/^\[|\]$/g, "")) === 0 &&
    !host.includes(".") &&
    host !== "localhost";

  const isPrivate =
    PRIVATE_HOSTNAMES.has(host) ||
    isSingleLabelInternal ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    isPrivateIpv4Literal(host) ||
    isIpv6Private(host);

  if (isPrivate) {
    throw new UnsafeUrlError(
      `${label} must not point at a private, loopback, or link-local address. ` +
        "Set OLLAMA_ALLOW_PRIVATE=1 to permit a local model deliberately.",
    );
  }

  return { url: parsed.toString().replace(/\/+$/, ""), allowPrivate };
}

/**
 * Resolves a validated hostname via DNS and rejects it if any returned address
 * is loopback, RFC1918, link-local, metadata, or private IPv6 (DNS rebinding guard).
 */
export async function assertSafeHostnameResolved(raw: string, label: string): Promise<string> {
  const host = assertSafeHostname(raw, label);
  if (!host) return "";
  if (process.env.IMAP_ALLOW_PRIVATE === "1") return host;

  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (net.isIP(bare) !== 0) {
    if (isPrivateHostname(bare)) {
      throw new UnsafeUrlError(
        `${label} must not point at a private, loopback, or link-local address.`,
      );
    }
    return host;
  }

  const results = await dns.lookup(bare, { all: true, verbatim: true });
  if (!results.length) {
    throw new UnsafeUrlError(`${label} could not be resolved`);
  }
  for (const entry of results) {
    if (isPrivateHostname(entry.address)) {
      throw new UnsafeUrlError(
        `${label} resolved to a private, loopback, or link-local address.`,
      );
    }
  }
  return host;
}

/**
 * Validates an outbound HTTP(S) service URL including DNS resolution check.
 */
export async function assertSafeServiceUrlResolved(
  raw: string,
  options: { label: string; env?: string; allowLoopbackInDev?: boolean },
): Promise<ParsedServiceUrl> {
  const parsedResult = assertSafeServiceUrl(raw, options);
  if (!parsedResult.url || parsedResult.allowPrivate) return parsedResult;

  const parsed = new URL(parsedResult.url);
  const bare = parsed.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(bare) === 0) {
    const results = await dns.lookup(bare, { all: true, verbatim: true });
    if (!results.length) {
      throw new UnsafeUrlError(`${options.label} host could not be resolved`);
    }
    for (const entry of results) {
      if (isPrivateHostname(entry.address)) {
        throw new UnsafeUrlError(
          `${options.label} resolved to a private, loopback, or link-local address.`,
        );
      }
    }
    return {
      ...parsedResult,
      resolvedAddress: results[0].address,
      resolvedFamily: results[0].family,
    };
  }
  return parsedResult;
}

export interface PinnedRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  resolvedAddress?: string;
  resolvedFamily?: number;
}

export interface PinnedRequestResponse {
  status: number;
  ok: boolean;
  headers: http.IncomingHttpHeaders;
  text: () => Promise<string>;
  json: <T = unknown>() => Promise<T>;
}

/**
 * Performs an HTTP/HTTPS request using Node built-ins with DNS pinned to the
 * pre-validated IP address returned by `assertSafeServiceUrlResolved` to close
 * DNS rebinding (TOCTOU) gaps. Never follows redirects.
 */
export function pinnedRequest(
  target: string | ParsedServiceUrl,
  options: PinnedRequestOptions = {},
): Promise<PinnedRequestResponse> {
  const urlString = typeof target === "string" ? target : target.url;
  const parsed = new URL(urlString);
  const pinnedAddress =
    options.resolvedAddress ?? (typeof target === "string" ? undefined : target.resolvedAddress);
  const pinnedFamily =
    options.resolvedFamily ?? (typeof target === "string" ? undefined : target.resolvedFamily);
  const timeoutMs = options.timeoutMs ?? 10_000;
  const method = (options.method ?? "GET").toUpperCase();
  const isHttps = parsed.protocol === "https:";
  const transport = isHttps ? https : http;

  const lookup: http.RequestOptions["lookup"] = pinnedAddress
    ? (_hostname, lookupOptions, callback) => {
        const family = pinnedFamily ?? (net.isIP(pinnedAddress) || 4);
        if (lookupOptions && typeof lookupOptions === "object" && lookupOptions.all) {
          callback(null, [{ address: pinnedAddress, family }]);
          return;
        }
        callback(null, pinnedAddress, family);
      }
    : undefined;

  return new Promise<PinnedRequestResponse>((resolve, reject) => {
    const req = transport.request(
      parsed,
      {
        method,
        headers: options.headers,
        lookup,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          const bodyText = Buffer.concat(chunks).toString("utf8");
          resolve({
            status,
            ok: status >= 200 && status < 300,
            headers: res.headers,
            text: async () => bodyText,
            json: async <T = unknown>() => JSON.parse(bodyText) as T,
          });
        });
        res.on("error", reject);
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on("error", reject);

    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}
