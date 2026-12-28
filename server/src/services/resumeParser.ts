import crypto from "crypto";
import fs from "fs";
import path from "path";
import mammoth from "mammoth";

export type PdfFailureQueue = "scanned_pdf" | "encrypted_pdf" | "malformed_pdf";

export interface PdfFailureClassification {
  queue: PdfFailureQueue;
  reason: string;
  recoverable: boolean;
}

/**
 * Classifies a failed or empty PDF extraction into a distinct recovery queue (MC-181).
 */
export function classifyPdfFailure(opts: {
  buffer?: Buffer;
  extractedText?: string;
  error?: unknown;
}): PdfFailureClassification {
  const errMsg = opts.error instanceof Error ? opts.error.message : String(opts.error ?? "");
  const lowerErr = errMsg.toLowerCase();

  if (/encrypt|password|decrypt|protected/.test(lowerErr)) {
    return {
      queue: "encrypted_pdf",
      reason: "PDF appears to be password-protected or encrypted.",
      recoverable: true,
    };
  }

  if (opts.buffer) {
    const header = opts.buffer.subarray(0, 1024).toString("latin1");
    if (opts.buffer.length < 8 || !header.startsWith("%PDF-")) {
      return {
        queue: "malformed_pdf",
        reason: "File does not start with a valid %PDF- header.",
        recoverable: false,
      };
    }
    const latinText = opts.buffer.subarray(0, Math.min(opts.buffer.length, 256 * 1024)).toString("latin1");
    if (/\/Encrypt\b/.test(latinText)) {
      return {
        queue: "encrypted_pdf",
        reason: "PDF contains an encryption dictionary and requires a password.",
        recoverable: true,
      };
    }
  }

  if (/invalid pdf|malformed|corrupt|xref|bad format|unexpected end|no pdf header|syntaxerror/.test(lowerErr)) {
    return {
      queue: "malformed_pdf",
      reason: errMsg || "PDF structure is corrupted or malformed.",
      recoverable: false,
    };
  }

  const textLen = (opts.extractedText ?? "").replace(/\s+/g, "").length;
  if (!opts.error && textLen < 40) {
    return {
      queue: "scanned_pdf",
      reason: "PDF contains little or no selectable text and likely requires OCR.",
      recoverable: true,
    };
  }

  return {
    queue: "malformed_pdf",
    reason: errMsg || "Unable to extract text from PDF due to structural error.",
    recoverable: false,
  };
}

export interface ImportManifestEntry {
  fileName: string;
  sha256: string;
  sizeBytes: number;
  status: "pending" | "processed" | "failed" | "skipped";
  queue?: PdfFailureQueue;
  error?: string;
  processedAt?: string;
}

export interface ImportManifest {
  batchId: string;
  createdAt: string;
  updatedAt: string;
  entries: ImportManifestEntry[];
}

/**
 * Computes a SHA-256 hex fingerprint for an in-memory Buffer (MC-183).
 */
export function computeBufferSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Computes a SHA-256 hex fingerprint for a file on disk using streaming I/O (MC-183).
 */
export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

/**
 * Creates a new resumable batch import manifest (MC-183).
 */
export function createImportManifest(
  batchId: string,
  entries: ImportManifestEntry[] = [],
): ImportManifest {
  const now = new Date().toISOString();
  return {
    batchId,
    createdAt: now,
    updatedAt: now,
    entries: [...entries],
  };
}

/**
 * Upserts a manifest entry keyed by its SHA-256 fingerprint for idempotent resume (MC-183).
 */
export function recordManifestEntry(
  manifest: ImportManifest,
  entry: ImportManifestEntry,
): ImportManifest {
  const idx = manifest.entries.findIndex((e) => e.sha256 === entry.sha256);
  const nextEntries =
    idx >= 0
      ? manifest.entries.map((existing, i) => (i === idx ? { ...existing, ...entry } : existing))
      : [...manifest.entries, entry];
  return {
    ...manifest,
    updatedAt: new Date().toISOString(),
    entries: nextEntries,
  };
}

export function getPendingManifestEntries(manifest: ImportManifest): ImportManifestEntry[] {
  return manifest.entries.filter((e) => e.status === "pending" || e.status === "failed");
}

export function hasProcessedFingerprint(manifest: ImportManifest, sha256: string): boolean {
  return manifest.entries.some((e) => e.sha256 === sha256 && (e.status === "processed" || e.status === "skipped"));
}

export interface TruncationWarning {
  truncated: boolean;
  reason: string;
  finalSentence: string;
}

const DANGLING_END_WORDS =
  /\b(and|or|with|for|of|to|in|at|by|from|as|the|a|an|that|which|using|including|between|through|under|over|into|but|nor|so|yet|while|where|when|who|whose)\s*$/i;

/**
 * Flags extracted résumé text that appears to end unexpectedly in the middle of an entry.
 */
export function detectTruncatedResumeText(rawText: string | null | undefined): TruncationWarning | null {
  const text = (rawText ?? "").replace(/\r\n/g, "\n").trim();
  if (text.length < 40) return null;

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const lastLine = lines[lines.length - 1];
  const sentenceParts = lastLine.split(/(?<=[.!?])\s+/);
  const rawFinal = sentenceParts[sentenceParts.length - 1] || lastLine;
  const finalSentence =
    rawFinal.length > 220 ? `…${rawFinal.slice(-220).trim()}` : rawFinal;

  // Hit the parser/storage length cap (20,000 fallback or 25,000 column cap)
  if (text.length >= 24900 || (text.length >= 19950 && text.length <= 20050)) {
    return {
      truncated: true,
      reason: "Extracted text reached the parser length limit and may be cut off.",
      finalSentence,
    };
  }

  // Trailing punctuation indicating continuation or cut-off entry
  if (/(\.{3}|…|[-–—,;:([\/])$/.test(lastLine)) {
    return {
      truncated: true,
      reason: "Extracted text ends with incomplete punctuation mid-entry.",
      finalSentence,
    };
  }

  // Unclosed parenthesis or bracket on the final line
  const openParens = (lastLine.match(/\(/g) ?? []).length;
  const closeParens = (lastLine.match(/\)/g) ?? []).length;
  const openBrackets = (lastLine.match(/\[/g) ?? []).length;
  const closeBrackets = (lastLine.match(/\]/g) ?? []).length;
  if (openParens > closeParens || openBrackets > closeBrackets) {
    return {
      truncated: true,
      reason: "Extracted text ends with an unclosed parenthesis or bracket.",
      finalSentence,
    };
  }

  // Ends on a dangling preposition, article, or conjunction
  const danglingMatch = lastLine.match(DANGLING_END_WORDS);
  if (danglingMatch) {
    return {
      truncated: true,
      reason: `Extracted text ends unexpectedly on "${danglingMatch[1]}".`,
      finalSentence,
    };
  }

  // Long prose/bullet line without terminal punctuation or ending year
  if (
    rawFinal.length >= 60 &&
    !/[.!?)"'\]]$/.test(rawFinal) &&
    !/\b(19|20)\d{2}\b\s*$/.test(rawFinal)
  ) {
    return {
      truncated: true,
      reason: "The final parsed line ends without sentence punctuation and may be truncated.",
      finalSentence,
    };
  }

  return null;
}

/**
 * Extracts raw text from PDF, DOCX, TXT, MD, CSV, JSON, or RTF files.
 */
export async function extractTextFromFile(
  filePath: string,
  originalName = "",
): Promise<string> {
  const ext = path.extname(originalName || filePath).toLowerCase();

  if ([".txt", ".md", ".csv", ".json", ".rtf"].includes(ext)) {
    try {
      const text = await fs.promises.readFile(filePath, "utf-8");
      if (text.trim()) return text;
    } catch {
      // fall through
    }
  }

  if (ext === ".docx") {
    try {
      const result = await mammoth.extractRawText({ path: filePath });
      if (result?.value?.trim()) return result.value;
    } catch (err) {
      console.warn("[resumeParser] mammoth failed:", err instanceof Error ? err.message : err);
    }
  }

  if (ext === ".pdf") {
    let dataBuffer: Buffer | undefined;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pdfMod = require("pdf-parse") as
        | ((buf: Buffer) => Promise<{ text?: string }>)
        | { PDFParse?: new (opts: { data: Buffer }) => { getText: () => Promise<{ text?: string }>; destroy: () => Promise<void> } };
      dataBuffer = await fs.promises.readFile(filePath);
      let extracted = "";
      if (typeof pdfMod === "function") {
        const parsed = await pdfMod(dataBuffer);
        extracted = parsed?.text?.trim() ?? "";
      } else if (typeof pdfMod?.PDFParse === "function") {
        const parser = new pdfMod.PDFParse({ data: dataBuffer });
        try {
          const parsed = await parser.getText();
          extracted = parsed?.text?.trim() ?? "";
        } finally {
          await parser.destroy().catch((err) => {
            console.warn("[resumeParser] Failed to destroy PDF parser:", err);
          });
        }
      }
      if (extracted) return extracted;
      const classification = classifyPdfFailure({ buffer: dataBuffer, extractedText: extracted });
      console.warn(`[resumeParser] PDF empty/low-text [${classification.queue}]: ${classification.reason}`);
    } catch (err) {
      const classification = classifyPdfFailure({ buffer: dataBuffer, error: err });
      console.warn(`[resumeParser] PDF parse failed [${classification.queue}]: ${classification.reason}`);
    }
    return "";
  }

  if (ext === ".docx") {
    return "";
  }

  try {
    const raw = await fs.promises.readFile(filePath, "utf-8");
    const printable = raw.replace(/[^\x20-\x7E\n\r\t]/g, " ").replace(/\s{3,}/g, " ").trim();
    if (printable.length > 40) return printable.slice(0, 20000);
  } catch {
    // ignore
  }

  return "";
}
