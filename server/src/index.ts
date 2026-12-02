import path from "path";
import dotenv from "dotenv";

// Load server/.env before importing routes/prisma
dotenv.config({ path: path.resolve(__dirname, "../.env") });

import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import multer from "multer";
import authRouter from "./routes/auth";
import jobsRouter from "./routes/jobs";
import applicationsRouter from "./routes/applications";
import resumesRouter from "./routes/resumes";
import candidatesRouter from "./routes/candidates";
import messagesRouter from "./routes/messages";
import offersRouter from "./routes/offers";
import interviewsRouter from "./routes/interviews";
import aiRouter from "./routes/ai";
import adminRouter from "./routes/admin";
import settingsRouter from "./routes/settings";
import teamRouter from "./routes/team";
import notificationsRouter from "./routes/notifications";
import prisma from "./lib/prisma";

const app = express();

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
    "[talent-network-server] CLIENT_ORIGIN is not set in production; cross-origin browser requests will be blocked.",
  );
}

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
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
app.use(express.json({ limit: "2mb" }));

// Request logging (#48)
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on("finish", () => {
    const durationMs = Date.now() - start;
    if (process.env.NODE_ENV !== "test") {
      console.log(
        `[http] ${req.method} ${req.originalUrl} ${res.statusCode} ${durationMs}ms`,
      );
    }
  });
  next();
});

// Serve uploaded resume files (#46)
app.use(
  "/uploads",
  express.static(path.resolve(__dirname, "../uploads"), {
    fallthrough: true,
    index: false,
  }),
);

app.use("/api/auth", authRouter);
app.use("/api/jobs", jobsRouter);
app.use("/api/applications", applicationsRouter);
app.use("/api/resumes", resumesRouter);
app.use("/api/candidates", candidatesRouter);
app.use("/api/messages", messagesRouter);
app.use("/api/offers", offersRouter);
app.use("/api/interviews", interviewsRouter);
app.use("/api/ai", aiRouter);
app.use("/api/admin", adminRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/team", teamRouter);
app.use("/api/notifications", notificationsRouter);

app.get("/api/health", (_req, res) => {
  res.status(200).json({ ok: true });
});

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
  const server = app.listen(port, () => {
    console.log(`[talent-network-server] Listening on http://localhost:${port}`);
  });

  const shutdown = (signal: string) => {
    console.log(`[talent-network-server] Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      try {
        await prisma.$disconnect();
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
