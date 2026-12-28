import crypto from "crypto";
import prisma from "../lib/prisma";
import { decryptSecret } from "../lib/secrets";

export const WHATSAPP_STAGES = [
  "New",
  "Qualified",
  "Engaged",
  "Interview",
  "Converted",
  "Opted Out",
] as const;

export function normalizeWhatsAppPhone(
  raw: string,
  defaultCountryCode = (process.env.DEFAULT_COUNTRY_CODE || "91").replace(/\D/g, ""),
): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  if (trimmed.startsWith("+") || trimmed.startsWith("00")) {
    return trimmed.startsWith("00") ? digits.slice(2) : digits;
  }
  if (digits.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode}${digits}`;
  }
  return digits;
}

export async function ensureDefaultWhatsAppTemplates(organizationId: string): Promise<void> {
  const count = await prisma.whatsAppTemplate.count({ where: { organizationId } });
  if (count > 0) return;

  await prisma.whatsAppTemplate.createMany({
    data: [
      {
        organizationId,
        name: "interview_invite",
        category: "UTILITY",
        language: "en",
        bodyText:
          "Hi {{name}}, thank you for connecting with us! We'd love to schedule your next conversation. Please reply with your preferred time slot.",
        status: "APPROVED",
      },
      {
        organizationId,
        name: "application_update",
        category: "UTILITY",
        language: "en",
        bodyText:
          "Hi {{name}}, your profile has been shortlisted by our hiring team. Reply YES if you're available for a quick 15-minute intro call.",
        status: "APPROVED",
      },
      {
        organizationId,
        name: "offer_released",
        category: "UTILITY",
        language: "en",
        bodyText:
          "Congratulations {{name}}! We have released your formal offer letter. Please check your portal or reply here if you have any questions.",
        status: "APPROVED",
      },
    ],
    skipDuplicates: true,
  });
}

export interface SendWhatsAppParams {
  organizationId: string;
  toPhone: string;
  messageType: "TEXT" | "TEMPLATE";
  body: string;
  templateName?: string;
  templateLanguage?: string;
}

export interface SendWhatsAppResult {
  ok: boolean;
  mode: "MOCK" | "CLOUD_API";
  status: "SENT" | "DELIVERED" | "FAILED";
  waMessageId: string | null;
  error?: string;
}

export async function sendWhatsAppMessage(
  params: SendWhatsAppParams,
): Promise<SendWhatsAppResult> {
  const normalized = normalizeWhatsAppPhone(params.toPhone);
  if (!normalized || normalized.length < 8) {
    return {
      ok: false,
      mode: "MOCK",
      status: "FAILED",
      waMessageId: null,
      error: "Invalid recipient phone number",
    };
  }

  const config = await prisma.whatsAppConfig.findUnique({
    where: { organizationId: params.organizationId },
  });

  const accessToken = config?.accessToken ? decryptSecret(config.accessToken) : "";
  const phoneNumberId = config?.phoneNumberId?.trim() ?? "";

  if (config?.mode === "CLOUD_API") {
    if (!phoneNumberId || !accessToken) {
      return {
        ok: false,
        mode: "CLOUD_API",
        status: "FAILED",
        waMessageId: null,
        error:
          "WhatsApp Cloud API mode is enabled, but Phone Number ID or Access Token is missing or could not be decrypted.",
      };
    }
    try {
      const payload =
        params.messageType === "TEMPLATE" && params.templateName
          ? {
              messaging_product: "whatsapp",
              to: normalized,
              type: "template",
              template: {
                name: params.templateName,
                language: { code: params.templateLanguage || "en" },
              },
            }
          : {
              messaging_product: "whatsapp",
              recipient_type: "individual",
              to: normalized,
              type: "text",
              text: { preview_url: false, body: params.body },
            };

      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10_000),
        },
      );

      const json = (await res.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };

      if (!res.ok) {
        return {
          ok: false,
          mode: "CLOUD_API",
          status: "FAILED",
          waMessageId: null,
          error: json.error?.message || `Meta Cloud API error (HTTP ${res.status})`,
        };
      }

      return {
        ok: true,
        mode: "CLOUD_API",
        status: "SENT",
        waMessageId: json.messages?.[0]?.id ?? null,
      };
    } catch (err) {
      return {
        ok: false,
        mode: "CLOUD_API",
        status: "FAILED",
        waMessageId: null,
        error: err instanceof Error ? err.message : "Failed to reach Meta Cloud API",
      };
    }
  }

  return {
    ok: true,
    mode: "MOCK",
    status: "DELIVERED",
    waMessageId: `wamid.mock_${crypto.randomUUID()}`,
  };
}
