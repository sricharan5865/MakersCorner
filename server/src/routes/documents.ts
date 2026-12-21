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
import { domainEvents } from "../lib/events";

const router = Router();
const EMPLOYER_OPS = ["RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"] as UserRole[];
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
    applicationId: z.string().min(1),
    docType: z.enum(["EDUCATION", "EXPERIENCE", "IDENTITY", "PORTFOLIO", "SUPPORTING"]).default("SUPPORTING"),
    label: z.string().trim().min(2).max(160),
    expiresAt: z.string().datetime().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid document request" });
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
    });
    res.status(200).json({ documents });
  } catch (err) {
    handleRouteError(res, err, "documents/me");
  }
});

router.get("/org", requireAuth, requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[])), async (req: Request, res: Response) => {
  try {
    const orgId = await resolveOrganizationId(req.user!.organizationId);
    if (!orgId && req.user!.role !== "SUPER_ADMIN") {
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

router.post("/:id/upload", requireAuth, requireRole("CANDIDATE"), upload.single("file"), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "File is required" });
      return;
    }
    const candidateId = await resolveCandidateProfileId(req.user!);
    const doc = await prisma.documentRequest.findUnique({
      where: { id: String(req.params.id) },
      include: { candidate: { include: { user: { select: { fullName: true } } } } },
    });
    if (!doc || !candidateId || doc.candidateId !== candidateId) {
      await fs.promises.unlink(req.file.path).catch(() => undefined);
      res.status(404).json({ error: "Document request not found" });
      return;
    }
    if (doc.status === "VERIFIED") {
      await fs.promises.unlink(req.file.path).catch(() => undefined);
      res.status(400).json({ error: "Verified documents cannot be overwritten" });
      return;
    }
    if (doc.expiresAt && doc.expiresAt.getTime() < Date.now()) {
      await fs.promises.unlink(req.file.path).catch(() => undefined);
      res.status(400).json({ error: "This document upload request has expired" });
      return;
    }
    const previousFileUrl = doc.fileUrl;
    const guard = await prisma.documentRequest.updateMany({
      where: { id: doc.id, status: { not: "VERIFIED" } },
      data: {
        fileName: path.basename(req.file.originalname || req.file.filename),
        fileUrl: `/uploads/${req.file.filename}`,
        status: "UPLOADED",
      },
    });
    if (guard.count === 0) {
      await fs.promises.unlink(req.file.path).catch(() => undefined);
      res.status(409).json({ error: "Verified documents cannot be overwritten" });
      return;
    }
    const updated = await prisma.documentRequest.findUniqueOrThrow({ where: { id: doc.id } });
    if (previousFileUrl && previousFileUrl.startsWith("/uploads/")) {
      const oldDiskPath = path.resolve(uploadsDir, path.basename(previousFileUrl));
      if (oldDiskPath.startsWith(uploadsDir + path.sep) && oldDiskPath !== path.resolve(req.file.path)) {
        await fs.promises.unlink(oldDiskPath).catch(() => undefined);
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
      await fs.promises.unlink(req.file.path).catch(() => undefined);
    }
    handleRouteError(res, err, "documents/upload");
  }
});

router.patch("/:id/review", requireAuth, requireRole(...EMPLOYER_OPS), async (req: Request, res: Response) => {
  const parsed = z.object({
    status: z.enum(["VERIFIED", "REJECTED"]),
    reviewNote: z.string().max(1000).default(""),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid review payload" });
    return;
  }
  try {
    const doc = await prisma.documentRequest.findUnique({
      where: { id: String(req.params.id) },
      include: { candidate: { select: { userId: true } } },
    });
    if (!doc) {
      res.status(404).json({ error: "Document request not found" });
      return;
    }
    if (req.user!.role !== "SUPER_ADMIN" && doc.organizationId !== req.user!.organizationId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    if (doc.status === "REQUESTED" || !doc.fileUrl) {
      res.status(400).json({ error: "Cannot review a document before the candidate uploads a file" });
      return;
    }
    const updated = await prisma.documentRequest.update({
      where: { id: doc.id },
      data: { status: parsed.data.status, reviewNote: parsed.data.reviewNote },
    });
    domainEvents.emitEvent("document.reviewed", {
      documentId: updated.id,
      candidateUserId: doc.candidate.userId,
      organizationId: doc.organizationId,
      label: doc.label,
      status: updated.status,
    });
    res.status(200).json({ document: updated });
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
    const isOrg = req.user!.role !== "CANDIDATE" && doc.organizationId === req.user!.organizationId;
    if (req.user!.role !== "SUPER_ADMIN" && !isOwner && !isOrg) {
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
      }).catch(() => undefined);
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.download(diskPath, path.basename(doc.fileName || "document"));
  } catch (err) {
    handleRouteError(res, err, "documents/download");
  }
});

export default router;
