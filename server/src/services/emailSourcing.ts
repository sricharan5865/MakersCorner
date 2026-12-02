import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import prisma from "../lib/prisma";
import { callAIProvider, getEffectiveAISettings } from "./aiProvider";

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

export async function syncImapInbox(organizationId?: string | null): Promise<{
  syncedCount: number;
  skippedCount: number;
  error?: string;
}> {
  const settings = await getEffectiveAISettings(organizationId);
  if (!settings.imapHost || !settings.imapUser || !settings.imapPass) {
    return {
      syncedCount: 0,
      skippedCount: 0,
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

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      const uids = await client.search({ seen: false }, { uid: true });
      const recent = Array.isArray(uids) ? uids.slice(-15) : [];
      for (const uid of recent) {
        const msg = await client.fetchOne(uid, { source: true }, { uid: true });
        if (!msg || typeof msg === "boolean" || !msg.source) continue;
        const parsed = await simpleParser(msg.source);
        const messageId = parsed.messageId || `imap-${settings.imapUser}-${uid}`;
        const exists = await prisma.sourcedEmail.findUnique({ where: { messageId } });
        if (exists) {
          skippedCount += 1;
          continue;
        }
        const subject = parsed.subject || "(No subject)";
        const fromEmail = parsed.from?.value?.[0]?.address || "unknown@sender";
        const bodyText = parsed.text || "";
        const category = await categorizeEmail(subject, bodyText, organizationId);

        await prisma.sourcedEmail.create({
          data: {
            organizationId: organizationId ?? null,
            messageId,
            fromEmail,
            subject: subject.slice(0, 240),
            category,
            receivedAt: parsed.date || new Date(),
          },
        });
        syncedCount += 1;
      }
    } finally {
      lock.release();
    }
    await client.logout();
    return { syncedCount, skippedCount };
  } catch (err) {
    return {
      syncedCount,
      skippedCount,
      error: err instanceof Error ? err.message : "IMAP connection failed",
    };
  }
}
