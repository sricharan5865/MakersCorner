CREATE TABLE "HiringPlan" (
  "jobId" TEXT NOT NULL,
  "targetHires" INTEGER NOT NULL,
  "targetDate" TEXT NOT NULL,
  "weeklyCapacity" INTEGER NOT NULL,
  "interviewToHire" DOUBLE PRECISION NOT NULL,
  "sourcingCost" INTEGER NOT NULL DEFAULT 0,
  "assessmentCost" INTEGER NOT NULL DEFAULT 0,
  "agencyCost" INTEGER NOT NULL DEFAULT 0,
  "otherCost" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HiringPlan_pkey" PRIMARY KEY ("jobId"),
  CONSTRAINT "HiringPlan_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityPost" (
  "id" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "organizationId" TEXT,
  "audience" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunityPost_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CommunityPost_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CommunityPost_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CommunityPost_audience_organizationId_createdAt_idx" ON "CommunityPost"("audience", "organizationId", "createdAt");

CREATE TABLE "CommunityReply" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunityReply_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CommunityReply_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CommunityReply_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CommunityReply_postId_createdAt_idx" ON "CommunityReply"("postId", "createdAt");
