import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import prisma from "../lib/prisma";
import {
  buildAtsCvPlainText,
  computeAtsCvScore,
  generateAtsCvDocxBuffer,
} from "../services/atsCvDocxGenerator";
import {
  ensureCandidateProfileId,
  handleRouteError,
  resolveCandidateProfileId,
} from "../lib/routeHelpers";
import { EMPLOYER_ROLES } from "../lib/roles";
import { isCandidateDiscoverableToOrg } from "../lib/privacy";
import { requireAuth } from "../middleware/auth";
import { createRateLimiter, getClientIp } from "../middleware/rateLimit";
import { extractTextFromFile } from "../services/resumeParser";
import { extractSkillsHeuristic, getEffectiveAISettings, parseResumeWithAI } from "../services/aiProvider";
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
    const buffer = Buffer.alloc(16);
    const { bytesRead } = await handle.read(buffer, 0, 16, 0);
    if (bytesRead < 4) return false;

    if (extension === ".pdf") {
      return buffer.subarray(0, bytesRead).toString("latin1").includes("%PDF");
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

router.get("/autofill", requireAuth, async (req: Request, res: Response) => {
  if (req.user!.role !== "CANDIDATE") {
    res.status(403).json({ error: "Only candidates can autofill from their resume" });
    return;
  }

  try {
    const candidateId = await resolveCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }

    const [profile, latestResume] = await Promise.all([
      prisma.candidateProfile.findUnique({
        where: { id: candidateId },
        select: {
          headline: true,
          summary: true,
          phone: true,
          skills: true,
          resumeText: true,
        },
      }),
      prisma.resumeVersion.findFirst({
        where: { candidateId },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      }),
    ]);

    let rawText = (latestResume?.extractedText || profile?.resumeText || "").trim();
    const looksCorrupted =
      !rawText ||
      rawText.includes("endobj") ||
      rawText.includes("endstream") ||
      (rawText.slice(0, 400).match(/[^a-zA-Z0-9\s.,;:'"()\-/@+&]/g)?.length ?? 0) > 25;

    if (looksCorrupted && latestResume?.fileUrl?.startsWith("/uploads/")) {
      const diskPath = path.resolve(uploadsDir, path.basename(latestResume.fileUrl));
      if (diskPath.startsWith(uploadsDir + path.sep)) {
        const reExtracted = (await extractTextFromFile(diskPath, latestResume.fileName)).trim();
        rawText = reExtracted ? reExtracted.slice(0, 25000) : "";
      }
    }

    if (!latestResume && !rawText) {
      res.status(404).json({ error: "Upload a resume first to autofill your profile" });
      return;
    }

    const isReadableLine = (line: string): boolean => {
      if (line.length < 3 || line.length > 180) return false;
      const letters = (line.match(/[a-zA-Z]/g) ?? []).length;
      const symbols = (line.match(/[^a-zA-Z0-9\s.,;:'"()\-/@+&]/g) ?? []).length;
      return letters >= 4 && symbols <= 3 && letters / line.length >= 0.45;
    };

    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(isReadableLine);

    const skills = Array.from(
      new Set([
        ...(latestResume?.primarySkills ?? []),
        ...(profile?.skills ?? []),
        ...extractSkillsHeuristic(lines.join("\n")),
      ]),
    ).slice(0, 30);

    const phoneMatch = rawText.match(/(?:\+\d{1,3}[\s-]?)?\(?\d{3,5}\)?[\s.-]\d{3,4}[\s.-]\d{3,4}|\+\d{1,3}\d{10}\b|\b[6-9]\d{9}\b/);
    const extractedPhone = phoneMatch ? phoneMatch[0].trim() : "";

    // Deterministic Education extraction
    const degreePattern = /\b(B\.?Tech|M\.?Tech|B\.?Sc|M\.?Sc|BCA|MCA|MBA|BBA|Ph\.?D|Bachelor(?:'s)?|Master(?:'s)?|Diploma)\b/;
    const education: Array<{ level: string; degree: string; institute: string; year: string }> = [];
    for (let i = 0; i < lines.length && education.length < 3; i += 1) {
      if (degreePattern.test(lines[i])) {
        const yearMatch = (lines[i] + " " + (lines[i + 1] ?? "")).match(/\b(19|20)\d{2}\b/);
        const parts = lines[i].split(/\s[-–|@]\s|,\s*/);
        const institute = (parts[1] || (lines[i + 1] && isReadableLine(lines[i + 1]) ? lines[i + 1] : "")).slice(0, 80);
        education.push({
          level: /M\.?Tech|Master|MBA|MCA|M\.?Sc|Ph\.?D/i.test(lines[i]) ? "Post Graduation" : "Graduation / Diploma",
          degree: (parts[0] || lines[i]).slice(0, 80),
          institute,
          year: yearMatch ? yearMatch[0] : "",
        });
      }
    }

    // Deterministic Experience extraction near Experience/Employment headings
    const experience: Array<{ company: string; role: string; period: string; impact: string }> = [];
    const expHeaderIdx = lines.findIndex((l) => /^(work\s+)?(experience|employment|career\s+history)\b/i.test(l));
    if (expHeaderIdx !== -1) {
      const periodPattern = /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{4})\s*[-–to]+\s*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{4}|Present|Current)\b/i;
      for (let i = expHeaderIdx + 1; i < Math.min(lines.length, expHeaderIdx + 25) && experience.length < 4; i += 1) {
        if (/^(education|skills|projects|certifications)\b/i.test(lines[i])) break;
        const pMatch = lines[i].match(periodPattern);
        if (pMatch) {
          const cleanTitle = lines[i].replace(periodPattern, "").replace(/[|–-]+$/, "").trim();
          const prevLine = i > expHeaderIdx + 1 ? lines[i - 1] : "";
          const titleSource = cleanTitle || prevLine;
          const [rolePart, companyPart] = titleSource.split(/\s+at\s+|\s*[-–|@]\s*/i);
          experience.push({
            role: (rolePart || titleSource || "Engineer").slice(0, 80),
            company: (companyPart || "").slice(0, 80),
            period: pMatch[0],
            impact: lines[i + 1] && !periodPattern.test(lines[i + 1]) ? lines[i + 1].slice(0, 200) : "",
          });
        }
      }
    }

    res.status(200).json({
      sourceResumeTitle: latestResume?.title || latestResume?.fileName || "Uploaded Resume",
      headline: latestResume?.targetRole && latestResume.targetRole !== "General"
        ? latestResume.targetRole
        : profile?.headline || "",
      summary: profile?.summary || "",
      phone: profile?.phone || extractedPhone,
      skills,
      education,
      experience,
    });
  } catch (err) {
    handleRouteError(res, err, "resumes/autofill");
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

      // BUG-039: Never trust candidate-supplied atsScore; always use AI-computed score.
      const atsScore = aiParsed.atsScore;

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
          select: { skills: true, summary: true, headline: true, parsedMetaJson: true },
        });
        if (currentProfile) {
          const mergedSkills = Array.from(
            new Set([...currentProfile.skills, ...primarySkills]),
          ).slice(0, 40);
          const existingMeta =
            currentProfile.parsedMetaJson &&
            typeof currentProfile.parsedMetaJson === "object" &&
            !Array.isArray(currentProfile.parsedMetaJson)
              ? (currentProfile.parsedMetaJson as Record<string, unknown>)
              : {};
          await tx.candidateProfile.update({
            where: { id: candidateId },
            data: {
              resumeText: extractedText.slice(0, 25000),
              skills: mergedSkills,
              ...(currentProfile.summary ? {} : { summary: aiParsed.summary }),
              ...(currentProfile.headline === "Open to opportunities" && aiParsed.headline
                ? { headline: aiParsed.headline }
                : {}),
              parsedMetaJson: JSON.parse(
                JSON.stringify({
                  ...existingMeta,
                  provider: aiParsed.provider,
                  parsedAt: new Date().toISOString(),
                }),
              ),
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

async function authorizeResumeRead(req: Request, resumeId: string) {
  const resume = await prisma.resumeVersion.findUnique({
    where: { id: resumeId },
    include: {
      candidate: { select: { id: true, userId: true, parsedMetaJson: true } },
    },
  });

  if (!resume) {
    return { status: 404 as const, error: "Resume not found" };
  }

  const user = req.user!;
  const isSuperAdmin = user.role === "SUPER_ADMIN";
  const isOwningCandidate = resume.candidate.userId === user.id;

  let isAuthorizedEmployer = false;
  if (!isSuperAdmin && !isOwningCandidate && user.role !== "CANDIDATE" && user.organizationId) {
    const [orgLink, callerOrg] = await Promise.all([
      prisma.candidateProfile.findFirst({
        where: {
          id: resume.candidateId,
          OR: [
            { applications: { some: { job: { organizationId: user.organizationId } } } },
            { messageThreads: { some: { organizationId: user.organizationId } } },
          ],
        },
        select: { id: true },
      }),
      prisma.organization.findUnique({
        where: { id: user.organizationId },
        select: { name: true },
      }),
    ]);

    if (orgLink) {
      isAuthorizedEmployer = true;
    } else {
      const candPrivacy = await prisma.candidateProfile.findUnique({
        where: { id: resume.candidateId },
        select: { privacyJson: true },
      });
      isAuthorizedEmployer = isCandidateDiscoverableToOrg(candPrivacy?.privacyJson, callerOrg?.name, {
        requireDirectView: true,
      });
    }
  }

  if (!isSuperAdmin && !isOwningCandidate && !isAuthorizedEmployer) {
    return { status: 403 as const, error: "You do not have permission to access this resume" };
  }

  return { status: 200 as const, resume, isOwningCandidate, user };
}

router.get("/:id/preview", requireAuth, async (req: Request, res: Response) => {
  const resumeId = String(req.params.id);
  try {
    const auth = await authorizeResumeRead(req, resumeId);
    if (auth.status !== 200) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const { resume } = auth;
    const ext = path.extname(resume.fileName || "").toLowerCase();
    const isPdf = ext === ".pdf";
    const meta =
      resume.candidate.parsedMetaJson &&
      typeof resume.candidate.parsedMetaJson === "object" &&
      !Array.isArray(resume.candidate.parsedMetaJson)
        ? (resume.candidate.parsedMetaJson as Record<string, unknown>)
        : {};
    const hasFile = Boolean(resume.fileUrl && resume.fileUrl.startsWith("/uploads/"));
    let fileExistsOnDisk = false;
    if (hasFile) {
      const diskPath = path.resolve(uploadsDir, path.basename(resume.fileUrl));
      if (diskPath.startsWith(uploadsDir + path.sep)) {
        try {
          await fs.promises.access(diskPath, fs.constants.R_OK);
          fileExistsOnDisk = true;
        } catch {
          fileExistsOnDisk = false;
        }
      }
    }

    const extractedText = resume.extractedText || "";
    const needsOcr = meta.needsOcr === true || (isPdf && !extractedText.trim());

    res.setHeader("Cache-Control", "private, no-store");
    res.status(200).json({
      id: resume.id,
      title: resume.title,
      fileName: resume.fileName,
      fileSize: resume.fileSize,
      ext,
      isPdf,
      needsOcr,
      hasFile: fileExistsOnDisk,
      extractedText,
      updatedAt: resume.updatedAt,
    });
  } catch (err) {
    handleRouteError(res, err, "resumes/preview");
  }
});

router.get("/:id/download", requireAuth, async (req: Request, res: Response) => {
  const resumeId = String(req.params.id);
  const inline = String(req.query.inline ?? "") === "1";

  try {
    const auth = await authorizeResumeRead(req, resumeId);
    if (auth.status !== 200) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const { resume, isOwningCandidate, user } = auth;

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

    if (!isOwningCandidate && !inline) {
      await prisma.auditLog.create({
        data: {
          actorId: user.id,
          action: "RESUME_DOWNLOADED",
          targetType: "ResumeVersion",
          targetId: resume.id,
          metadata: {
            candidateId: resume.candidateId,
            organizationId: user.organizationId ?? null,
            actorEmail: user.email,
            fileName: resume.fileName,
          },
        },
      }).catch(() => undefined);
    }

    const downloadName = path.basename(resume.fileName || "resume.pdf").replace(/["\r\n]/g, "_");
    const ext = path.extname(downloadName).toLowerCase();
    if (ext === ".pdf") {
      res.setHeader("Content-Type", "application/pdf");
    } else if (ext === ".docx") {
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
    } else if (ext === ".doc") {
      res.setHeader("Content-Type", "application/msword");
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="${downloadName}"`,
    );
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

const atsCvSchema = z.object({
  templateId: z.enum(["canva-navy", "ats-classic", "modern-cerulean", "campus-fresher"]).optional(),
  title: z.string().trim().max(120).optional(),
  targetRole: z.string().trim().max(120).optional(),
  fullName: z.string().trim().min(1, "Full name is required").max(120),
  headline: z.string().trim().max(160).optional(),
  email: z.string().trim().email("Valid email is required").max(160),
  phone: z.string().trim().max(40).optional(),
  location: z.string().trim().max(120).optional(),
  linkedin: z.string().trim().max(240).optional(),
  portfolio: z.string().trim().max(240).optional(),
  summary: z.string().trim().max(4000).default(""),
  skills: z.array(z.string().trim().max(80)).max(50).default([]),
  softSkills: z.array(z.string().trim().max(80)).max(30).optional(),
  languages: z.array(z.string().trim().max(60)).max(15).optional(),
  experience: z
    .array(
      z.object({
        role: z.string().trim().max(120).default(""),
        company: z.string().trim().max(120).default(""),
        location: z.string().trim().max(120).optional(),
        period: z.string().trim().max(80).default(""),
        bullets: z.array(z.string().trim().max(400)).max(15).default([]),
      }),
    )
    .max(20)
    .default([]),
  internships: z
    .array(
      z.object({
        role: z.string().trim().max(120).default(""),
        company: z.string().trim().max(120).default(""),
        location: z.string().trim().max(120).optional(),
        period: z.string().trim().max(80).default(""),
        bullets: z.array(z.string().trim().max(400)).max(15).default([]),
      }),
    )
    .max(15)
    .optional(),
  education: z
    .array(
      z.object({
        degree: z.string().trim().max(140).default(""),
        institution: z.string().trim().max(160).default(""),
        year: z.string().trim().max(40).default(""),
        score: z.string().trim().max(40).optional(),
      }),
    )
    .max(10)
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string().trim().max(140).default(""),
        description: z.string().trim().max(600).default(""),
        link: z.string().trim().max(240).optional(),
      }),
    )
    .max(15)
    .optional(),
  certifications: z.array(z.string().trim().max(160)).max(20).optional(),
  setAsDefault: z.boolean().optional(),
});

router.post("/build-download", requireAuth, async (req: Request, res: Response) => {
  const parsed = atsCvSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid CV payload" });
    return;
  }

  try {
    const buffer = generateAtsCvDocxBuffer(parsed.data);
    const safeName = parsed.data.fullName
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "ATS_Resume";
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}_ATS_CV.docx"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(buffer);
  } catch (err) {
    handleRouteError(res, err, "resumes/build-download");
  }
});

router.post("/build", requireAuth, resumeUploadLimiter, async (req: Request, res: Response) => {
  if (req.user!.role !== "CANDIDATE") {
    res.status(403).json({ error: "Only candidates can save built resumes to a resume vault" });
    return;
  }
  const parsed = atsCvSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid CV payload" });
    return;
  }

  let savedDiskPath: string | null = null;
  try {
    const candidateId = await ensureCandidateProfileId(req.user!);
    if (!candidateId) {
      res.status(404).json({ error: "Candidate profile not found" });
      return;
    }
    const cv = parsed.data;
    const buffer = generateAtsCvDocxBuffer(cv);
    const plainText = buildAtsCvPlainText(cv);
    const atsScore = computeAtsCvScore(cv);
    const primarySkills = Array.from(
      new Set(cv.skills.map((s) => s.trim()).filter(Boolean)),
    ).slice(0, 30);

    const filename = `${crypto.randomUUID()}.docx`;
    savedDiskPath = path.resolve(uploadsDir, filename);
    fs.mkdirSync(uploadsDir, { recursive: true });
    await fs.promises.writeFile(savedDiskPath, buffer);

    const safeBase =
      cv.fullName
        .replace(/[^a-zA-Z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "") || "ATS_Resume";
    const fileName = `${safeBase}_ATS_CV.docx`;
    const fileSize = `${Math.max(1, Math.round(buffer.length / 1024))} KB`;
    const title = cv.title?.trim() || `${cv.targetRole?.trim() || cv.headline?.trim() || "ATS"} CV`;

    const resume = await prisma.$transaction(async (tx) => {
      // Serialize concurrent builds per candidate so the 5-resume cap & single default invariant hold.
      await tx.$queryRaw`SELECT id FROM "CandidateProfile" WHERE id = ${candidateId} FOR UPDATE`;
      const existing = await tx.resumeVersion.findMany({
        where: { candidateId },
        select: { id: true, isDefault: true },
      });
      if (existing.length >= 5) {
        throw new ResumeLimitError();
      }
      const makeDefault = Boolean(cv.setAsDefault) || existing.length === 0;
      if (makeDefault) {
        await tx.resumeVersion.updateMany({
          where: { candidateId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const created = await tx.resumeVersion.create({
        data: {
          candidateId,
          title,
          fileName,
          fileUrl: `/uploads/${filename}`,
          fileSize,
          targetRole: cv.targetRole?.trim() || cv.headline?.trim() || "",
          atsScore,
          isDefault: makeDefault,
          primarySkills,
          extractedText: plainText.slice(0, 25000),
        },
      });

      const currentProfile = await tx.candidateProfile.findUnique({
        where: { id: candidateId },
        select: { skills: true, summary: true, headline: true },
      });
      if (currentProfile) {
        const mergedSkills = Array.from(
          new Set([...(currentProfile.skills ?? []), ...primarySkills]),
        ).slice(0, 30);
        await tx.candidateProfile.update({
          where: { id: candidateId },
          data: {
            resumeText: plainText.slice(0, 25000),
            skills: mergedSkills,
            ...(currentProfile.summary ? {} : { summary: cv.summary.trim().slice(0, 600) }),
            ...(currentProfile.headline === "Open to opportunities" && cv.headline?.trim()
              ? { headline: cv.headline.trim() }
              : {}),
          },
        });
      }

      return created;
    });

    void indexCandidateResume({
      candidateId,
      resumeId: resume.id,
      text: plainText,
      skills: primarySkills,
      headline: cv.headline?.trim() || cv.targetRole?.trim() || "",
      organizationId: req.user!.organizationId,
    }).catch(() => undefined);

    res.status(201).json({ resume, atsScore });
  } catch (err) {
    await safeUnlink(savedDiskPath);
    if (err instanceof ResumeLimitError) {
      res.status(400).json({ error: err.message });
      return;
    }
    handleRouteError(res, err, "resumes/build");
  }
});

export default router;
