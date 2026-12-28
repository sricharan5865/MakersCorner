import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateServerConfig } from "../lib/configCheck";
import { buildCsv, escapeCsvCell } from "../lib/csv";
import { redactPiiObject, redactPiiText } from "../lib/piiRedactor";
import { UnsafeUrlError, assertSafeServiceUrl, isPrivateHostname } from "../lib/urlSafety";
import { analyzeJobDescription } from "../services/jdBiasCheck";

describe("redactPiiText & redactPiiObject (IMP-059)", () => {
  it("redacts emails, phone numbers, PAN, Aadhaar, and Bearer tokens", () => {
    const sample =
      "Contact alice.smith@example.com or +91 9876543210. PAN ABCDE1234F, Aadhaar 1234 5678 9012, Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def";
    const redacted = redactPiiText(sample);

    assert.ok(!redacted.includes("alice.smith@example.com"));
    assert.ok(redacted.includes("[EMAIL_REDACTED]"));
    assert.ok(!redacted.includes("9876543210"));
    assert.ok(redacted.includes("[PHONE_REDACTED]"));
    assert.ok(!redacted.includes("ABCDE1234F"));
    assert.ok(redacted.includes("[PAN_REDACTED]"));
    assert.ok(!redacted.includes("1234 5678 9012"));
    assert.ok(redacted.includes("[ID_REDACTED]"));
    assert.ok(!redacted.includes("eyJhbGciOiJIUzI1NiJ9.abc.def"));
    assert.ok(redacted.includes("Bearer [REDACTED]"));
  });

  it("redacts sensitive object keys and nested string values", () => {
    const input = {
      name: "Alice",
      password: "super-secret-password",
      apiKey: "sk-123456",
      nested: {
        email: "bob@example.org",
        panNumber: "FGHIJ5678K",
        authorization: "Bearer tok_xyz",
      },
      notes: ["Call 9876543210 tomorrow"],
    };

    const output = redactPiiObject(input);
    assert.equal(output.name, "Alice");
    assert.equal(output.password, "[REDACTED]");
    assert.equal(output.apiKey, "[REDACTED]");
    assert.equal(output.nested.email, "[EMAIL_REDACTED]");
    assert.equal(output.nested.panNumber, "[REDACTED]");
    assert.equal(output.nested.authorization, "[REDACTED]");
    assert.equal(output.notes[0], "Call [PHONE_REDACTED] tomorrow");
  });
});

describe("validateServerConfig (IMP-110)", () => {
  const validDbUrl = "postgresql://user:pass@localhost:5432/app";
  const strongSecret = "a".repeat(32);

  it("rejects missing or weak JWT_SECRET and SECRET_ENCRYPTION_KEY in production", () => {
    const result = validateServerConfig({
      NODE_ENV: "production",
      DATABASE_URL: validDbUrl,
      JWT_SECRET: "dev-secret",
      SECRET_ENCRYPTION_KEY: "short",
    });

    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("JWT_SECRET")));
    assert.ok(result.errors.some((e) => e.includes("SECRET_ENCRYPTION_KEY")));
    assert.ok(result.warnings.some((w) => w.includes("CLIENT_ORIGIN")));
  });

  it("passes in production with valid DATABASE_URL and strong secrets", () => {
    const result = validateServerConfig({
      NODE_ENV: "production",
      DATABASE_URL: validDbUrl,
      JWT_SECRET: strongSecret,
      SECRET_ENCRYPTION_KEY: "b".repeat(32),
      CLIENT_ORIGIN: "https://app.example.com",
    });

    assert.equal(result.ok, true);
    assert.equal(result.errors.length, 0);
    assert.equal(result.warnings.length, 0);
  });

  it("only warns about missing secrets in development", () => {
    const result = validateServerConfig({
      NODE_ENV: "development",
      DATABASE_URL: validDbUrl,
    });

    assert.equal(result.ok, true);
    assert.equal(result.errors.length, 0);
    assert.ok(result.warnings.some((w) => w.includes("JWT_SECRET")));
    assert.ok(result.warnings.some((w) => w.includes("SECRET_ENCRYPTION_KEY")));
  });

  it("rejects invalid PORT values", () => {
    const result = validateServerConfig({
      NODE_ENV: "development",
      DATABASE_URL: validDbUrl,
      PORT: "99999",
    });

    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("PORT")));
  });
});

describe("escapeCsvCell & buildCsv (IMP-030)", () => {
  it("neutralizes spreadsheet formula injection prefixes and escapes quotes", () => {
    assert.equal(escapeCsvCell("=SUM(A1)"), `"'=SUM(A1)"`);
    assert.equal(escapeCsvCell("+123"), `"'+123"`);
    assert.equal(escapeCsvCell("-456"), `"'-456"`);
    assert.equal(escapeCsvCell("@cmd"), `"'@cmd"`);
    assert.equal(escapeCsvCell('He said "hi"'), `"He said ""hi"""`);
    assert.equal(escapeCsvCell(null), `""`);
  });

  it("builds CRLF-delimited CSV with headers and rows", () => {
    const csv = buildCsv(
      ["Title", "Notes"],
      [
        ["Engineer", "=HYPERLINK(\"http://evil\")"],
        ["Designer", 'Uses "Figma"'],
      ],
    );
    const lines = csv.split("\r\n");
    assert.equal(lines.length, 3);
    assert.equal(lines[0], `"Title","Notes"`);
    assert.equal(lines[1], `"Engineer","'=HYPERLINK(""http://evil"")"`);
    assert.equal(lines[2], `"Designer","Uses ""Figma"""`);
  });
});

describe("analyzeJobDescription (IMP-041)", () => {
  it("flags biased terms such as rockstar and ninja and returns bounded score", () => {
    const report = analyzeJobDescription(
      "We need a rockstar ninja engineer who is young and energetic to dominate our backend.",
    );

    const terms = report.hints.map((h) => h.term);
    assert.ok(terms.includes("rockstar"));
    assert.ok(terms.includes("ninja"));
    assert.ok(terms.includes("young and energetic"));
    assert.ok(report.score >= 0 && report.score <= 100);
    assert.ok(report.wordCount > 0);
    assert.ok(["Clear", "Moderate", "Dense"].includes(report.readabilityLabel));
  });

  it("scores an inclusive, well-paced description higher than a biased one", () => {
    const clean =
      "We are hiring a backend engineer to design reliable APIs. You will collaborate with product and design teams. You will write automated tests and review peer code. Clear documentation matters to us. We value thoughtful engineering and steady growth.";
    const biased =
      "We need a rockstar ninja guru with aggressive energy and manpower to fit our culture fit.";

    const cleanReport = analyzeJobDescription(clean);
    const biasedReport = analyzeJobDescription(biased);

    assert.equal(cleanReport.hints.length, 0);
    assert.ok(cleanReport.score > biasedReport.score);
  });
});

describe("urlSafety RFC 2765 IPv4-translated IPv6 blocking", () => {
  it("rejects http://[::ffff:0:127.0.0.1]/ and http://[::ffff:0:169.254.169.254]/", () => {
    const prevAllowPrivate = process.env.OLLAMA_ALLOW_PRIVATE;
    delete process.env.OLLAMA_ALLOW_PRIVATE;
    try {
      assert.equal(isPrivateHostname("[::ffff:0:127.0.0.1]"), true);
      assert.equal(isPrivateHostname("[::ffff:0:169.254.169.254]"), true);

      assert.throws(
        () => assertSafeServiceUrl("http://[::ffff:0:127.0.0.1]/", { label: "Webhook URL" }),
        UnsafeUrlError,
      );
      assert.throws(
        () => assertSafeServiceUrl("http://[::ffff:0:169.254.169.254]/", { label: "Webhook URL" }),
        UnsafeUrlError,
      );
    } finally {
      if (prevAllowPrivate === undefined) {
        delete process.env.OLLAMA_ALLOW_PRIVATE;
      } else {
        process.env.OLLAMA_ALLOW_PRIVATE = prevAllowPrivate;
      }
    }
  });
});

describe("JSON-LD breakout escaping (IMP-081)", () => {
  it("escapes closing script tags so JSON-LD cannot break out of a <script> block", () => {
    const safeJsonLd = (payload: unknown): string =>
      JSON.stringify(payload).replace(/</g, "\\u003c");

    const serialized = safeJsonLd({
      "@type": "JobPosting",
      title: "</script><script>alert(1)</script>",
    });

    assert.ok(!serialized.includes("</script>"));
    assert.ok(serialized.includes("\\u003c/script>"));
  });
});
