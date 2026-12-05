import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ImapFlow } from "imapflow";
import { simpleParser, type Attachment } from "mailparser";
import prisma from "../lib/prisma";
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
    await fs.promises.unlink(tmpPath).catch(() => undefined);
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
    const profile = existingUser.candidateProfile;
    const mergedSkills = Array.from(
      new Set([...(profile.skills || []), ...(parsedResume.skills || [])]),
    ).slice(0, 35);

    await prisma.candidateProfile.update({
      where: { id: profile.id },
      data: {
        headline: parsedResume.headline || profile.headline,
        summary: parsedResume.summary || profile.summary,
        skills: mergedSkills,
        resumeText: cleanText.slice(0, 20000),
        ...(parsedResume.experience.length > 0
          ? { experienceJson: parsedResume.experience }
          : {}),
      },
    });

    const resume = await prisma.resumeVersion.create({
      data: {
        candidateId: profile.id,
        title: fileName.slice(0, 120),
        fileName: fileName.slice(0, 180),
        fileSize: `${Math.max(1, Math.round(attachment.content.length / 1024))} KB`,
        primarySkills: parsedResume.skills,
        extractedText: cleanText.slice(0, 20000),
        atsScore: parsedResume.atsScore || null,
      },
    });

    await indexCandidateResume({
      candidateId: profile.id,
      resumeId: resume.id,
      text: cleanText,
      skills: mergedSkills,
      headline: parsedResume.headline || profile.headline,
      organizationId,
    }).catch(() => undefined);

    return { candidateId: profile.id, fileName, isExistingCandidate: true };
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
  }).catch(() => undefined);

  return { candidateId: profile.id, fileName, isExistingCandidate: false };
}

export async function categorizeEmail(
  subject: string,
  bodyText: string,
  organizationId?: string | null,
): Promise<"Candidate Application" | "Interview Follow-up" | "Other"> {
  const combined = `${subject} ${bodyText}`.toLowerCase();
  if (/resume|cv|applying|application|job|position|role|candidate/.test(combined)) {
    return "Candidate Application";
  }
  if (/interview|schedule|slot|reschedule|availability|offer/.test(combined)) {
    return "Interview Follow-up";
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

  const client = new ImapFlow({
    host: settings.imapHost,
    port: settings.imapPort || 993,
    secure: settings.imapPort === 993,
    auth: { user: settings.imapUser, pass: settings.imapPass },
    logger: false,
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
          const msg = await client.fetchOne(uid, { source: true }, { uid: true });
          if (!msg || typeof msg === "boolean" || !msg.source) continue;
          const parsed = await simpleParser(msg.source);
          const messageId = parsed.messageId || `imap-${settings.imapUser}-${uid}`;
          const subject = parsed.subject || "(No subject)";
          const fromEmail = parsed.from?.value?.[0]?.address || "unknown@sender";
          const fromName = parsed.from?.value?.[0]?.name || "";

          const exists = await prisma.sourcedEmail.findUnique({ where: { messageId } });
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

          await prisma.sourcedEmail.create({
            data: {
              organizationId: organizationId ?? null,
              messageId,
              fromEmail,
              subject: subject.slice(0, 240),
              category,
              candidateId,
              receivedAt: parsed.date || new Date(),
            },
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
              .catch(() => undefined);
          }
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();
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
        .catch(() => undefined);
    }
    return {
      syncedCount,
      skippedCount,
      processedCount,
      duplicateCount,
      failedCount: failedCount + 1,
      error: errorMessage,
    };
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
