CREATE TABLE "CandidateSavedSearch" (
  "id" TEXT NOT NULL,
  "candidateId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "query" TEXT NOT NULL DEFAULT '',
  "location" TEXT NOT NULL DEFAULT '',
  "filters" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "sort" TEXT NOT NULL DEFAULT 'match',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CandidateSavedSearch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CandidateSavedSearch_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CandidateSavedSearch_candidateId_updatedAt_idx" ON "CandidateSavedSearch"("candidateId", "updatedAt");

CREATE TABLE "ExternalApplication" (
  "id" TEXT NOT NULL,
  "candidateId" TEXT NOT NULL,
  "company" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "url" TEXT NOT NULL DEFAULT '',
  "stage" TEXT NOT NULL DEFAULT 'Applied',
  "appliedAt" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExternalApplication_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExternalApplication_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ExternalApplication_candidateId_updatedAt_idx" ON "ExternalApplication"("candidateId", "updatedAt");

CREATE TABLE "ApplicationCheckIn" (
  "applicationId" TEXT NOT NULL,
  "requestedFields" TEXT[] NOT NULL,
  "requestMessage" TEXT NOT NULL DEFAULT '',
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "responseJson" JSONB NOT NULL DEFAULT '{}',
  "respondedAt" TIMESTAMP(3),
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT NOT NULL DEFAULT '',
  CONSTRAINT "ApplicationCheckIn_pkey" PRIMARY KEY ("applicationId"),
  CONSTRAINT "ApplicationCheckIn_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
