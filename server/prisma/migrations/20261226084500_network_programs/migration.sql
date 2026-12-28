BEGIN;
-- CreateTable
CREATE TABLE "NetworkProgram" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "description" TEXT NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "acceptedBy" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT NOT NULL DEFAULT '',
    "candidateReward" INTEGER,
    "employerReward" INTEGER,
    "payoutReference" TEXT,

    CONSTRAINT "NetworkProgram_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkGroup" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "segment" TEXT NOT NULL DEFAULT '',
    "code" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NetworkGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkOpening" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "minimumMatch" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NetworkOpening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkEnrollment" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'Requested',
    "availability" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NetworkEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerConversion" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "userId" TEXT,
    "audience" TEXT NOT NULL,
    "rewardPaise" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Submitted',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paymentRef" TEXT,
    "decision" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "PartnerConversion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkCase" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "conversionId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NetworkCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NetworkReply" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "fromAdmin" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NetworkReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NetworkProgram_status_acceptedAt_idx" ON "NetworkProgram"("status", "acceptedAt");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkProgram_organizationId_kind_key" ON "NetworkProgram"("organizationId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkGroup_code_key" ON "NetworkGroup"("code");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkGroup_programId_name_key" ON "NetworkGroup"("programId", "name");

-- CreateIndex
CREATE INDEX "NetworkOpening_jobId_idx" ON "NetworkOpening"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkOpening_groupId_jobId_key" ON "NetworkOpening"("groupId", "jobId");

-- CreateIndex
CREATE INDEX "NetworkEnrollment_candidateId_idx" ON "NetworkEnrollment"("candidateId");

-- CreateIndex
CREATE UNIQUE INDEX "NetworkEnrollment_groupId_candidateId_key" ON "NetworkEnrollment"("groupId", "candidateId");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerConversion_userId_key" ON "PartnerConversion"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerConversion_paymentRef_key" ON "PartnerConversion"("paymentRef");

-- CreateIndex
CREATE INDEX "PartnerConversion_groupId_status_idx" ON "PartnerConversion"("groupId", "status");

-- CreateIndex
CREATE INDEX "NetworkCase_ownerId_updatedAt_idx" ON "NetworkCase"("ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "NetworkCase_status_updatedAt_idx" ON "NetworkCase"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "NetworkReply_caseId_createdAt_idx" ON "NetworkReply"("caseId", "createdAt");

-- AddForeignKey
ALTER TABLE "NetworkProgram" ADD CONSTRAINT "NetworkProgram_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkGroup" ADD CONSTRAINT "NetworkGroup_programId_fkey" FOREIGN KEY ("programId") REFERENCES "NetworkProgram"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkOpening" ADD CONSTRAINT "NetworkOpening_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "NetworkGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkOpening" ADD CONSTRAINT "NetworkOpening_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkEnrollment" ADD CONSTRAINT "NetworkEnrollment_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "NetworkGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkEnrollment" ADD CONSTRAINT "NetworkEnrollment_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerConversion" ADD CONSTRAINT "PartnerConversion_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "NetworkGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerConversion" ADD CONSTRAINT "PartnerConversion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkCase" ADD CONSTRAINT "NetworkCase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkCase" ADD CONSTRAINT "NetworkCase_conversionId_fkey" FOREIGN KEY ("conversionId") REFERENCES "PartnerConversion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NetworkReply" ADD CONSTRAINT "NetworkReply_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "NetworkCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
