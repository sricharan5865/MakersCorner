/**
 * Secret rotation metadata inspector (IMP3-103).
 * Never exposes secret values — returns configuration presence, length tier, and rotation guidance only.
 */

export interface SecretMetadataEntry {
  name: string;
  source: "env" | "database";
  configured: boolean;
  strengthTier: "strong" | "adequate" | "weak" | "missing";
  recommendedMaxAgeDays: number;
  notes: string;
}

function classifySecretLength(val: string | undefined): SecretMetadataEntry["strengthTier"] {
  if (!val || !val.trim()) return "missing";
  const len = val.trim().length;
  if (len >= 48) return "strong";
  if (len >= 32) return "adequate";
  return "weak";
}

export function inspectEnvSecrets(env: NodeJS.ProcessEnv = process.env): SecretMetadataEntry[] {
  const rawDbUrl = env.DATABASE_URL?.trim();
  let dbStrength: SecretMetadataEntry["strengthTier"] = "missing";
  if (rawDbUrl) {
    try {
      const parsed = new URL(rawDbUrl);
      dbStrength = classifySecretLength(parsed.password || undefined);
    } catch {
      dbStrength = "weak";
    }
  }

  return [
    {
      name: "JWT_SECRET",
      source: "env",
      configured: Boolean(env.JWT_SECRET?.trim()),
      strengthTier: classifySecretLength(env.JWT_SECRET),
      recommendedMaxAgeDays: 90,
      notes: "Rotate every 90 days; bump user tokenVersion or use key ring on rotation.",
    },
    {
      name: "SECRET_ENCRYPTION_KEY",
      source: "env",
      configured: Boolean(env.SECRET_ENCRYPTION_KEY?.trim()),
      strengthTier: classifySecretLength(env.SECRET_ENCRYPTION_KEY),
      recommendedMaxAgeDays: 180,
      notes: "Used to encrypt stored SMTP/API/webhook secrets and MFA TOTP seeds.",
    },
    {
      name: "WHATSAPP_APP_SECRET",
      source: "env",
      configured: Boolean(env.WHATSAPP_APP_SECRET?.trim()),
      strengthTier: classifySecretLength(env.WHATSAPP_APP_SECRET),
      recommendedMaxAgeDays: 180,
      notes: "Verifies X-Hub-Signature-256 on inbound Meta WhatsApp webhooks.",
    },
    {
      name: "DATABASE_URL",
      source: "env",
      configured: Boolean(rawDbUrl),
      strengthTier: dbStrength,
      recommendedMaxAgeDays: 180,
      notes: "Primary PostgreSQL connection credential.",
    },
  ];
}
