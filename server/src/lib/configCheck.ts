/**
 * Boot-time environment and configuration validator (IMP-110).
 * Fails fast in production when critical secrets or URLs are missing or unsafe.
 */

export interface ConfigCheckResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const WEAK_SECRETS = new Set([
  "secret",
  "changeme",
  "dev-secret",
  "talent-network-dev-jwt-secret",
  "your-secret-key",
]);

export function validateServerConfig(env: NodeJS.ProcessEnv = process.env): ConfigCheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const isProd = env.NODE_ENV === "production";

  if (!env.DATABASE_URL || !/^postgres(ql)?:\/\//i.test(env.DATABASE_URL)) {
    errors.push("DATABASE_URL must be set to a valid postgresql:// connection string.");
  }

  const jwtSecret = env.JWT_SECRET?.trim() ?? "";
  if (isProd) {
    if (jwtSecret.length < 32) {
      errors.push("JWT_SECRET must be at least 32 characters in production.");
    } else if (WEAK_SECRETS.has(jwtSecret.toLowerCase())) {
      errors.push("JWT_SECRET uses a known weak default value.");
    }

    const encKey = env.SECRET_ENCRYPTION_KEY?.trim() ?? "";
    if (encKey.length < 32) {
      errors.push("SECRET_ENCRYPTION_KEY must be at least 32 characters in production.");
    }

    const origin = env.CLIENT_ORIGIN?.trim() ?? "";
    if (!origin || !/^https:\/\//i.test(origin.split(",")[0].trim())) {
      warnings.push("CLIENT_ORIGIN should be configured with https:// origin(s) in production.");
    }
  } else {
    if (!jwtSecret) {
      warnings.push("JWT_SECRET is not set (using development fallback).");
    }
    if (!env.SECRET_ENCRYPTION_KEY) {
      warnings.push("SECRET_ENCRYPTION_KEY is not set (secret encryption uses derived dev key).");
    }
  }

  if (env.PORT !== undefined && (!Number.isInteger(Number(env.PORT)) || Number(env.PORT) <= 0 || Number(env.PORT) > 65535)) {
    errors.push("PORT must be a valid TCP port number (1-65535).");
  }

  return { ok: errors.length === 0, errors, warnings };
}
