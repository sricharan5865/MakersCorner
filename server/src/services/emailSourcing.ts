import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ImapFlow } from "imapflow";
import { simpleParser, type Attachment } from "mailparser";
import prisma from "../lib/prisma";
import { assertSafeHostnameResolved } from "../lib/urlSafety";
import {
  callAIProvider,
  getEffectiveAISettings,
  parseResumeWithAI,
  type ResolvedAISettings,
} from "./aiProvider";
import bcrypt from "bcryptjs";
import { indexCandidateResume } from "./ragSearch";
import { extractTextFromFile } from "./resumeParser";

const RESUME_EXTENSIONS = new Set([".pdf", ".doc", ".docx", ".txt", ".rtf", ".md"]);

function normalizeMessageIdToken(value: string): string {
  return value.trim().replace(/^<+|>+$/g, "").trim().toLowerCase();
}

export function extractReferenceIds(headers: {
  inReplyTo?: string | string[] | null;
  references?: string | string[] | null;
}): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const pushFrom = (raw?: string | string[] | null) => {
    if (!raw) return;
    const parts = Array.isArray(raw) ? raw : [raw];
    for (const part of parts) {
      const tokens = String(part).match(/<[^>]+>|[^\s,]+/g) ?? [];
      for (const token of tokens) {
        const norm = normalizeMessageIdToken(token);
        if (norm && !seen.has(norm)) {
          seen.add(norm);
          ordered.push(norm);
        }
      }
    }
  };
  // Prioritize direct In-Reply-To header ahead of the broader References chain.
  pushFrom(headers.inReplyTo);
  pushFrom(headers.references);
  return ordered;
}

export function normalizeSubjectForThreading(subject: string): string {
  return subject
    .replace(/^\s*((re|fwd|fw)\s*:\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Matches an inbound email reply to an existing thread by In-Reply-To / References
 * message headers first, falling back to normalized subject only when no header matches.
 */
export function matchInboundEmailThread<
  T extends {
    messageId: string;
    subject: string;
    candidateId?: string | null;
    fromEmail?: string | null;
  },
>(
  inbound: {
    inReplyTo?: string | string[] | null;
    references?: string | string[] | null;
    subject: string;
    fromEmail?: string | null;
  },
  existingMessages: T[],
): { matched: T | null; matchedBy: "header" | "subject" | "none" } {
  const refIds = extractReferenceIds({
    inReplyTo: inbound.inReplyTo,
    references: inbound.references,
  });

  if (refIds.length > 0) {
    const byMsgId = new Map<string, T>();
    for (const msg of existingMessages) {
      const norm = normalizeMessageIdToken(msg.messageId);
      if (norm && !byMsgId.has(norm)) {
        byMsgId.set(norm, msg);
      }
    }
    for (const refId of refIds) {
      const hit = byMsgId.get(refId);
      if (hit) {
        return { matched: hit, matchedBy: "header" };
      }
    }
  }

  const normalizedSubject = normalizeSubjectForThreading(inbound.subject);
  if (!normalizedSubject) {
    return { matched: null, matchedBy: "none" };
  }

  const subjectMatches = existingMessages.filter(
    (msg) => normalizeSubjectForThreading(msg.subject) === normalizedSubject,
  );
  if (subjectMatches.length === 0) {
    return { matched: null, matchedBy: "none" };
  }

  const sender = inbound.fromEmail?.trim().toLowerCase() || "";
  if (sender) {
    const sameSender = subjectMatches.find(
      (msg) => (msg.fromEmail || "").trim().toLowerCase() === sender,
    );
    if (sameSender) {
      return { matched: sameSender, matchedBy: "subject" };
    }
    // Avoid falsely merging two different senders who happen to share an identical subject.
    return { matched: null, matchedBy: "none" };
  }

  return subjectMatches.length === 1
    ? { matched: subjectMatches[0], matchedBy: "subject" }
    : { matched: null, matchedBy: "none" };
}

function isResumeAttachment(att: Attachment): boolean {
  const name = (att.filename || "").toLowerCase();
  const ext = path.extname(name);
  if (RESUME_EXTENSIONS.has(ext)) return true;
  const ct = (att.contentType || "").toLowerCase();
  return (
    ct.includes("pdf") ||
    ct.includes("msword") ||
    ct.includes("wordprocessingml")
  );
}

async function processResumeAttachment(params: {
  attachment: Attachment;
  fromEmail: string;
  fromName: string;
  organizationId?: string | null;
  settings: ResolvedAISettings;
}): Promise<{ candidateId: string; fileName: string; isExistingCandidate: boolean } | null> {
  const { attachment, fromEmail, fromName, organizationId, settings } = params;
  if (!attachment.content || attachment.content.length === 0) {
    return null;
  }

  const fileName = attachment.filename || `resume-${Date.now()}.pdf`;
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const tmpPath = path.join(os.tmpdir(), `mc-ingest-${crypto.randomUUID()}-${safeName}`);

  let extractedText = "";
  try {
    await fs.promises.writeFile(tmpPath, attachment.content);
    extractedText = await extractTextFromFile(tmpPath, fileName);
  } finally {
    await fs.promises.unlink(tmpPath).catch((err) => {
      console.warn("[emailSourcing] Failed to remove temp attachment:", err instanceof Error ? err.message : err);
    });
  }

  const cleanText = extractedText.trim();
  if (!cleanText) {
    return null;
  }

  const parsedResume = await parseResumeWithAI(cleanText, "", settings);
  const normalizedEmail = fromEmail.trim().toLowerCase();
  const existingUser = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: { candidateProfile: true },
  });

  if (existingUser?.candidateProfile) {
    // BUG-004: Do not overwrite an existing candidate's profile or inject resumes
    // based solely on an unauthenticated email From: header (SPF/DKIM/DMARC not verified).
    console.warn(
      `[emailSourcing] Skipping resume ingestion for existing candidate (${normalizedEmail}): unverified sender identity.`,
    );
    return null;
  }

  if (existingUser && existingUser.role !== "CANDIDATE") {
    throw new Error(
      `Refusing to attach candidate profile to privileged ${existingUser.role} account (${normalizedEmail})`,
    );
  }

  const user =
    existingUser ??
    (await prisma.user.create({
      data: {
        email: normalizedEmail,
        // Must be a real bcrypt hash: bcrypt.compare throws/false on arbitrary
        // hex, and candidates are never given an organization (that invariant
        // is what role-based scoping relies on).
        passwordHash: await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10),
        fullName: (fromName || normalizedEmail.split("@")[0] || "Sourced Candidate").slice(0, 120),
        role: "CANDIDATE",
      },
    }));

  const profile = await prisma.candidateProfile.create({
    data: {
      userId: user.id,
      headline: parsedResume.headline || "Sourced Candidate",
      summary: parsedResume.summary || "",
      skills: parsedResume.skills || [],
      resumeText: cleanText.slice(0, 20000),
      experienceJson: parsedResume.experience || [],
    },
  });

  const resume = await prisma.resumeVersion.create({
    data: {
      candidateId: profile.id,
      title: fileName.slice(0, 120),
      fileName: fileName.slice(0, 180),
      fileSize: `${Math.max(1, Math.round(attachment.content.length / 1024))} KB`,
      isDefault: true,
      primarySkills: parsedResume.skills,
      extractedText: cleanText.slice(0, 20000),
      atsScore: parsedResume.atsScore || null,
    },
  });

  await indexCandidateResume({
    candidateId: profile.id,
    resumeId: resume.id,
    text: cleanText,
    skills: parsedResume.skills,
    headline: parsedResume.headline,
    organizationId,
  }).catch((err) => {
    console.warn("[emailSourcing] Failed to index sourced resume:", err instanceof Error ? err.message : err);
  });

  return { candidateId: profile.id, fileName, isExistingCandidate: false };
}

export async function categorizeEmail(
  subject: string,
  bodyText: string,
  organizationId?: string | null,
): Promise<"Candidate Application" | "Interview Follow-up" | "Other"> {
  const combined = `${subject} ${bodyText}`.toLowerCase();
  if (/\b(interview|schedule|slot|reschedule|availability|offer)\b/.test(combined)) {
    return "Interview Follow-up";
  }
  if (/\b(resume|cv|applying|application|job|position|role|candidate)\b/.test(combined)) {
    return "Candidate Application";
  }

  const settings = await getEffectiveAISettings(organizationId);
  const ai = await callAIProvider(
    `Categorize this recruiting email into one of: "Candidate Application", "Interview Follow-up", "Other". Subject: ${subject}\nBody: ${bodyText.slice(0, 600)}`,
    "Reply with only the exact category name.",
    settings,
  );
  const text = ai?.text || "";
  if (text.includes("Candidate Application")) return "Candidate Application";
  if (text.includes("Interview Follow-up")) return "Interview Follow-up";
  return "Other";
}

interface ImapSyncResult {
  syncedCount: number;
  skippedCount: number;
  processedCount: number;
  duplicateCount: number;
  failedCount: number;
  error?: string;
}

async function runImapSync(
  organizationId: string | null | undefined,
  options: { ingestAttachments: boolean; logIngestion: boolean },
): Promise<ImapSyncResult> {
  const settings = await getEffectiveAISettings(organizationId);
  if (!settings.imapHost || !settings.imapUser || !settings.imapPass) {
    return {
      syncedCount: 0,
      skippedCount: 0,
      processedCount: 0,
      duplicateCount: 0,
      failedCount: 0,
      error: "IMAP host, user, and password must be configured in AI/Email Settings first.",
    };
  }

  let safeHost: string;
  try {
    safeHost = await assertSafeHostnameResolved(settings.imapHost, "IMAP host");
  } catch (err) {
    return {
      syncedCount: 0,
      skippedCount: 0,
      processedCount: 0,
      duplicateCount: 0,
      failedCount: 0,
      error: err instanceof Error ? err.message : "IMAP host failed safety validation.",
    };
  }

  const client = new ImapFlow({
    host: safeHost,
    port: settings.imapPort || 993,
    secure: settings.imapPort === 993,
    auth: { user: settings.imapUser, pass: settings.imapPass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    logger: false,
  });
  client.on("error", (err) => {
    console.error("[emailSourcing] IMAP client error:", err);
  });

  let syncedCount = 0;
  let skippedCount = 0;
  let processedCount = 0;
  let duplicateCount = 0;
  let failedCount = 0;

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      const uids = await client.search({ seen: false }, { uid: true });
      const recent = Array.isArray(uids) ? uids.slice(-15) : [];
      for (const uid of recent) {
        try {
          const meta = await client.fetchOne(uid, { size: true }, { uid: true });
          const MAX_IMAP_MSG_BYTES = 10 * 1024 * 1024;
          if (!meta || typeof meta === "boolean" || (typeof meta.size === "number" && meta.size > MAX_IMAP_MSG_BYTES)) {
            skippedCount += 1;
            await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true }).catch((err) => {
              console.warn("[emailSourcing] Failed to mark email as seen:", err instanceof Error ? err.message : err);
            });
            continue;
          }
          const msg = await client.fetchOne(uid, { source: true }, { uid: true });
          if (!msg || typeof msg === "boolean" || !msg.source) continue;
          const parsed = await simpleParser(msg.source);
          const messageId = parsed.messageId || `imap-${settings.imapUser}-${uid}`;
          const subject = parsed.subject || "(No subject)";
          const fromEmail = parsed.from?.value?.[0]?.address || "unknown@sender";
          const fromName = parsed.from?.value?.[0]?.name || "";

          const exists = await prisma.sourcedEmail.findFirst({
            where: {
              messageId,
              organizationId: organizationId ?? null,
            },
          });
          if (exists) {
            skippedCount += 1;
            duplicateCount += 1;
            if (options.logIngestion) {
              await prisma.ingestionLog.create({
                data: {
                  organizationId: organizationId ?? null,
                  source: "IMAP",
                  fileName: subject.slice(0, 180),
                  candidateId: exists.candidateId ?? null,
                  status: "DUPLICATE",
                  message: `Duplicate messageId from ${fromEmail}: ${subject.slice(0, 120)}`,
                },
              });
            }
            await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true }).catch((err) => {
              console.warn("[emailSourcing] Failed to mark email as seen:", err instanceof Error ? err.message : err);
            });
            continue;
          }

          const bodyText = parsed.text || "";
          const category = await categorizeEmail(subject, bodyText, organizationId);

          let candidateId: string | null = null;
          let ingestedFileName: string | null = subject.slice(0, 180);
          let logStatus: "PROCESSED" | "DUPLICATE" = "PROCESSED";
          let logMessage = `Categorized as ${category} from ${fromEmail}`;

          if (options.ingestAttachments && Array.isArray(parsed.attachments)) {
            const resumeAttachment = parsed.attachments.find(isResumeAttachment);
            if (resumeAttachment) {
              const ingested = await processResumeAttachment({
                attachment: resumeAttachment,
                fromEmail,
                fromName,
                organizationId,
                settings,
              });
              if (ingested) {
                candidateId = ingested.candidateId;
                ingestedFileName = ingested.fileName.slice(0, 180);
                if (ingested.isExistingCandidate) {
                  logStatus = "DUPLICATE";
                  duplicateCount += 1;
                  logMessage = `Updated existing candidate profile from ${fromEmail} (${ingested.fileName})`;
                } else {
                  processedCount += 1;
                  logMessage = `Created candidate profile from ${fromEmail} (${ingested.fileName})`;
                }
              } else {
                processedCount += 1;
              }
            } else {
              processedCount += 1;
            }
          } else {
            processedCount += 1;
          }

          const bodySnippet = bodyText.replace(/\r\n/g, "\n").trim().slice(0, 2000);
          if (!candidateId) {
            const recentThreads = await prisma.sourcedEmail.findMany({
              where: { organizationId: organizationId ?? null },
              orderBy: { receivedAt: "desc" },
              take: 200,
              select: {
                messageId: true,
                subject: true,
                candidateId: true,
                fromEmail: true,
              },
            });
            const threadMatch = matchInboundEmailThread(
              {
                inReplyTo: parsed.inReplyTo,
                references: parsed.references,
                subject,
                fromEmail,
              },
              recentThreads,
            );
            if (threadMatch.matched?.candidateId) {
              candidateId = threadMatch.matched.candidateId;
              logMessage = `${logMessage} (threaded via ${threadMatch.matchedBy})`;
            }
          }
          await prisma.sourcedEmail.create({
            data: {
              organizationId: organizationId ?? null,
              messageId,
              fromEmail,
              subject: subject.slice(0, 240),
              bodySnippet,
              category,
              candidateId,
              receivedAt: parsed.date || new Date(),
            },
          });
          await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true }).catch((err) => {
              console.warn("[emailSourcing] Failed to mark email as seen:", err instanceof Error ? err.message : err);
            });

          if (options.logIngestion) {
            await prisma.ingestionLog.create({
              data: {
                organizationId: organizationId ?? null,
                source: "IMAP",
                fileName: ingestedFileName,
                candidateId,
                status: logStatus,
                message: logMessage.slice(0, 500),
              },
            });
          }

          syncedCount += 1;
        } catch (msgErr) {
          failedCount += 1;
          if (options.logIngestion) {
            await prisma.ingestionLog
              .create({
                data: {
                  organizationId: organizationId ?? null,
                  source: "IMAP",
                  fileName: `imap-uid-${uid}`,
                  status: "FAILED",
                  message:
                    msgErr instanceof Error
                      ? msgErr.message.slice(0, 500)
                      : "Failed to process IMAP message",
                },
              })
              .catch((logErr) => {
                console.warn("[emailSourcing] Failed to record IMAP failure log:", logErr instanceof Error ? logErr.message : logErr);
              });
          }
        }
      }
    } finally {
      lock.release();
    }
    return {
      syncedCount,
      skippedCount,
      processedCount,
      duplicateCount,
      failedCount,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "IMAP connection failed";
    if (options.logIngestion) {
      await prisma.ingestionLog
        .create({
          data: {
            organizationId: organizationId ?? null,
            source: "IMAP",
            status: "FAILED",
            message: errorMessage.slice(0, 500),
          },
        })
        .catch((logErr) => {
          console.warn("[emailSourcing] Failed to record IMAP connection failure log:", logErr instanceof Error ? logErr.message : logErr);
        });
    }
    return {
      syncedCount,
      skippedCount,
      processedCount,
      duplicateCount,
      failedCount: failedCount + 1,
      error: errorMessage,
    };
  } finally {
    await client.logout().catch((err) => {
      console.warn("[emailSourcing] IMAP logout failed:", err instanceof Error ? err.message : err);
    });
  }
}

export async function syncImapInbox(organizationId?: string | null): Promise<{
  syncedCount: number;
  skippedCount: number;
  error?: string;
}> {
  const result = await runImapSync(organizationId, {
    ingestAttachments: false,
    logIngestion: false,
  });
  return {
    syncedCount: result.syncedCount,
    skippedCount: result.skippedCount,
    ...(result.error ? { error: result.error } : {}),
  };
}

export async function syncAndIngestEmails(
  organizationId?: string | null,
): Promise<ImapSyncResult> {
  return runImapSync(organizationId, {
    ingestAttachments: true,
    logIngestion: true,
  });
}
