import type { Request, RequestHandler, Response, NextFunction } from "express";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
  maxEntries?: number;
  skipSuccessfulRequests?: boolean;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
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

  const cleanupIntervalMs = Math.max(30_000, Math.min(windowMs, 5 * 60_000));
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
  }, cleanupIntervalMs);
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = keyGenerator ? keyGenerator(req) : getClientIp(req);
    const existing = store.get(key);

    let entry: RateLimitEntry;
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
          // Map preserves insertion order: re-inserting on every hit below
          // makes the first key the least recently used, not the oldest (#109).
          const oldestKey = store.keys().next().value;
          if (oldestKey !== undefined) {
            store.delete(oldestKey);
          }
        }
      }

      entry = { count: 1, resetAt: now + windowMs };
      store.set(key, entry);
    } else {
      existing.count += 1;
      // Touch for LRU ordering.
      store.delete(key);
      store.set(key, existing);
      entry = existing;
    }

    const windowResetAt = entry.resetAt;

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
          const current = store.get(key);
          // Only decrement the window this request was counted in; otherwise a
          // slow request could decrement a newer window (#109).
          if (current && current.resetAt === windowResetAt && current.count > 0) {
            current.count -= 1;
            if (current.count === 0) {
              store.delete(key);
            }
          }
        }
      });
    }

    next();
  };
}
