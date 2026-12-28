import crypto from "node:crypto";
import { prisma } from "./prisma";

export interface FlagContext {
  organizationId?: string | null;
  role?: string | null;
  userId?: string | null;
  bucketBy?: "user" | "org";
}

/**
 * Evaluates a server-side FeatureFlag against enabled state, orgIds, roles,
 * and deterministic percentage rollout (S-003).
 */
export async function evaluateFeatureFlag(
  key: string,
  context: FlagContext = {},
  defaultValue = false
): Promise<boolean> {
  try {
    const flag = await prisma.featureFlag.findUnique({ where: { key } });
    if (!flag) return defaultValue;
    if (!flag.enabled) return false;

    if (flag.orgIds.length > 0 && (!context.organizationId || !flag.orgIds.includes(context.organizationId))) {
      return false;
    }
    if (flag.roles.length > 0 && (!context.role || !flag.roles.includes(context.role))) {
      return false;
    }

    const pct = Math.max(0, Math.min(100, flag.rolloutPercent));
    if (pct >= 100) return true;
    if (pct <= 0) return false;

    // S-017: Default to bucketing by user when userId is present so partial rollouts split users,
    // falling back to organizationId when userId is absent or bucketBy === "org".
    const bucketMode = context.bucketBy ?? (context.userId ? "user" : "org");
    const bucketEntity =
      bucketMode === "org"
        ? (context.organizationId ?? context.userId ?? "global")
        : (context.userId ?? context.organizationId ?? "global");
    const bucketSeed = `${key}:${bucketEntity}`;
    const digest = crypto.createHash("sha256").update(bucketSeed).digest();
    const bucket = digest.readUInt16BE(0) % 100;
    return bucket < pct;
  } catch (err) {
    console.warn("[feature-flags] failed to evaluate", key, err);
    return defaultValue;
  }
}
