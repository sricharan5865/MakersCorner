import crypto from "node:crypto";
import fs from "fs";
import path from "path";
import dotenv from "dotenv";

// Load server/.env before importing routes/prisma
dotenv.config({ path: path.resolve(__dirname, "../.env") });

import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import multer from "multer";
import authRouter from "./routes/auth";
import employerDashboard from "./routes/employerDashboard";
import jobsRouter from "./routes/jobs";
import applicationsRouter from "./routes/applications";
import resumesRouter from "./routes/resumes";
import candidatesRouter from "./routes/candidates";
import messagesRouter from "./routes/messages";
import offersRouter from "./routes/offers";
import interviewsRouter from "./routes/interviews";
import aiRouter from "./routes/ai";
import adminRouter from "./routes/admin";
import opsRouter from "./routes/ops";
import set3Router from "./routes/set3";
import set5Router from "./routes/set5";
import settingsRouter from "./routes/settings";
import teamRouter from "./routes/team";
import notificationsRouter from "./routes/notifications";
import intelligenceRouter from "./routes/intelligence";
import placementsRouter from "./routes/placements";
import emailOpsRouter from "./routes/emailOps";
import ingestionRouter from "./routes/ingestion";
import publicPortalRouter from "./routes/publicPortal";
import referralsRouter from "./routes/referrals";
import outreachRouter from "./routes/outreach";
import whatsappRouter from "./routes/whatsapp";
import assessmentsRouter from "./routes/assessments";
import documentsRouter from "./routes/documents";
import onboardingRouter from "./routes/onboarding";
import { getOutboxStats, startOutboxWorker, stopOutboxWorker } from "./lib/outboxWorker";
import { processDueDeletionRequests } from "./lib/deletionWorker";
import { startHiringReminders } from "./services/hiringReminders";
import { validateServerConfig } from "./lib/configCheck";
import talentPoolsRouter from "./routes/talentPools";
import crmsRouter from "./routes/crms";
import candidateWorkspaceRouter from "./routes/candidateWorkspace";
import applicationCheckInsRouter from "./routes/applicationCheckIns";
import hiringPlansRouter from "./routes/hiringPlans";
import communityRouter from "./routes/community";
import searchOpsRouter from "./routes/searchOps";
import networkRouter from "./routes/network";
import ecosystemPortalsRouter from "./routes/ecosystemPortals";
import agencyExtensionsRouter from "./routes/agencyExtensions";
import collegeExtensionsRouter from "./routes/collegeExtensions";
import partnerExtensionsRouter from "./routes/partnerExtensions";
import platformExpansionRouter from "./routes/platformExpansion";
import prisma, { prismaRead } from "./lib/prisma";
import {
  extractRequestToken,
  parseCookieValue,
  requireAuth,
  requireRole,
  SESSION_COOKIE_NAME,
  verifyAuthToken,
} from "./middleware/auth";
import { createRateLimiter } from "./middleware/rateLimit";

declare global {
  namespace Express {
    interface Request {
      rawBody?: Buffer;
      requestId?: string;
    }
  }
}

const app = express();
const REQUEST_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;

app.use((req: Request, res: Response, next: NextFunction) => {
  const incoming = req.get("x-request-id")?.trim();
  const requestId = incoming && REQUEST_ID_RE.test(incoming) ? incoming : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
});

if (process.env.TRUST_PROXY_HOPS !== undefined) {
  const hops = Number.parseInt(process.env.TRUST_PROXY_HOPS, 10);
  if (Number.isFinite(hops) && hops >= 0) {
    app.set("trust proxy", hops);
  }
}

const isProduction = process.env.NODE_ENV === "production";
const allowedOrigins = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean)
  : isProduction
    ? []
    : ["http://localhost:8443", "http://127.0.0.1:8443"];

if (isProduction && allowedOrigins.length === 0) {
  console.warn(
    "[makerscorner-server] CLIENT_ORIGIN is not set in production; cross-origin browser requests will be blocked.",
  );
}

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: ["'self'", "https:"],
        fontSrc: ["'self'", "data:", "https:"],
      },
    },
  }),
);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
  }),
);
app.use(
  express.json({
    limit: "2mb",
    verify: (req, _res, buf) => {
      (req as Request).rawBody = buf;
    },
  }),
);

// Defense-in-depth CSRF protection for cookie-authenticated state-changing requests.
// Requests using an explicit Authorization Bearer header are immune to CSRF.
const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
app.use("/api", (req: Request, res: Response, next: NextFunction) => {
  if (!STATE_CHANGING_METHODS.has(req.method)) {
    next();
    return;
  }
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";
  const hasBearer = Boolean(bearerToken && !bearerToken.startsWith("demo-local-"));
  const hasSessionCookie = Boolean(parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME));
  if (hasBearer || !hasSessionCookie) {
    next();
    return;
  }

  const originHeader = req.get("origin");
  const refererHeader = req.get("referer");
  let sourceOrigin: string | null = originHeader ?? null;
  if (!sourceOrigin && refererHeader) {
    try {
      sourceOrigin = new URL(refererHeader).origin;
    } catch {
      sourceOrigin = null;
    }
  }

  if (!sourceOrigin) {
    if (isProduction) {
      res.status(403).json({ error: "Missing Origin header for cookie-authenticated request" });
      return;
    }
    next();
    return;
  }

  const hostHeader = req.get("host");
  const sameHostOrigin = hostHeader ? `${req.protocol}://${hostHeader}` : null;
  const isAllowed =
    allowedOrigins.includes(sourceOrigin) ||
    (sameHostOrigin !== null && sourceOrigin === sameHostOrigin);
  if (!isAllowed) {
    res.status(403).json({ error: "Cross-site request blocked" });
    return;
  }
  next();
});

// Request logging (#48) — log req.path (without query string) so query tokens are never logged.
const routeLatency = new Map<string, { count: number; totalMs: number; maxMs: number; errors: number }>();

function normalizeRouteKey(method: string, pathName: string): string {
  const clean = pathName
    .split("/")
    .map((seg) => (seg.length > 16 || /^[0-9a-f-]{12,}$/i.test(seg) ? ":id" : seg))
    .join("/");
  return `${method} ${clean}`;
}

app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on("finish", () => {
    const durationMs = Date.now() - start;
    if (req.path.startsWith("/api/")) {
      const key = normalizeRouteKey(req.method, req.path);
      const prev = routeLatency.get(key);
      if (prev) {
        prev.count += 1;
        prev.totalMs += durationMs;
        prev.maxMs = Math.max(prev.maxMs, durationMs);
        if (res.statusCode >= 500) prev.errors += 1;
      } else if (routeLatency.size < 100) {
        routeLatency.set(key, {
          count: 1,
          totalMs: durationMs,
          maxMs: durationMs,
          errors: res.statusCode >= 500 ? 1 : 0,
        });
      }
    }
    if (process.env.NODE_ENV !== "test") {
      console.log(
        `[http] ${req.method} ${req.path} ${res.statusCode} ${durationMs}ms`,
      );
    }
  });
  next();
});

// Resume files are intentionally NOT served statically. Uploaded files are
// private candidate data: they are only reachable through the authenticated,
// authorization-checked GET /api/resumes/:id/download endpoint (#1).

// Baseline guard for every API route. The expensive/abusable endpoints (login,
// registration, AI, public apply, slot booking) have their own tighter limits;
// this backstop covers the remaining mutating handlers that had none (#81-#101).
const rawApiRateLimit = Number.parseInt(process.env.API_RATE_LIMIT_PER_MINUTE ?? "300", 10);
const apiRateLimitMax = Number.isFinite(rawApiRateLimit) && rawApiRateLimit >= 0 ? rawApiRateLimit : 300;
const apiLimiter = createRateLimiter({
  windowMs: 60_000,
  max: apiRateLimitMax,
  message: "Too many requests. Please slow down and try again shortly.",
});

app.use("/api", apiLimiter);

app.use("/api/auth", authRouter);
app.use("/api/employer/dashboard", employerDashboard);
app.use("/api/jobs", jobsRouter);
app.use("/api/applications", applicationsRouter);
app.use("/api/resumes", resumesRouter);
app.use("/api/candidates", candidatesRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/offers", offersRouter);
app.use("/api/interviews", interviewsRouter);
app.use("/api/ai", aiRouter);
app.use("/api/admin", adminRouter);
app.use("/api/ops", opsRouter);
app.use("/api/set3", set3Router);
app.use("/api/set5", set5Router);
app.use("/api/settings", settingsRouter);
app.use("/api/team", teamRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/intelligence", intelligenceRouter);
app.use("/api/placements", placementsRouter);
app.use("/api/email", emailOpsRouter);
app.use("/api/ingestion", ingestionRouter);
app.use("/api/public", publicPortalRouter);
app.use("/api/referrals", referralsRouter);
app.use("/api/outreach", outreachRouter);
app.use("/api/whatsapp", whatsappRouter);
app.use("/api/assessments", assessmentsRouter);
app.use("/api/documents", documentsRouter);
app.use("/api/onboarding", onboardingRouter);
app.use("/api/talent-pools", talentPoolsRouter);
app.use("/api/crms", crmsRouter);
app.use("/api/candidate-workspace", candidateWorkspaceRouter);
app.use("/api/application-check-ins", applicationCheckInsRouter);
app.use("/api/hiring-plans", hiringPlansRouter);
app.use("/api/community", communityRouter);
app.use("/api/search-ops", searchOpsRouter);
app.use("/api/network", networkRouter);
app.use("/api/ecosystem", ecosystemPortalsRouter);
app.use("/api/ecosystem/agency", agencyExtensionsRouter);
app.use("/api/ecosystem/college", collegeExtensionsRouter);
app.use("/api/ecosystem/partner", partnerExtensionsRouter);
app.use("/api/platform-ops", platformExpansionRouter);

app.get("/api/health/live", (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get("/api/health/ready", async (req, res) => {
  const start = Date.now();
  let isSuperAdmin = false;
  const token = extractRequestToken(req);
  if (token) {
    try {
      const decoded = verifyAuthToken(token);
      if (decoded?.role === "SUPER_ADMIN" && decoded.sub && !decoded.sub.startsWith("demo-")) {
        const dbUser = await prisma.user.findUnique({
          where: { id: decoded.sub },
          select: { role: true, isActive: true, tokenVersion: true },
        });
        isSuperAdmin = Boolean(
          dbUser &&
            dbUser.isActive &&
            dbUser.role === "SUPER_ADMIN" &&
            decoded.ver === dbUser.tokenVersion,
        );
      }
    } catch {
      isSuperAdmin = false;
    }
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - start;

    if (!isSuperAdmin) {
      res.status(200).json({ ok: true, status: "ok", db: "connected" });
      return;
    }

    let outbox: Awaited<ReturnType<typeof getOutboxStats>> | null = null;
    // A missing measurement must remain distinct from a measured zero.
    let outboxPending: number | null = null;
    let outboxFailed: number | null = null;
    let emailFailures24h: number | null = null;

    try {
      outbox = await getOutboxStats();
      outboxPending = outbox.pending;
      outboxFailed = outbox.failed;
    } catch {
      // Non-critical queue metrics should not mask DB readiness.
    }

    try {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      emailFailures24h = await prisma.emailLog.count({
        where: {
          status: "FAILED",
          createdAt: { gte: since },
        },
      });
    } catch {
      // Non-critical email telemetry should not mask DB readiness.
    }

    const degraded = (outboxFailed !== null && outboxFailed > 0) || (emailFailures24h !== null && emailFailures24h > 0);
    res.status(200).json({
      ok: true,
      status: degraded ? "degraded" : "ok",
      db: "connected",
      dbLatencyMs,
      outboxPending,
      outboxFailed,
      emailFailures24h,
      ...(outbox ? { outbox } : {}),
    });
  } catch {
    if (!isSuperAdmin) {
      res.status(503).json({ ok: false, status: "unavailable", db: "unavailable" });
      return;
    }
    res.status(503).json({
      ok: false,
      status: "unavailable",
      db: "unavailable",
      dbLatencyMs: Date.now() - start,
      outboxPending: null,
      outboxFailed: null,
      emailFailures24h: null,
    });
  }
});

app.get("/api/health", async (req, res) => {
  if (req.query.db === "1") {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ ok: true, db: "connected" });
      return;
    } catch {
      res.status(503).json({ ok: false, db: "unavailable" });
      return;
    }
  }
  res.status(200).json({ ok: true });
});

app.get("/api/health/metrics", requireAuth, requireRole("SUPER_ADMIN"), (_req, res) => {
  const metrics = Array.from(routeLatency.entries())
    .map(([route, s]) => ({
      route,
      count: s.count,
      avgMs: Math.round(s.totalMs / s.count),
      maxMs: s.maxMs,
      errors: s.errors,
    }))
    .sort((a, b) => b.avgMs - a.avgMs)
    .slice(0, 25);
  res.status(200).json({ ok: true, metrics });
});

if (process.env.SERVE_STATIC === "true") {
  const staticDir = process.env.STATIC_DIR
    ? path.resolve(process.env.STATIC_DIR)
    : path.resolve(__dirname, "../../dist");

  if (fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get("*", (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith("/api/") || req.path === "/api") {
        next();
        return;
      }
      res.sendFile(path.join(staticDir, "index.html"));
    });
  } else {
    console.warn(
      `[makerscorner-server] SERVE_STATIC=true but static directory not found: ${staticDir}`,
    );
  }
}

app.use((_req, res) => {
  res.status(404).json({ error: "Endpoint not found" });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({ error: "Malformed JSON body" });
    return;
  }
  console.error("[server] Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
});

const port = Number(process.env.PORT) || 4000;

if (require.main === module) {
  const config = validateServerConfig();
  for (const warning of config.warnings) {
    console.warn(`[makerscorner-server] Config warning: ${warning}`);
  }
  if (!config.ok) {
    for (const error of config.errors) {
      console.error(`[makerscorner-server] Config error: ${error}`);
    }
    if (process.env.NODE_ENV === "production") {
      process.exit(1);
    }
  }

  const server = app.listen(port, () => {
    console.log(`[makerscorner-server] Listening on http://localhost:${port}`);
    startOutboxWorker();
  });

  const stopReminders = startHiringReminders();
  const deletionInterval = setInterval(() => {
    void processDueDeletionRequests().catch((err) => {
      console.warn(
        "[deletion-worker] Scheduled run failed:",
        err instanceof Error ? err.message : err,
      );
    });
  }, 6 * 60 * 60 * 1000);
  deletionInterval.unref();

  const shutdown = (signal: string) => {
    console.log(`[makerscorner-server] Received ${signal}, shutting down gracefully...`);
    clearInterval(deletionInterval);
    stopReminders();
    stopOutboxWorker();
    server.close(async () => {
      try {
        await prisma.$disconnect();
        if (prismaRead !== prisma) {
          await prismaRead.$disconnect();
        }
      } catch {
        // ignore disconnect errors on shutdown
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

export { app };
export default app;
