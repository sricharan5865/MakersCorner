import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "./prisma";
import { revokeAllUserSessions } from "../middleware/auth";

export interface DeletionRunSummary {
  checked: number;
  completed: number;
  errors: number;
}

const UPLOADS_DIR = path.resolve(__dirname, "../../uploads");

async function unlinkLocalUpload(fileUrl: string): Promise<void> {
  if (!fileUrl || !fileUrl.startsWith("/uploads/")) return;
  const relativePath = fileUrl.slice("/uploads/".length);
  if (!relativePath) return;
  const resolvedPath = path.resolve(UPLOADS_DIR, relativePath);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) return;
  try {
    await fs.promises.unlink(resolvedPath);
  } catch (err: unknown) {
    const code =
      err && typeof err === "object" && "code" in err
        ? (err as { code?: unknown }).code
        : undefined;
    if (code !== "ENOENT") {
      console.warn("[deletion-worker] Failed to unlink uploaded file", fileUrl, err);
    }
  }
}

/**
 * Executes due 30-day scheduled account deletion requests (S-006, S-007, S-008).
 * Atomically claims each request, anonymizes PII and user-authored content,
 * deletes candidate profile / sessions / OTPs and uploaded resume files,
 * marks request COMPLETED, and writes an audit log entry referencing only the SHA-256 email hash.
 */
export async function processDueDeletionRequests(): Promise<DeletionRunSummary> {
  const due = await prisma.deletionRequest.findMany({
    where: {
      status: "SCHEDULED",
      scheduledFor: { lte: new Date() },
    },
    take: 100,
    orderBy: { scheduledFor: "asc" },
  });

  let completed = 0;
  let errors = 0;

  for (const req of due) {
    // S-008: Atomically claim the scheduled request so concurrent workers cannot double-process it.
    const claimed = await prisma.deletionRequest.updateMany({
      where: { id: req.id, status: "SCHEDULED" },
      data: { status: "PROCESSING" },
    });
    if (claimed.count === 0) {
      continue;
    }

    try {
      const user = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { id: true, email: true, role: true },
      });

      if (!user || user.role === "SUPER_ADMIN") {
        await prisma.deletionRequest.update({
          where: { id: req.id },
          data: { status: "COMPLETED", completedAt: new Date() },
        });
        completed += 1;
        continue;
      }

      const anonymizedEmail = `deleted-${req.id}@redacted.invalid`;
      const randomPasswordHash = crypto.randomBytes(32).toString("hex");
      let resumeFileUrls: string[] = [];

      await prisma.$transaction(async (tx) => {
        // S-006: Collect uploaded resume file URLs before deleting candidate profile (cascades ResumeVersion).
        const resumeVersions = await tx.resumeVersion.findMany({
          where: { candidate: { userId: user.id } },
          select: { fileUrl: true },
        });
        resumeFileUrls = resumeVersions
          .map((rv) => rv.fileUrl)
          .filter((url): url is string => Boolean(url));

        await tx.loginOtp.deleteMany({ where: { userId: user.id } });
        await tx.userSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await tx.notification.deleteMany({ where: { userId: user.id } });

        // S-007: Anonymize user-authored messages, community posts/replies, and audit log actor links.
        await tx.message.updateMany({
          where: { senderId: user.id },
          data: { body: "[deleted by user]", senderId: null },
        });
        await tx.communityPost.updateMany({
          where: { authorId: user.id },
          data: { title: "[deleted by user]", body: "[deleted by user]" },
        });
        await tx.communityReply.updateMany({
          where: { authorId: user.id },
          data: { body: "[deleted by user]" },
        });
        await tx.auditLog.updateMany({
          where: { actorId: user.id },
          data: { actorId: null },
        });

        await tx.candidateProfile.deleteMany({ where: { userId: user.id } });
        await tx.user.update({
          where: { id: user.id },
          data: {
            email: anonymizedEmail,
            fullName: "Deleted User",
            passwordHash: randomPasswordHash,
            isActive: false,
            mfaEnabled: false,
            mfaSecretEncrypted: null,
            mfaRecoveryCodes: [],
            lastTotpStep: null,
            tokenVersion: { increment: 1 },
          },
        });
        await tx.deletionRequest.update({
          where: { id: req.id },
          data: { status: "COMPLETED", completedAt: new Date() },
        });
        await tx.auditLog.create({
          data: {
            actorId: null,
            action: "ACCOUNT_DELETION_COMPLETED",
            targetType: "User",
            targetId: user.id,
            metadata: { emailHash: req.emailHash, requestId: req.id },
          },
        });
      });

      // S-006: Remove local uploaded files only after the DB transaction commits.
      for (const fileUrl of resumeFileUrls) {
        await unlinkLocalUpload(fileUrl);
      }

      revokeAllUserSessions(user.id);
      completed += 1;
    } catch (err) {
      errors += 1;
      console.warn("[deletion-worker] Failed to process deletion request", req.id, err);
      // S-008: Revert status back to SCHEDULED so the request can be retried cleanly.
      try {
        await prisma.deletionRequest.updateMany({
          where: { id: req.id, status: "PROCESSING" },
          data: { status: "SCHEDULED" },
        });
      } catch (revertErr) {
        console.warn("[deletion-worker] Failed to revert deletion request status", req.id, revertErr);
      }
    }
  }

  return { checked: due.length, completed, errors };
}
