CREATE TABLE "CareerPlan" (
  "candidateId" TEXT NOT NULL,
  "targetRole" TEXT NOT NULL,
  "targetDate" TEXT NOT NULL DEFAULT '',
  "milestones" JSONB NOT NULL DEFAULT '[]',
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CareerPlan_pkey" PRIMARY KEY ("candidateId"),
  CONSTRAINT "CareerPlan_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "CareerPlanUpdate" (
  "id" TEXT NOT NULL,
  "candidateId" TEXT NOT NULL,
  "completed" INTEGER NOT NULL,
  "total" INTEGER NOT NULL,
  "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CareerPlanUpdate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CareerPlanUpdate_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "CareerPlan"("candidateId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CareerPlanUpdate_candidateId_createdAt_idx" ON "CareerPlanUpdate"("candidateId", "createdAt");
