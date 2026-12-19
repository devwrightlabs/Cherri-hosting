-- Live deployment logs, build timeline, version history, and rollback audit.

ALTER TABLE "Project" ADD COLUMN "activeDeploymentId" TEXT;

ALTER TABLE "Deployment" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Deployment" ADD COLUMN "sourceNote" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "hostingTarget" TEXT NOT NULL DEFAULT 'IPFS';
ALTER TABLE "Deployment" ADD COLUMN "startedAt" TIMESTAMP(3);
ALTER TABLE "Deployment" ADD COLUMN "finishedAt" TIMESTAMP(3);
ALTER TABLE "Deployment" ADD COLUMN "durationMs" INTEGER;
ALTER TABLE "Deployment" ADD COLUMN "rolledBackFromId" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "rolledBackBy" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "rolledBackAt" TIMESTAMP(3);

-- Backfill stable version numbers from creation order.
WITH numbered AS (
  SELECT
    id,
    ROW_NUMBER() OVER (PARTITION BY "projectId" ORDER BY "createdAt" ASC, id ASC) AS v
  FROM "Deployment"
)
UPDATE "Deployment" AS d
SET version = numbered.v
FROM numbered
WHERE d.id = numbered.id;

-- Point each project at its newest ACTIVE deployment with a real CID.
UPDATE "Project" AS p
SET "activeDeploymentId" = sub.id
FROM (
  SELECT DISTINCT ON ("projectId") id, "projectId"
  FROM "Deployment"
  WHERE status = 'ACTIVE' AND cid <> ''
  ORDER BY "projectId", "createdAt" DESC, id DESC
) AS sub
WHERE p.id = sub."projectId";

CREATE UNIQUE INDEX "Deployment_projectId_version_key" ON "Deployment"("projectId", "version");
CREATE UNIQUE INDEX "Project_activeDeploymentId_key" ON "Project"("activeDeploymentId");

ALTER TABLE "Project"
  ADD CONSTRAINT "Project_activeDeploymentId_fkey"
  FOREIGN KEY ("activeDeploymentId") REFERENCES "Deployment"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "DeploymentTimelineStep" (
    "id" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "detail" TEXT,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentTimelineStep_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeploymentLogLine" (
    "id" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'info',
    "message" TEXT NOT NULL,
    "step" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentLogLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeploymentTimelineStep_deploymentId_step_key" ON "DeploymentTimelineStep"("deploymentId", "step");
CREATE INDEX "DeploymentTimelineStep_deploymentId_sortOrder_idx" ON "DeploymentTimelineStep"("deploymentId", "sortOrder");
CREATE UNIQUE INDEX "DeploymentLogLine_deploymentId_seq_key" ON "DeploymentLogLine"("deploymentId", "seq");
CREATE INDEX "DeploymentLogLine_deploymentId_seq_idx" ON "DeploymentLogLine"("deploymentId", "seq");
CREATE INDEX "DeploymentLogLine_deploymentId_level_idx" ON "DeploymentLogLine"("deploymentId", "level");

ALTER TABLE "DeploymentTimelineStep"
  ADD CONSTRAINT "DeploymentTimelineStep_deploymentId_fkey"
  FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DeploymentLogLine"
  ADD CONSTRAINT "DeploymentLogLine_deploymentId_fkey"
  FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
