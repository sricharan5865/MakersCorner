import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Router, type Request, type Response } from "express";
import type { UserRole } from "@prisma/client";
import multer from "multer";
import { z } from "zod";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { handleRouteError, resolveCandidateProfileId, resolveOrganizationId } from "../lib/routeHelpers";
import { requireAuth, requireRole } from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { domainEvents } from "../lib/events";

const router = Router();
const EMPLOYER_OPS = ["RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"] as UserRole[];
const documentUploadLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many document uploads. Please try again later.",
  keyGenerator: (req) => `documents:upload:${req.user?.id ?? getClientIp(req)}`,
});
const uploadsDir = path.resolve(__dirname, "../../uploads");
fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      const safeExt = [".pdf", ".docx", ".png", ".jpg", ".jpeg"].includes(ext) ? ext : ".bin";
      cb(null, `doc-${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const mime = (file.mimetype || "").toLowerCase();
    const allowedExtMime: Record<string, string[]> = {
      ".pdf": ["application/pdf"],
      ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/zip", "application/octet-stream"],
      ".png": ["image/png"],
      ".jpg": ["image/jpeg"],
      ".jpeg": ["image/jpeg"],
    };
    const allowedMimes = allowedExtMime[ext];
    if (allowedMimes && allowedMimes.includes(mime)) cb(null, true);
    else cb(new Error("Only valid PDF, DOCX, PNG, or JPG files are allowed"));
  },
});

router.post("/request", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = z.object({
    applicationId: z.string().min(1).max(200),
    docType: z.enum(["EDUCATION", "EXPERIENCE", "IDENTITY", "PORTFOLIO", "SUPPORTING"]).default("SUPPORTING"),
    label: z.string().trim().min(2).max(160),
    expiresAt: z.string().datetime().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid document request" });
    return;
  }
  if (parsed.data.expiresAt && new Date(parsed.data.expiresAt).getTime() <= Date.now()) {
    res.status(400).json({ error: "Expiration date must be in the future" });
    return;
  }
  try {
    const app = await prisma.application.findUnique({
      where: { id: parsed.data.applicationId },
      include: {
        job: { select: { organizationId: true } },
        candidate: { select: { id: true, userId: true } },
      },
    });
    if (!app) {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    if (req.user!.role !== "SUPER_ADMIN" && app.job.organizationId !== req.user!.organizationId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const doc = await prisma.documentRequest.create({
      data: {
        applicationId: app.id,
        candidateId: app.candidateId,
        organizationId: app.job.organizationId,
        docType: parsed.data.docType,
        label: parsed.data.label,
        expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
      },
    });
    domainEvents.emitEvent("document.requested", {
      documentId: doc.id,
      candidateUserId: app.candidate.userId,
      organizationId: app.job.organizationId,
      label: doc.label,
    });
    res.status(201).json({ document: doc });
  } catch (err) {
    handleRouteError(res, err, "documents/request");
  }
});

router.get("/me", requireAuth, requireRole("CANDIDATE"), async (req: Request, res: Response) => {
  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(200).json({ documents: [] });
      return;
    }
    const documents = await prisma.documentRequest.findMany({
      where: { candidateId },
      include: { organization: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.status(200).json({ documents });
  } catch (err) {
    handleRouteError(res, err, "documents/me");
  }
});

async function hasValidDocumentSignature(filePath: string, ext: string): Promise<boolean> {
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, "r");
    const buf = Buffer.alloc(16);
    const { bytesRead } = await handle.read(buf, 0, 16, 0);
    if (bytesRead < 4) return false;
    if (ext === ".pdf") return buf.subarray(0, 5).toString("ascii") === "%PDF-";
    if (ext === ".png") {
      return bytesRead >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
        buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
    }
    if (ext === ".jpg" || ext === ".jpeg") {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (ext === ".docx") {
      return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close().catch((err) => {
      console.warn("[documents] Failed to close file handle:", err);
    });
  }
}

router.get("/org", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  try {
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    const orgId = req.user!.organizationId
      ? await resolveOrganizationId(req.user!.organizationId)
      : isSuperAdmin
        ? null
        : await resolveOrganizationId(null);
    if (!orgId && !isSuperAdmin) {
      res.status(403).json({ error: "Organization membership required" });
      return;
    }
    const documents = await prisma.documentRequest.findMany({
      where: orgId ? { organizationId: orgId } : undefined,
      include: { candidate: { include: { user: { select: { fullName: true, email: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.status(200).json({ documents });
  } catch (err) {
    handleRouteError(res, err, "documents/org");
  }
});

router.post(
  "/:id/upload",
  requireAuth,
  requireRole("CANDIDATE"),
  documentUploadLimiter,
  (req: Request, res: Response, next) => {
    upload.single("file")(req, res, (err: unknown) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : "Invalid file upload" });
        return;
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "File is required" });
      return;
    }
    const uploadExt = path.extname(req.file.filename).toLowerCase();
    const validSig = await hasValidDocumentSignature(req.file.path, uploadExt);
    if (!validSig) {
      await fs.promises.unlink(req.file.path).catch((err) => {
        console.warn("[documents] Failed to unlink invalid upload:", err);
      });
      res.status(400).json({ error: "Uploaded file content does not match its declared file type" });
      return;
    }
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      await fs.promises.unlink(req.file.path).catch((err) => {
        console.warn("[documents] Failed to unlink orphan upload:", err);
      });
      res.status(404).json({ error: "Document request not found" });
      return;
    }

    const docId = String(req.params.id);
    const uploadedFile = req.file;

    const txResult = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "DocumentRequest" WHERE id = ${docId} FOR UPDATE`;
      const doc = await tx.documentRequest.findUnique({
        where: { id: docId },
        include: {
          candidate: { include: { user: { select: { fullName: true } } } },
          application: { select: { stage: true } },
        },
      });
      if (!doc || doc.candidateId !== candidateId) {
        return { status: 404 as const, error: "Document request not found" };
      }
      if (doc.application && ["Rejected", "Withdrawn"].includes(doc.application.stage)) {
        return {
          status: 400 as const,
          error: `Cannot upload documents for an application in "${doc.application.stage}" stage`,
        };
      }
      if (doc.status === "VERIFIED") {
        return { status: 409 as const, error: "Verified documents cannot be overwritten" };
      }
      if (doc.expiresAt && doc.expiresAt.getTime() < Date.now()) {
        return { status: 400 as const, error: "This document upload request has expired" };
      }
      const previousFileUrl = doc.fileUrl;
      const updated = await tx.documentRequest.update({
        where: { id: doc.id },
        data: {
          fileName: path.basename(uploadedFile.originalname || uploadedFile.filename),
          fileUrl: `/uploads/${uploadedFile.filename}`,
          status: "UPLOADED",
        },
      });
      return { status: 200 as const, doc, updated, previousFileUrl };
    });

    if (txResult.status !== 200) {
      await fs.promises.unlink(uploadedFile.path).catch((err) => {
        console.warn("[documents] Failed to unlink rejected upload:", err);
      });
      res.status(txResult.status).json({ error: txResult.error });
      return;
    }

    const { doc, updated, previousFileUrl } = txResult;
    if (previousFileUrl && previousFileUrl.startsWith("/uploads/")) {
      const oldDiskPath = path.resolve(uploadsDir, path.basename(previousFileUrl));
      if (oldDiskPath.startsWith(uploadsDir + path.sep) && oldDiskPath !== path.resolve(uploadedFile.path)) {
        await fs.promises.unlink(oldDiskPath).catch((err) => {
          console.warn("[documents] Failed to unlink superseded document:", err);
        });
      }
    }
    domainEvents.emitEvent("document.uploaded", {
      documentId: updated.id,
      organizationId: doc.organizationId,
      candidateName: doc.candidate.user.fullName,
      label: doc.label,
    });
    res.status(200).json({ document: updated });
  } catch (err) {
    if (req.file?.path) {
      await fs.promises.unlink(req.file.path).catch((unlinkErr) => {
        console.warn("[documents] Failed to unlink upload after error:", unlinkErr);
      });
    }
    handleRouteError(res, err, "documents/upload");
  }
});

router.patch("/:id/review", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = z.object({
    status: z.enum(["VERIFIED", "REJECTED"]),
    reviewNote: z.string().max(1000).default(""),
    expectedVersion: z.string().trim().min(1).max(200).optional(),
    expectedUpdatedAt: z.string().datetime().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid review payload" });
    return;
  }
  try {
    const docId = String(req.params.id);
    const txResult = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "DocumentRequest" WHERE id = ${docId} FOR UPDATE`;
      const doc = await tx.documentRequest.findUnique({
        where: { id: docId },
        include: { candidate: { select: { userId: true } } },
      });
      if (!doc) {
        return { status: 404 as const, error: "Document request not found" };
      }
      if (req.user!.role !== "SUPER_ADMIN" && doc.organizationId !== req.user!.organizationId) {
        return { status: 403 as const, error: "Forbidden" };
      }
      if (doc.status === "VERIFIED" && parsed.data.status !== "VERIFIED") {
        return { status: 409 as const, error: "Verified documents cannot be reverted to rejected" };
      }
      if (doc.status === "PENDING" || doc.status === "REQUESTED" || !doc.fileUrl) {
        return { status: 400 as const, error: "Cannot review a document before the candidate uploads a file" };
      }
      if (parsed.data.status === "VERIFIED") {
        const currentUpdatedAtIso = doc.updatedAt.toISOString();
        const currentEpoch = String(doc.updatedAt.getTime());
        const { expectedVersion, expectedUpdatedAt } = parsed.data;
        if (!expectedVersion && !expectedUpdatedAt) {
          return {
            status: 409 as const,
            error: "Document version check required: provide expectedVersion or expectedUpdatedAt to approve.",
            currentVersion: currentUpdatedAtIso,
            currentUpdatedAt: currentUpdatedAtIso,
          };
        }
        if (expectedUpdatedAt && new Date(expectedUpdatedAt).getTime() !== doc.updatedAt.getTime()) {
          return {
            status: 409 as const,
            error: "Document was updated after you opened it. Refresh and verify the latest version before approving.",
            currentVersion: currentUpdatedAtIso,
            currentUpdatedAt: currentUpdatedAtIso,
          };
        }
        if (
          expectedVersion &&
          expectedVersion !== currentUpdatedAtIso &&
          expectedVersion !== currentEpoch &&
          expectedVersion !== doc.fileUrl
        ) {
          return {
            status: 409 as const,
            error: "Document version mismatch. Refresh and verify the latest version before approving.",
            currentVersion: currentUpdatedAtIso,
            currentUpdatedAt: currentUpdatedAtIso,
          };
        }
      }
      const updated = await tx.documentRequest.update({
        where: { id: doc.id },
        data: { status: parsed.data.status, reviewNote: parsed.data.reviewNote },
      });
      return { status: 200 as const, doc, updated };
    });

    if (txResult.status !== 200) {
      res.status(txResult.status).json({
        error: txResult.error,
        ...("currentVersion" in txResult ? { currentVersion: txResult.currentVersion } : {}),
        ...("currentUpdatedAt" in txResult ? { currentUpdatedAt: txResult.currentUpdatedAt } : {}),
      });
      return;
    }

    const { doc, updated } = txResult;
    domainEvents.emitEvent("document.reviewed", {
      documentId: updated.id,
      candidateUserId: doc.candidate.userId,
      organizationId: doc.organizationId,
      label: doc.label,
      status: updated.status,
    });
    res.status(200).json({ document: updated, version: updated.updatedAt.toISOString() });
  } catch (err) {
    handleRouteError(res, err, "documents/review");
  }
});

router.get("/:id/download", requireAuth, async (req: Request, res: Response) => {
  try {
    const doc = await prisma.documentRequest.findUnique({
      where: { id: String(req.params.id) },
      include: { candidate: { select: { userId: true } } },
    });
    if (!doc || !doc.fileUrl || !doc.fileUrl.startsWith("/uploads/")) {
      res.status(404).json({ error: "Document file not found" });
      return;
    }
    const isOwner = doc.candidate.userId === req.user!.id;
    const isOrgOps = EMPLOYER_OPS.includes(req.user!.role) && doc.organizationId === req.user!.organizationId;
    if (req.user!.role !== "SUPER_ADMIN" && !isOwner && !isOrgOps) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const diskPath = path.resolve(uploadsDir, path.basename(doc.fileUrl));
    if (!diskPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: "Invalid file path" });
      return;
    }
    if (!isOwner) {
      await prisma.auditLog.create({
        data: { actorId: req.user!.id, action: "DOCUMENT_DOWNLOADED", targetType: "DocumentRequest", targetId: doc.id },
      }).catch((err) => {
        console.warn("[documents] Failed to write download audit log:", err);
      });
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.download(diskPath, path.basename(doc.fileName || "document"));
  } catch (err) {
    handleRouteError(res, err, "documents/download");
  }
});

export default router;
