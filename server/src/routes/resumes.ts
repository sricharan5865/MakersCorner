import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import prisma from "../lib/prisma";
import {
  handleRouteError,
  resolveCandidateProfileId,
} from "../lib/routeHelpers";
import { requireAuth } from "../middleware/auth";
import { extractTextFromFile } from "../services/resumeParser";
import { getEffectiveAISettings, parseResumeWithAI } from "../services/aiProvider";
import { indexCandidateResume } from "../services/ragSearch";

const router = Router();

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
    const EMPLOYER_ROLES = new Set([
      "RECRUITER",
      "HIRING_MANAGER",
      "INTERVIEWER",
      "COMPANY_ADMIN",
    ]);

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
      res.status(200).json({ resumes });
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
      res.status(200).json({ resumes });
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

    if (!req.file) {
      res.status(400).json({ error: "Resume file (.pdf, .doc, .docx) is required" });
      return;
    }

    try {
      const candidateId = await resolveCandidateProfileId(req.user!);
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

      const parsedScore = Number(body.atsScore);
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
