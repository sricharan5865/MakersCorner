import type { Request, RequestHandler, Response, NextFunction } from "express";
import prisma from "../lib/prisma";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
  maxEntries?: number;
  skipSuccessfulRequests?: boolean;
  /** When true, refuse new keys once full with unexpired entries instead of evicting them. */
  protectUnexpired?: boolean;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

interface RateLimitBucketRow {
  count: number | bigint;
  resetAt: Date | string;
}

function shouldUseMemoryStore(): boolean {
  return process.env.NODE_ENV === "test" || process.env.RATE_LIMIT_STORE === "memory";
}

export function getClientIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || "unknown";
  if (raw.startsWith("::ffff:")) {
    return raw.slice(7);
  }
  return raw;
}

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const windowMs = Math.max(1, options.windowMs);
  const max = Math.max(0, options.max);
  const message =
    options.message ?? "Too many requests. Please try again later.";
  const maxEntries = Math.max(1, options.maxEntries ?? 10_000);
  const keyGenerator = options.keyGenerator;

  if (max === 0) {
    return (_req: Request, _res: Response, next: NextFunction): void => {
      next();
    };
  }

  const store = new Map<string, RateLimitEntry>();
  const keyPrefix = `rl:w${windowMs}:m${max}:`;

  const applyMemoryLimit = (
    key: string,
    now: number,
  ): { entry: RateLimitEntry } | { rejected: true } => {
    const existing = store.get(key);

    if (!existing || existing.resetAt <= now) {
      if (existing) {
        store.delete(key);
      }

      if (store.size >= maxEntries) {
        for (const [k, v] of store.entries()) {
          if (v.resetAt <= now) {
            store.delete(k);
          }
        }
        if (store.size >= maxEntries) {
          if (options.protectUnexpired) {
            return { rejected: true };
          }
          // Map preserves insertion order: re-inserting on every hit below
          // makes the first key the least recently used, not the oldest (#109).
          const oldestKey = store.keys().next().value;
          if (oldestKey !== undefined) {
            store.delete(oldestKey);
          }
        }
      }

      const entry: RateLimitEntry = { count: 1, resetAt: now + windowMs };
      store.set(key, entry);
      return { entry };
    }

    existing.count += 1;
    // Touch for LRU ordering.
    store.delete(key);
    store.set(key, existing);
    return { entry: existing };
  };

  const finalizeResponse = (
    res: Response,
    next: NextFunction,
    entry: RateLimitEntry,
    now: number,
    onSuccessDecrement: () => void,
  ): void => {
    const effectiveCount =
      options.skipSuccessfulRequests && entry.count <= max
        ? Math.max(0, entry.count - 1)
        : entry.count;
    const remaining = Math.max(0, max - effectiveCount);
    const resetEpochSeconds = Math.ceil(entry.resetAt / 1000);

    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(resetEpochSeconds));

    if (entry.count > max) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((entry.resetAt - now) / 1000),
      );
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({ error: message });
      return;
    }

    if (options.skipSuccessfulRequests) {
      res.on("finish", () => {
        if (res.statusCode < 400) {
          onSuccessDecrement();
        }
      });
    }

    next();
  };

  const cleanupIntervalMs = Math.max(30_000, Math.min(windowMs, 5 * 60_000));
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
    if (!shouldUseMemoryStore()) {
      prisma.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "resetAt" <= NOW()`.catch(
        (err: unknown) => {
          console.warn(
            "[rateLimit] failed to prune expired RateLimitBucket rows:",
            err instanceof Error ? err.message : String(err),
          );
        },
      );
    }
  }, cleanupIntervalMs);
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = keyGenerator ? keyGenerator(req) : getClientIp(req);

    if (shouldUseMemoryStore()) {
      const result = applyMemoryLimit(key, now);
      if ("rejected" in result) {
        res.setHeader("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
        res.status(429).json({ error: message });
        return;
      }
      const windowResetAt = result.entry.resetAt;
      finalizeResponse(res, next, result.entry, now, () => {
        const current = store.get(key);
        // Only decrement the window this request was counted in; otherwise a
        // slow request could decrement a newer window (#109).
        if (current && current.resetAt === windowResetAt && current.count > 0) {
          current.count -= 1;
          if (current.count === 0) {
            store.delete(key);
          }
        }
      });
      return;
    }

    const dbKey = `${keyPrefix}${key}`;
    const proposedResetAt = new Date(now + windowMs);

    prisma
      .$queryRaw<RateLimitBucketRow[]>`
        INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
        VALUES (${dbKey}, 1, ${proposedResetAt})
        ON CONFLICT ("key") DO UPDATE SET
          "count" = CASE WHEN "RateLimitBucket"."resetAt" <= NOW() THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
          "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= NOW() THEN EXCLUDED."resetAt" ELSE "RateLimitBucket"."resetAt" END
        RETURNING "count", "resetAt"
      `
      .then((rows) => {
        const row = rows[0];
        if (!row) {
          throw new Error("RateLimitBucket upsert returned no rows");
        }
        const resetAtDate = row.resetAt instanceof Date ? row.resetAt : new Date(row.resetAt);
        const entry: RateLimitEntry = {
          count: Number(row.count),
          resetAt: resetAtDate.getTime(),
        };
        finalizeResponse(res, next, entry, now, () => {
          prisma.$executeRaw`
            UPDATE "RateLimitBucket"
            SET "count" = GREATEST(0, "count" - 1)
            WHERE "key" = ${dbKey} AND "resetAt" = ${resetAtDate} AND "count" > 0
          `.catch(() => {
            // Non-fatal: window will naturally expire
          });
        });
      })
      .catch((err: unknown) => {
        console.warn(
          "[rateLimit] Postgres store failed, falling back to in-memory:",
          err instanceof Error ? err.message : String(err),
        );
        const result = applyMemoryLimit(key, now);
        if ("rejected" in result) {
          res.setHeader("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
          res.status(429).json({ error: message });
          return;
        }
        const windowResetAt = result.entry.resetAt;
        finalizeResponse(res, next, result.entry, now, () => {
          const current = store.get(key);
          if (current && current.resetAt === windowResetAt && current.count > 0) {
            current.count -= 1;
            if (current.count === 0) {
              store.delete(key);
            }
          }
        });
      });
  };
}
