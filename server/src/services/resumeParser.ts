import fs from "fs";
import path from "path";
import mammoth from "mammoth";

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

  if (ext === ".docx" || ext === ".doc") {
    try {
      const result = await mammoth.extractRawText({ path: filePath });
      if (result?.value?.trim()) return result.value;
    } catch {
      // fall through
    }
  }

  if (ext === ".pdf") {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pdfMod = require("pdf-parse") as
        | ((buf: Buffer) => Promise<{ text?: string }>)
        | { PDFParse?: new (opts: { data: Buffer }) => { getText: () => Promise<{ text?: string }>; destroy: () => Promise<void> } };
      const dataBuffer = await fs.promises.readFile(filePath);
      if (typeof pdfMod === "function") {
        const parsed = await pdfMod(dataBuffer);
        if (parsed?.text?.trim()) return parsed.text;
      } else if (typeof pdfMod?.PDFParse === "function") {
        const parser = new pdfMod.PDFParse({ data: dataBuffer });
        try {
          const parsed = await parser.getText();
          if (parsed?.text?.trim()) return parsed.text;
        } finally {
          await parser.destroy().catch(() => undefined);
        }
      }
    } catch {
      // fall through
    }
    return "";
  }

  if (ext === ".docx" || ext === ".doc") {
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
