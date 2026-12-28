import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaRead?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

const readReplicaUrl = process.env.DATABASE_READ_URL?.trim();

/**
 * Dedicated read-replica Prisma client for heavy search hydration and analytics.
 * Automatically falls back to the primary client when DATABASE_READ_URL is unset
 * or points to the same URL as DATABASE_URL.
 */
export const prismaRead: PrismaClient =
  readReplicaUrl && readReplicaUrl !== process.env.DATABASE_URL?.trim()
    ? (globalForPrisma.prismaRead ??
      new PrismaClient({
        datasources: { db: { url: readReplicaUrl } },
        log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
      }))
    : prisma;

export const isReadReplicaConfigured = Boolean(
  readReplicaUrl && readReplicaUrl !== process.env.DATABASE_URL?.trim(),
);

export async function getReadReplicaStatus(): Promise<{
  configured: boolean;
  healthy: boolean;
  latencyMs: number | null;
  mode: "dedicated-replica" | "primary-fallback";
  error?: string;
}> {
  const start = Date.now();
  let timer: NodeJS.Timeout | null = null;
  try {
    await Promise.race([
      prismaRead.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Read replica health probe timed out")), 3000);
        timer.unref?.();
      }),
    ]);
    return {
      configured: isReadReplicaConfigured,
      healthy: true,
      latencyMs: Date.now() - start,
      mode: isReadReplicaConfigured ? "dedicated-replica" : "primary-fallback",
    };
  } catch (err) {
    return {
      configured: isReadReplicaConfigured,
      healthy: false,
      latencyMs: Date.now() - start,
      mode: isReadReplicaConfigured ? "dedicated-replica" : "primary-fallback",
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  if (isReadReplicaConfigured) {
    globalForPrisma.prismaRead = prismaRead;
  }
}

export default prisma;
