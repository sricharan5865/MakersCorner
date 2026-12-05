import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import prisma from "../lib/prisma";
import {
  ensureCandidateProfileId,
  handleRouteError,
  resolveCandidateProfileId,
} from "../lib/routeHelpers";
import { EMPLOYER_ROLES } from "../lib/roles";
import { requireAuth } from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { extractTextFromFile } from "../services/resumeParser";
import { getEffectiveAISettings, parseResumeWithAI } from "../services/aiProvider";
import { indexCandidateResume } from "../services/ragSearch";

const router = Router();

const resumeUploadLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many resume uploads. Please try again later.",
  keyGenerator: (req) => `resumes:upload:${req.user?.id ?? getClientIp(req)}`,
});

const uploadsDir = path.resolve(__dirname, "../../uploads");
fs.mkdirSync(uploadsDir, { recursive: true });

const ALLOWED_EXTENSIONS = new Set([".pdf", ".doc", ".docx"]);
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(uploadsDir, { recursive: true });
    cb(null, uploadsDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : ".pdf";
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(new Error("Only .pdf, .doc, and .docx files are allowed"));
      return;
    }
    cb(null, true);
  },
});

function handleResumeUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single("file")(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    next();
  });
}

/**
 * Multer's fileFilter only sees client-supplied metadata. Verify the actual
 * file signature so a renamed executable or crafted MIME type is rejected (#2).
 */
async function hasValidFileSignature(
  filePath: string,
  extension: string,
): Promise<boolean> {
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, "r");
    const buffer = Buffer.alloc(8);
    const { bytesRead } = await handle.read(buffer, 0, 8, 0);
    if (bytesRead < 4) return false;

    if (extension === ".pdf") {
      return buffer.subarray(0, 4).toString("latin1") === "%PDF";
    }
    if (extension === ".docx") {
      // OOXML files are ZIP containers.
      return (
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07)
      );
    }
    if (extension === ".doc") {
      // OLE2 compound document signature.
      return (
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0 &&
        buffer[4] === 0xa1 &&
        buffer[5] === 0xb1 &&
        buffer[6] === 0x1a &&
        buffer[7] === 0xe1
      );
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function safeUnlink(filePath?: string | null): Promise<void> {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // Ignore missing file or cleanup errors
  }
}

class ResumeLimitError extends Error {
  constructor() {
    super("Maximum of 5 resume versions allowed");
    this.name = "ResumeLimitError";
  }
}

router.get("/", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = req.user!;

    if (user.role === "CANDIDATE") {
      const candidateId = await resolveCandidateProfileId(user);
      if (!candidateId) {
        res.status(200).json({ resumes: [] });
        return;
      }
      const resumes = await prisma.resumeVersion.findMany({
        where: { candidateId },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      });
      res.status(200).json({ resumes });
      return;
    }

    if (user.role === "SUPER_ADMIN") {
      const targetCandidateId =
        typeof req.query.candidateId === "string" ? req.query.candidateId : undefined;
      const resumes = await prisma.resumeVersion.findMany({
        where: targetCandidateId ? { candidateId: targetCandidateId } : undefined,
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
        take: 100,
      });
      // Extracted resume text is private candidate data; list views only need
      // metadata.
      res.status(200).json({
        resumes: resumes.map(({ extractedText: _text, ...rest }) => rest),
      });
      return;
    }

    if (EMPLOYER_ROLES.has(user.role)) {
      if (!user.organizationId || user.organizationId.startsWith("demo-")) {
        res.status(403).json({ error: "Organization membership is required" });
        return;
      }
      const targetCandidateId =
        typeof req.query.candidateId === "string" ? req.query.candidateId : undefined;
      const resumes = await prisma.resumeVersion.findMany({
        where: {
          ...(targetCandidateId ? { candidateId: targetCandidateId } : {}),
          candidate: {
            applications: {
              some: { job: { organizationId: user.organizationId } },
            },
          },
        },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
        take: 100,
      });
      res.status(200).json({
        resumes: resumes.map(({ extractedText: _text, ...rest }) => rest),
      });
      return;
    }

    res.status(403).json({ error: "Insufficient permissions for this action" });
  } catch (err) {
    handleRouteError(res, err, "resumes/list");
  }
});

router.post(
  "/upload",
  requireAuth,
  resumeUploadLimiter,
  handleResumeUpload,
  async (req: Request, res: Response) => {
    if (req.user!.role !== "CANDIDATE") {
      await safeUnlink(req.file?.path);
      res.status(403).json({ error: "Only candidates can upload resume versions" });
      return;
    }

    const body = req.body as {
      title?: string;
      targetRole?: string;
      atsScore?: string | number;
      primarySkills?: string | string[];
    };

    const title = body.title?.trim();
    if (!title) {
      await safeUnlink(req.file?.path);
      res.status(400).json({ error: "Resume title is required" });
      return;
    }
    if (title.length > 160) {
      await safeUnlink(req.file?.path);
      res.status(400).json({ error: "Resume title is too long (max 160 characters)" });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: "Resume file (.pdf, .doc, .docx) is required" });
      return;
    }

    try {
      const extension = path.extname(req.file.originalname).toLowerCase();
      if (!(await hasValidFileSignature(req.file.path, extension))) {
        await safeUnlink(req.file.path);
        res.status(400).json({
          error: "The uploaded file content does not match a PDF or Word document",
        });
        return;
      }

      const candidateId = await ensureCandidateProfileId(req.user!);
      if (!candidateId) {
        await safeUnlink(req.file?.path);
        res.status(404).json({ error: "Candidate profile not found" });
        return;
      }

      const file = req.file;
      const fileName = file.originalname;
      const fileUrl = `/uploads/${file.filename}`;
      const fileSize = `${Math.max(0.1, file.size / (1024 * 1024)).toFixed(1)} MB`;

      let primarySkills: string[] = [];
      if (Array.isArray(body.primarySkills)) {
        primarySkills = body.primarySkills;
      } else if (typeof body.primarySkills === "string" && body.primarySkills.trim()) {
        try {
          const parsed = JSON.parse(body.primarySkills);
          if (Array.isArray(parsed)) primarySkills = parsed.map(String);
        } catch {
          primarySkills = body.primarySkills
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        }
      }

      // Number("") is 0, which used to overwrite a real AI score with zero.
      const rawScore = body.atsScore;
      const hasExplicitScore =
        rawScore !== undefined &&
        rawScore !== null &&
        String(rawScore).trim() !== "";
      const parsedScore = hasExplicitScore ? Number(rawScore) : Number.NaN;
      const extractedText = await extractTextFromFile(file.path, fileName);
      const settings = await getEffectiveAISettings(req.user!.organizationId);
      const aiParsed = await parseResumeWithAI(
        extractedText,
        body.targetRole?.trim() || title,
        settings,
      );

      if (primarySkills.length === 0 && aiParsed.skills.length > 0) {
        primarySkills = aiParsed.skills;
      }

      const atsScore =
        Number.isFinite(parsedScore) && parsedScore >= 0 && parsedScore <= 100
          ? Math.round(parsedScore)
          : aiParsed.atsScore;

      const resume = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidateId} FOR UPDATE`;

        const existingCount = await tx.resumeVersion.count({
          where: { candidateId },
        });
        if (existingCount >= 5) {
          throw new ResumeLimitError();
        }

        const created = await tx.resumeVersion.create({
          data: {
            candidateId,
            title,
            fileName,
            fileUrl,
            fileSize,
            targetRole: body.targetRole?.trim() || aiParsed.headline || "General",
            atsScore,
            isDefault: existingCount === 0,
            primarySkills,
            extractedText: extractedText.slice(0, 25000),
          },
        });

        const currentProfile = await tx.candidateProfile.findUnique({
          where: { id: candidateId },
          select: { skills: true, summary: true, headline: true },
        });
        if (currentProfile) {
          const mergedSkills = Array.from(
            new Set([...currentProfile.skills, ...primarySkills]),
          ).slice(0, 40);
          await tx.candidateProfile.update({
            where: { id: candidateId },
            data: {
              resumeText: extractedText.slice(0, 25000),
              skills: mergedSkills,
              ...(currentProfile.summary ? {} : { summary: aiParsed.summary }),
              ...(currentProfile.headline === "Open to opportunities" && aiParsed.headline
                ? { headline: aiParsed.headline }
                : {}),
              parsedMetaJson: {
                provider: aiParsed.provider,
                parsedAt: new Date().toISOString(),
              },
            },
          });
        }

        return created;
      });

      void indexCandidateResume({
        candidateId,
        resumeId: resume.id,
        text: extractedText,
        skills: primarySkills,
        headline: aiParsed.headline,
        organizationId: req.user!.organizationId,
      }).catch(() => undefined);

      res.status(201).json({ resume, parsed: aiParsed });
    } catch (err) {
      await safeUnlink(req.file?.path);
      if (err instanceof ResumeLimitError) {
        res.status(400).json({ error: err.message });
        return;
      }
      handleRouteError(res, err, "resumes/upload");
    }
  },
);

router.get("/:id/download", requireAuth, async (req: Request, res: Response) => {
  const resumeId = String(req.params.id);

  try {
    const resume = await prisma.resumeVersion.findUnique({
      where: { id: resumeId },
      include: {
        candidate: { select: { id: true, userId: true } },
      },
    });

    if (!resume) {
      res.status(404).json({ error: "Resume not found" });
      return;
    }

    const user = req.user!;
    const isSuperAdmin = user.role === "SUPER_ADMIN";
    const isOwningCandidate = resume.candidate.userId === user.id;

    let isAuthorizedEmployer = false;
    if (!isSuperAdmin && !isOwningCandidate && user.role !== "CANDIDATE" && user.organizationId) {
      const app = await prisma.application.findFirst({
        where: {
          candidateId: resume.candidateId,
          job: { organizationId: user.organizationId },
        },
        select: { id: true },
      });
      isAuthorizedEmployer = Boolean(app);
    }

    if (!isSuperAdmin && !isOwningCandidate && !isAuthorizedEmployer) {
      res.status(403).json({ error: "You do not have permission to download this resume" });
      return;
    }

    if (!resume.fileUrl || !resume.fileUrl.startsWith("/uploads/")) {
      res.status(404).json({ error: "No uploaded file available for this resume" });
      return;
    }

    const diskPath = path.resolve(uploadsDir, path.basename(resume.fileUrl));
    if (!diskPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: "Invalid file path" });
      return;
    }

    try {
      await fs.promises.access(diskPath, fs.constants.R_OK);
    } catch {
      res.status(404).json({ error: "Resume file not found on disk" });
      return;
    }

    const downloadName = path.basename(resume.fileName || "resume.pdf").replace(/["\r\n]/g, "_");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `attachment; filename="${downloadName}"`);
    res.sendFile(diskPath);
  } catch (err) {
    handleRouteError(res, err, "resumes/download");
  }
});

router.patch("/:id/default", requireAuth, async (req: Request, res: Response) => {
  const resumeId = String(req.params.id);

  if (req.user!.role !== "CANDIDATE" && req.user!.role !== "SUPER_ADMIN") {
    res.status(403).json({ error: "Only candidates can modify resume versions" });
    return;
  }

  try {
    const candidateId =
      req.user!.role === "CANDIDATE"
        ? await resolveCandidateProfileId(req.user!)
        : null;
    if (req.user!.role === "CANDIDATE" && !candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }

    const existing = await prisma.resumeVersion.findUnique({
      where: { id: resumeId },
      select: { id: true, candidateId: true },
    });

    if (!existing) {
      res.status(404).json({ error: "Resume not found" });
      return;
    }

    if (req.user!.role !== "SUPER_ADMIN" && existing.candidateId !== candidateId) {
      res.status(403).json({ error: "You do not have permission to modify this resume" });
      return;
    }

    const targetCandidateId = existing.candidateId;
    const resume = await prisma.$transaction(async (tx) => {
      await tx.resumeVersion.updateMany({
        where: { candidateId: targetCandidateId },
        data: { isDefault: false },
      });

      return tx.resumeVersion.update({
        where: { id: resumeId },
        data: { isDefault: true },
      });
    });

    res.status(200).json({ resume });
  } catch (err) {
    handleRouteError(res, err, "resumes/set-default");
  }
});

router.delete("/:id", requireAuth, async (req: Request, res: Response) => {
  const resumeId = String(req.params.id);

  if (req.user!.role !== "CANDIDATE" && req.user!.role !== "SUPER_ADMIN") {
    res.status(403).json({ error: "Only candidates can delete resume versions" });
    return;
  }

  try {
    const candidateId =
      req.user!.role === "CANDIDATE"
        ? await resolveCandidateProfileId(req.user!)
        : null;
    if (req.user!.role === "CANDIDATE" && !candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }

    const existing = await prisma.resumeVersion.findUnique({
      where: { id: resumeId },
      select: { id: true, candidateId: true, fileUrl: true, isDefault: true },
    });

    if (!existing) {
      res.status(404).json({ error: "Resume not found" });
      return;
    }

    if (req.user!.role !== "SUPER_ADMIN" && existing.candidateId !== candidateId) {
      res.status(403).json({ error: "You do not have permission to delete this resume" });
      return;
    }

    // Deleting a resume used to null out Application.resumeId on every past
    // application, silently detaching it from hiring history (#21).
    const linkedApplications = await prisma.application.count({
      where: { resumeId },
    });
    // Nobody, including a platform admin, may detach a resume from the hiring
    // record it is attached to.
    if (linkedApplications > 0) {
      res.status(409).json({
        error: `This resume is attached to ${linkedApplications} application${
          linkedApplications === 1 ? "" : "s"
        } in hiring history and cannot be deleted. Set another resume as default instead.`,
      });
      return;
    }

    const deleted = await prisma.$transaction(async (tx) => {
      const removed = await tx.resumeVersion.delete({
        where: { id: resumeId },
      });

      if (existing.isDefault) {
        const newestRemaining = await tx.resumeVersion.findFirst({
          where: { candidateId: existing.candidateId },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        if (newestRemaining) {
          await tx.resumeVersion.update({
            where: { id: newestRemaining.id },
            data: { isDefault: true },
          });
        }
      }

      return removed;
    });

    if (deleted.fileUrl && deleted.fileUrl.startsWith("/uploads/")) {
      const diskPath = path.resolve(
        uploadsDir,
        path.basename(deleted.fileUrl),
      );
      if (diskPath.startsWith(uploadsDir + path.sep)) {
        await safeUnlink(diskPath);
      }
    }

    res.status(200).json({ ok: true, id: resumeId });
  } catch (err) {
    handleRouteError(res, err, "resumes/delete");
  }
});

export default router;
