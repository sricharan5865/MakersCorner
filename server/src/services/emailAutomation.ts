import nodemailer from "nodemailer";
import type { EmailTemplate } from "@prisma/client";
import prisma from "../lib/prisma";
import { assertSafeHostnameResolved } from "../lib/urlSafety";
import { getEffectiveAISettings } from "./aiProvider";

export type LifecycleTemplateKey =
  | "applicationReceived"
  | "shortlist"
  | "interview"
  | "offer"
  | "reject";

export interface TemplateVariables {
  candidateName?: string | null;
  jobTitle?: string | null;
  companyName?: string | null;
  trackingId?: string | null;
  [key: string]: string | null | undefined;
}

export interface EmailSendResult {
  ok: boolean;
  messageId?: string;
  logId?: string;
  error?: string;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

interface DefaultTemplateSeed {
  key: LifecycleTemplateKey;
  name: string;
  subject: string;
  body: string;
}

export const DEFAULT_EMAIL_TEMPLATES: DefaultTemplateSeed[] = [
  {
    key: "applicationReceived",
    name: "Application Received",
    subject: "Application Received for {{jobTitle}} at {{companyName}} ({{trackingId}})",
    body: [
      "Hi {{candidateName}},",
      "",
      "Thank you for applying for the {{jobTitle}} position at {{companyName}}.",
      "Your application has been received and assigned tracking ID: {{trackingId}}.",
      "",
      "Our recruiting team will review your profile and update you on the next steps.",
      "",
      "Best regards,",
      "{{companyName}} Talent Team",
    ].join("\n"),
  },
  {
    key: "shortlist",
    name: "Candidate Shortlisted",
    subject: "Update on Your {{jobTitle}} Application at {{companyName}}",
    body: [
      "Hi {{candidateName}},",
      "",
      "Great news! Your application ({{trackingId}}) for {{jobTitle}} at {{companyName}} has been shortlisted by our hiring team.",
      "",
      "We will reach out shortly with details for the next stage of the interview process.",
      "",
      "Best regards,",
      "{{companyName}} Talent Team",
    ].join("\n"),
  },
  {
    key: "interview",
    name: "Interview Invitation",
    subject: "Interview Invitation: {{jobTitle}} at {{companyName}}",
    body: [
      "Hi {{candidateName}},",
      "",
      "We would like to invite you to an interview for the {{jobTitle}} role at {{companyName}} (Application Ref: {{trackingId}}).",
      "",
      "Please check your candidate portal or reply to this email to confirm your availability.",
      "",
      "Best regards,",
      "{{companyName}} Talent Team",
    ].join("\n"),
  },
  {
    key: "offer",
    name: "Offer Letter",
    subject: "Job Offer: {{jobTitle}} at {{companyName}}",
    body: [
      "Dear {{candidateName}},",
      "",
      "Congratulations! We are thrilled to extend an offer for the {{jobTitle}} position at {{companyName}} (Ref: {{trackingId}}).",
      "",
      "Please find your offer details attached. Let us know if you have any questions.",
      "",
      "Welcome aboard,",
      "{{companyName}} Talent Team",
    ].join("\n"),
  },
  {
    key: "reject",
    name: "Application Update",
    subject: "Update Regarding {{jobTitle}} at {{companyName}}",
    body: [
      "Hi {{candidateName}},",
      "",
      "Thank you for your interest in the {{jobTitle}} position at {{companyName}} (Ref: {{trackingId}}).",
      "",
      "After careful consideration, we have decided to move forward with other candidates whose experience more closely matches our current needs. We appreciate your time and encourage you to apply for future openings.",
      "",
      "Best wishes,",
      "{{companyName}} Talent Team",
    ].join("\n"),
  },
];

interface ResolvedSmtpConfig {
  configured: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  error?: string;
}

async function resolveSmtpConfig(organizationId?: string | null): Promise<ResolvedSmtpConfig> {
  const effective = await getEffectiveAISettings(organizationId);
  const host = effective.smtpHost.trim();
  const port = effective.smtpPort || 587;
  const user = effective.smtpUser.trim();
  const pass = effective.smtpPass.trim();
  const from = effective.smtpFrom.trim() || user;
  const secure = effective.smtpSecure;

  if (!host || !user || !pass) {
    const missing: string[] = [];
    if (!host) missing.push("SMTP Host");
    if (!user) missing.push("SMTP User");
    if (!pass) missing.push("SMTP Password");
    return {
      configured: false,
      host,
      port,
      secure,
      user,
      pass,
      from,
      error: `Outgoing mail (SMTP) is not connected for this organization (missing ${missing.join(", ")}). Configure it in Employer Settings.`,
    };
  }

  return {
    configured: true,
    host,
    port,
    secure,
    user,
    pass,
    from,
  };
}

export async function testSmtpConnection(organizationId?: string | null): Promise<{
  ok: boolean;
  host?: string;
  user?: string;
  error?: string;
}> {
  const smtp = await resolveSmtpConfig(organizationId);
  if (!smtp.configured) {
    return { ok: false, error: smtp.error };
  }
  try {
    const safeHost = await assertSafeHostnameResolved(smtp.host, "SMTP host");
    const transporter = nodemailer.createTransport({
      host: safeHost,
      port: smtp.port,
      secure: smtp.secure,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      auth: { user: smtp.user, pass: smtp.pass },
    });
    try {
      await transporter.verify();
    } finally {
      transporter.close();
    }
    return { ok: true, host: smtp.host, user: smtp.user };
  } catch (err) {
    return {
      ok: false,
      host: smtp.host,
      user: smtp.user,
      error: err instanceof Error ? err.message : "SMTP connection verification failed",
    };
  }
}

export function interpolateTemplate(
  templateText: string,
  variables: TemplateVariables = {},
): string {
  const normalized: Record<string, string> = {
    candidateName: variables.candidateName?.trim() || "Candidate",
    jobTitle: variables.jobTitle?.trim() || "the position",
    companyName: variables.companyName?.trim() || "our team",
    trackingId: variables.trackingId?.trim() || "N/A",
  };

  for (const [key, val] of Object.entries(variables)) {
    if (val !== undefined && val !== null && !Object.hasOwn(normalized, key)) {
      normalized[key] = String(val);
    }
  }

  return templateText.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    return Object.hasOwn(normalized, key) ? normalized[key] : "";
  });
}

export async function getOrgEmailTemplates(
  organizationId: string,
): Promise<EmailTemplate[]> {
  const existing = await prisma.emailTemplate.findMany({
    where: { organizationId },
    orderBy: { key: "asc" },
    take: 200,
  });

  // Backfill any missing default. Seeding only when the org had zero templates
  // meant creating one custom template permanently removed offer/shortlist.
  const missing = DEFAULT_EMAIL_TEMPLATES.filter(
    (tpl) => !existing.some((row) => row.key === tpl.key),
  );
  if (missing.length > 0) {
    await prisma.emailTemplate.createMany({
      data: missing.map((tpl) => ({
        organizationId,
        key: tpl.key,
        name: tpl.name,
        subject: tpl.subject,
        body: tpl.body,
        isActive: true,
      })),
      skipDuplicates: true,
    });

    return prisma.emailTemplate.findMany({
      where: { organizationId },
      orderBy: { key: "asc" },
      take: 200,
    });
  }

  return existing;
}

async function deliverAndLogEmail(params: {
  organizationId?: string | null;
  candidateId?: string | null;
  toEmail: string;
  subject: string;
  body: string;
  templateKey?: string | null;
  attachments?: EmailAttachment[];
}): Promise<EmailSendResult> {
  const smtp = await resolveSmtpConfig(params.organizationId);

  if (!smtp.configured) {
    const log = await prisma.emailLog.create({
      data: {
        organizationId: params.organizationId ?? null,
        candidateId: params.candidateId ?? null,
        toEmail: params.toEmail,
        subject: params.subject,
        templateKey: params.templateKey ?? null,
        status: "FAILED",
        error: smtp.error || "SMTP is not configured",
      },
    });
    return {
      ok: false,
      logId: log.id,
      error: smtp.error || "SMTP is not configured",
    };
  }

  try {
    const safeHost = await assertSafeHostnameResolved(smtp.host, "SMTP host");
    const transporter = nodemailer.createTransport({
      host: safeHost,
      port: smtp.port,
      secure: smtp.secure,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      auth: {
        user: smtp.user,
        pass: smtp.pass,
      },
    });

    let info;
    const safeSubject = String(params.subject || "").replace(/[\r\n]+/g, " ").trim();
    try {
      info = await transporter.sendMail({
        from: smtp.from,
        to: params.toEmail,
        subject: safeSubject,
        text: params.body,
        attachments: params.attachments?.map((att) => ({
          filename: att.filename,
          content: att.content,
          contentType: att.contentType,
        })),
      });
    } finally {
      transporter.close();
    }

    const log = await prisma.emailLog.create({
      data: {
        organizationId: params.organizationId ?? null,
        candidateId: params.candidateId ?? null,
        toEmail: params.toEmail,
        subject: safeSubject,
        templateKey: params.templateKey ?? null,
        status: "SENT",
        error: null,
      },
    });

    return {
      ok: true,
      messageId: info.messageId,
      logId: log.id,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const log = await prisma.emailLog.create({
      data: {
        organizationId: params.organizationId ?? null,
        candidateId: params.candidateId ?? null,
        toEmail: params.toEmail,
        subject: params.subject,
        templateKey: params.templateKey ?? null,
        status: "FAILED",
        error: errorMessage,
      },
    });

    return {
      ok: false,
      logId: log.id,
      error: errorMessage,
    };
  }
}

export async function sendDirectEmail(params: {
  organizationId?: string | null;
  candidateId?: string | null;
  toEmail: string;
  subject: string;
  body: string;
  templateKey?: string | null;
  attachments?: EmailAttachment[];
}): Promise<EmailSendResult> {
  return deliverAndLogEmail(params);
}

export async function sendTemplatedEmail(params: {
  organizationId: string;
  toEmail: string;
  templateKey: string;
  candidateId?: string | null;
  variables?: TemplateVariables;
  subjectOverride?: string;
  bodyOverride?: string;
  attachments?: EmailAttachment[];
}): Promise<EmailSendResult> {
  const templates = await getOrgEmailTemplates(params.organizationId);
  const template = templates.find((t) => t.key === params.templateKey);

  if (!template && (!params.subjectOverride?.trim() || !params.bodyOverride?.trim())) {
    const error = `Email template "${params.templateKey}" not found`;
    const log = await prisma.emailLog.create({
      data: {
        organizationId: params.organizationId,
        candidateId: params.candidateId ?? null,
        toEmail: params.toEmail,
        subject: params.subjectOverride?.trim() || `[Missing template: ${params.templateKey}]`,
        templateKey: params.templateKey,
        status: "FAILED",
        error,
      },
    });
    return { ok: false, logId: log.id, error };
  }

  if (template && !template.isActive && !params.subjectOverride && !params.bodyOverride) {
    const error = `Email template "${params.templateKey}" is disabled`;
    const log = await prisma.emailLog.create({
      data: {
        organizationId: params.organizationId,
        candidateId: params.candidateId ?? null,
        toEmail: params.toEmail,
        subject: template.subject,
        templateKey: params.templateKey,
        status: "FAILED",
        error,
      },
    });
    return { ok: false, logId: log.id, error };
  }

  const rawSubject = params.subjectOverride?.trim() || template?.subject || "";
  const rawBody = params.bodyOverride?.trim() || template?.body || "";

  const subject = interpolateTemplate(rawSubject, params.variables);
  const body = interpolateTemplate(rawBody, params.variables);

  return deliverAndLogEmail({
    organizationId: params.organizationId,
    candidateId: params.candidateId ?? null,
    toEmail: params.toEmail,
    subject,
    body,
    templateKey: params.templateKey,
    attachments: params.attachments,
  });
}
