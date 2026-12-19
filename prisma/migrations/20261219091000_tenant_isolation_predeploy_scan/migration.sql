-- Per-project tenant isolation keys + pre-deploy scan reports.

ALTER TABLE "Project" ADD COLUMN "d1Namespace" TEXT;
ALTER TABLE "Project" ADD COLUMN "r2Prefix" TEXT;
ALTER TABLE "Project" ADD COLUMN "workerIsolationKey" TEXT;

CREATE TABLE "PreDeployScanReport" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "deploymentId" TEXT,
    "status" TEXT NOT NULL,
    "findings" TEXT NOT NULL DEFAULT '[]',
    "filesScanned" INTEGER NOT NULL DEFAULT 0,
    "trigger" TEXT NOT NULL DEFAULT 'UPLOAD',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PreDeployScanReport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PreDeployScanReport_projectId_createdAt_idx" ON "PreDeployScanReport"("projectId", "createdAt");

ALTER TABLE "PreDeployScanReport" ADD CONSTRAINT "PreDeployScanReport_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
