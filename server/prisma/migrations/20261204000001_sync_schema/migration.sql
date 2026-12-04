-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrgStatus" ADD VALUE 'PENDING_APPROVAL';
ALTER TYPE "OrgStatus" ADD VALUE 'REJECTED';

-- DropForeignKey
ALTER TABLE "InterviewFeedback" DROP CONSTRAINT "InterviewFeedback_reviewerId_fkey";

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "aiDecision" TEXT NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "discrepanciesJson" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "formAnswersJson" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "scoreBreakdown" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "trackingId" TEXT,
ALTER COLUMN "matchScore" SET DEFAULT 0;

-- AlterTable
ALTER TABLE "CandidateProfile" ADD COLUMN     "expectedCtcLakhs" DOUBLE PRECISION,
ADD COLUMN     "experienceYears" DOUBLE PRECISION,
ADD COLUMN     "hrQuestionsJson" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "noticePeriodDays" INTEGER,
ADD COLUMN     "parsedMetaJson" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "phone" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "resumeText" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "technicalQuestionsJson" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "workStatus" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Interview" ADD COLUMN     "candidateId" TEXT,
ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "InterviewFeedback" ALTER COLUMN "reviewerId" SET NOT NULL,
ALTER COLUMN "technicalScore" DROP NOT NULL,
ALTER COLUMN "technicalScore" DROP DEFAULT,
ALTER COLUMN "problemSolvingScore" DROP NOT NULL,
ALTER COLUMN "problemSolvingScore" DROP DEFAULT,
ALTER COLUMN "communicationScore" DROP NOT NULL,
ALTER COLUMN "communicationScore" DROP DEFAULT,
ALTER COLUMN "cultureScore" DROP NOT NULL,
ALTER COLUMN "cultureScore" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "applicationDeadline" TIMESTAMP(3),
ADD COLUMN     "checklistJson" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "customFieldsJson" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "experience" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "hiringManager" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "jobEmbedding" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "openings" INTEGER NOT NULL DEFAULT 1,
ALTER COLUMN "salaryMin" SET DEFAULT 0,
ALTER COLUMN "salaryMax" SET DEFAULT 0,
ALTER COLUMN "salaryDisplay" SET DEFAULT '';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "senderId" TEXT;

-- AlterTable
ALTER TABLE "MessageThread" DROP COLUMN "autoPaused";

-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "applicationId" TEXT,
ADD COLUMN     "candidateId" TEXT;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "rejectionReason" TEXT,
ALTER COLUMN "seatsUsed" SET DEFAULT 0;

-- AlterTable
ALTER TABLE "ResumeVersion" ADD COLUMN     "extractedText" TEXT NOT NULL DEFAULT '',
ALTER COLUMN "atsScore" DROP NOT NULL,
ALTER COLUMN "atsScore" DROP DEFAULT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ResumeChunk" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "resumeId" TEXT,
    "section" TEXT NOT NULL DEFAULT 'general',
    "text" TEXT NOT NULL,
    "embedding" JSONB NOT NULL DEFAULT '[]',
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResumeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AISettings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "activeProvider" TEXT NOT NULL DEFAULT 'ollama',
    "ollamaUrl" TEXT NOT NULL DEFAULT 'http://127.0.0.1:11434',
    "ollamaModel" TEXT NOT NULL DEFAULT 'llama3.2:3b',
    "geminiApiKey" TEXT NOT NULL DEFAULT '',
    "openaiApiKey" TEXT NOT NULL DEFAULT '',
    "claudeApiKey" TEXT NOT NULL DEFAULT '',
    "imapHost" TEXT NOT NULL DEFAULT '',
    "imapPort" INTEGER NOT NULL DEFAULT 993,
    "imapUser" TEXT NOT NULL DEFAULT '',
    "imapPass" TEXT NOT NULL DEFAULT '',
    "smtpHost" TEXT NOT NULL DEFAULT '',
    "smtpPort" INTEGER NOT NULL DEFAULT 587,
    "smtpSecure" BOOLEAN NOT NULL DEFAULT false,
    "smtpUser" TEXT NOT NULL DEFAULT '',
    "smtpPass" TEXT NOT NULL DEFAULT '',
    "smtpFrom" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AISettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourcedEmail" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "messageId" TEXT NOT NULL,
    "fromEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Other',
    "candidateId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Processed',
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourcedEmail_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformIntegration" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "authType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Available',
    "webhookUrl" TEXT,
    "apiKeyHint" TEXT,
    "syncCadence" TEXT NOT NULL DEFAULT 'Realtime Event Streaming (Webhook Push)',
    "lastSyncAt" TIMESTAMP(3),
    "eventsCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformIntegration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailTemplate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "candidateId" TEXT,
    "toEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "templateKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngestionLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "source" TEXT NOT NULL,
    "fileName" TEXT,
    "candidateId" TEXT,
    "status" TEXT NOT NULL,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IngestionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Referral" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "jobId" TEXT,
    "referrerName" TEXT NOT NULL,
    "referrerEmail" TEXT NOT NULL,
    "candidateName" TEXT NOT NULL,
    "candidateEmail" TEXT NOT NULL,
    "candidatePhone" TEXT,
    "referralCode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "bonusAmount" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Referral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlgorithmConfig" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "skillWeight" INTEGER NOT NULL DEFAULT 40,
    "semanticWeight" INTEGER NOT NULL DEFAULT 25,
    "experienceWeight" INTEGER NOT NULL DEFAULT 15,
    "locationWeight" INTEGER NOT NULL DEFAULT 10,
    "salaryWeight" INTEGER NOT NULL DEFAULT 10,
    "autoShortlistThreshold" INTEGER NOT NULL DEFAULT 80,
    "interviewThreshold" INTEGER NOT NULL DEFAULT 65,
    "autoRejectThreshold" INTEGER NOT NULL DEFAULT 35,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlgorithmConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutreachCampaign" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "jobId" TEXT,
    "name" TEXT NOT NULL,
    "targetSegment" TEXT NOT NULL,
    "filtersJson" JSONB NOT NULL DEFAULT '{}',
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "repliedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutreachCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutreachRecipient" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "candidateId" TEXT,
    "candidateName" TEXT NOT NULL,
    "candidateEmail" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "error" TEXT,
    "replyText" TEXT,
    "repliedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutreachRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResumeChunk_candidateId_idx" ON "ResumeChunk"("candidateId");

-- CreateIndex
CREATE INDEX "ResumeChunk_resumeId_idx" ON "ResumeChunk"("resumeId");

-- CreateIndex
CREATE UNIQUE INDEX "AISettings_organizationId_key" ON "AISettings"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "SourcedEmail_messageId_key" ON "SourcedEmail"("messageId");

-- CreateIndex
CREATE INDEX "SourcedEmail_organizationId_idx" ON "SourcedEmail"("organizationId");

-- CreateIndex
CREATE INDEX "SourcedEmail_category_idx" ON "SourcedEmail"("category");

-- CreateIndex
CREATE UNIQUE INDEX "EmailTemplate_organizationId_key_key" ON "EmailTemplate"("organizationId", "key");

-- CreateIndex
CREATE INDEX "EmailLog_organizationId_idx" ON "EmailLog"("organizationId");

-- CreateIndex
CREATE INDEX "IngestionLog_organizationId_idx" ON "IngestionLog"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Referral_referralCode_key" ON "Referral"("referralCode");

-- CreateIndex
CREATE INDEX "Referral_organizationId_idx" ON "Referral"("organizationId");

-- CreateIndex
CREATE INDEX "AlgorithmConfig_organizationId_idx" ON "AlgorithmConfig"("organizationId");

-- CreateIndex
CREATE INDEX "OutreachCampaign_organizationId_idx" ON "OutreachCampaign"("organizationId");

-- CreateIndex
CREATE INDEX "OutreachRecipient_campaignId_idx" ON "OutreachRecipient"("campaignId");

-- CreateIndex
CREATE INDEX "OutreachRecipient_candidateEmail_idx" ON "OutreachRecipient"("candidateEmail");

-- CreateIndex
CREATE UNIQUE INDEX "Application_trackingId_key" ON "Application"("trackingId");

-- CreateIndex
CREATE INDEX "Application_jobId_idx" ON "Application"("jobId");

-- CreateIndex
CREATE INDEX "Application_candidateId_idx" ON "Application"("candidateId");

-- CreateIndex
CREATE INDEX "Application_resumeId_idx" ON "Application"("resumeId");

-- CreateIndex
CREATE INDEX "Application_stage_idx" ON "Application"("stage");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog"("actorId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_idx" ON "AuditLog"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "Interview_organizationId_idx" ON "Interview"("organizationId");

-- CreateIndex
CREATE INDEX "Interview_applicationId_idx" ON "Interview"("applicationId");

-- CreateIndex
CREATE INDEX "Interview_candidateId_idx" ON "Interview"("candidateId");

-- CreateIndex
CREATE INDEX "Interview_scheduledAt_idx" ON "Interview"("scheduledAt");

-- CreateIndex
CREATE INDEX "Interview_status_idx" ON "Interview"("status");

-- CreateIndex
CREATE INDEX "InterviewFeedback_interviewId_idx" ON "InterviewFeedback"("interviewId");

-- CreateIndex
CREATE INDEX "InterviewFeedback_reviewerId_idx" ON "InterviewFeedback"("reviewerId");

-- CreateIndex
CREATE UNIQUE INDEX "InterviewFeedback_interviewId_reviewerId_key" ON "InterviewFeedback"("interviewId", "reviewerId");

-- CreateIndex
CREATE INDEX "InterviewerAvailability_interviewerId_idx" ON "InterviewerAvailability"("interviewerId");

-- CreateIndex
CREATE INDEX "InterviewerAvailability_organizationId_idx" ON "InterviewerAvailability"("organizationId");

-- CreateIndex
CREATE INDEX "InterviewerAvailability_date_idx" ON "InterviewerAvailability"("date");

-- CreateIndex
CREATE INDEX "Job_organizationId_idx" ON "Job"("organizationId");

-- CreateIndex
CREATE INDEX "Job_status_idx" ON "Job"("status");

-- CreateIndex
CREATE INDEX "Message_threadId_idx" ON "Message"("threadId");

-- CreateIndex
CREATE INDEX "Message_senderId_idx" ON "Message"("senderId");

-- CreateIndex
CREATE INDEX "MessageThread_candidateId_idx" ON "MessageThread"("candidateId");

-- CreateIndex
CREATE INDEX "MessageThread_organizationId_idx" ON "MessageThread"("organizationId");

-- CreateIndex
CREATE INDEX "Offer_organizationId_idx" ON "Offer"("organizationId");

-- CreateIndex
CREATE INDEX "Offer_jobId_idx" ON "Offer"("jobId");

-- CreateIndex
CREATE INDEX "Offer_candidateId_idx" ON "Offer"("candidateId");

-- CreateIndex
CREATE INDEX "Offer_applicationId_idx" ON "Offer"("applicationId");

-- CreateIndex
CREATE INDEX "ResumeVersion_candidateId_idx" ON "ResumeVersion"("candidateId");

-- CreateIndex
CREATE INDEX "TimeSlot_availabilityId_idx" ON "TimeSlot"("availabilityId");

-- CreateIndex
CREATE INDEX "TimeSlot_bookedByCandidateId_idx" ON "TimeSlot"("bookedByCandidateId");

-- CreateIndex
CREATE UNIQUE INDEX "TimeSlot_availabilityId_startTime_key" ON "TimeSlot"("availabilityId", "startTime");

-- CreateIndex
CREATE INDEX "User_organizationId_idx" ON "User"("organizationId");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- AddForeignKey
ALTER TABLE "ResumeChunk" ADD CONSTRAINT "ResumeChunk_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResumeChunk" ADD CONSTRAINT "ResumeChunk_resumeId_fkey" FOREIGN KEY ("resumeId") REFERENCES "ResumeVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "CandidateProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewFeedback" ADD CONSTRAINT "InterviewFeedback_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "CandidateProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlgorithmConfig" ADD CONSTRAINT "AlgorithmConfig_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutreachRecipient" ADD CONSTRAINT "OutreachRecipient_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "OutreachCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
