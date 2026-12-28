/**
 * Magic-byte file type validator for uploaded resumes, documents, and images (IMP5-376).
 * Rejects mismatched MIME/extension claims and executable headers (PE/ELF/Mach-O).
 */

export type DetectedFileType = "pdf" | "docx" | "png" | "jpeg" | "unknown";

const EXECUTABLE_HEADERS = [
  [0x4d, 0x5a], // PE / Windows EXE/DLL (MZ)
  [0x7f, 0x45, 0x4c, 0x46], // ELF
  [0xfe, 0xed, 0xfa, 0xce], // Mach-O 32
  [0xfe, 0xed, 0xfa, 0xcf], // Mach-O 64
  [0xcf, 0xfa, 0xed, 0xfe], // Mach-O LE 64
];

function startsWith(buf: Buffer, sig: number[]): boolean {
  if (buf.length < sig.length) return false;
  return sig.every((byte, idx) => buf[idx] === byte);
}

export function isExecutableBuffer(buf: Buffer): boolean {
  return EXECUTABLE_HEADERS.some((sig) => startsWith(buf, sig));
}

export function detectFileType(buf: Buffer): DetectedFileType {
  if (!buf || buf.length < 4) return "unknown";
  // PDF header may appear in the first 16 bytes on some generators
  if (buf.subarray(0, Math.min(buf.length, 16)).includes(Buffer.from("%PDF"))) {
    return "pdf";
  }
  // ZIP container (used by DOCX)
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) {
    return "docx";
  }
  // PNG signature
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47])) {
    return "png";
  }
  // JPEG signature
  if (startsWith(buf, [0xff, 0xd8, 0xff])) {
    return "jpeg";
  }
  return "unknown";
}

export function validateUploadSignature(
  buf: Buffer,
  allowedTypes: DetectedFileType[]
): { ok: boolean; detected: DetectedFileType; reason?: string } {
  if (isExecutableBuffer(buf)) {
    return { ok: false, detected: "unknown", reason: "Executable files are not allowed." };
  }
  const detected = detectFileType(buf);
  if (detected === "unknown" || !allowedTypes.includes(detected)) {
    return {
      ok: false,
      detected,
      reason: `Unsupported or mismatched file content. Allowed types: ${allowedTypes.join(", ")}.`,
    };
  }
  return { ok: true, detected };
}
