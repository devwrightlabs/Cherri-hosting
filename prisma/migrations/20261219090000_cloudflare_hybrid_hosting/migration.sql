-- Cloudflare-first hybrid hosting: Cloudflare Edge is the default engine;
-- Pinata IPFS is an optional per-project add-on. Version rows power rollbacks.

ALTER TABLE "Project" ADD COLUMN "ipfsAddonEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Deployment" ADD COLUMN "hostingTarget" TEXT NOT NULL DEFAULT 'CLOUDFLARE';
ALTER TABLE "Deployment" ADD COLUMN "versionNumber" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Deployment" ADD COLUMN "previewUrl" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Deployment" ADD COLUMN "cloudflareDeploymentId" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "isCurrent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Deployment" ADD COLUMN "ipfsPinned" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Deployment" ADD COLUMN "ipfsAddonMessage" TEXT;

CREATE INDEX "Deployment_projectId_versionNumber_idx" ON "Deployment"("projectId", "versionNumber");

CREATE TABLE "DeploymentVersion" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "hostingTarget" TEXT NOT NULL DEFAULT 'CLOUDFLARE',
    "previewUrl" TEXT NOT NULL DEFAULT '',
    "cloudflareDeploymentId" TEXT,
    "cid" TEXT NOT NULL DEFAULT '',
    "isCurrent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeploymentVersion_deploymentId_key" ON "DeploymentVersion"("deploymentId");
CREATE UNIQUE INDEX "DeploymentVersion_projectId_versionNumber_key" ON "DeploymentVersion"("projectId", "versionNumber");
CREATE INDEX "DeploymentVersion_projectId_isCurrent_idx" ON "DeploymentVersion"("projectId", "isCurrent");

ALTER TABLE "DeploymentVersion" ADD CONSTRAINT "DeploymentVersion_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
