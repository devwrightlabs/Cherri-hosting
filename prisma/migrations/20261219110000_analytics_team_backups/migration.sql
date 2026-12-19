-- Features 6-8: traffic analytics, team collaborators, project backup snapshots

CREATE INDEX "User_username_idx" ON "User"("username");

CREATE TABLE "ProjectMember" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT,
    "piUsername" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "invitedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectMember_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectInvite" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "piUsername" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "invitedBy" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "memberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectInvite_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TrafficEvent" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "deploymentId" TEXT,
    "statusCode" INTEGER NOT NULL,
    "bytesTransferred" BIGINT NOT NULL DEFAULT 0,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "path" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrafficEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectBackup" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "deploymentId" TEXT,
    "label" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL DEFAULT 0,
    "checksum" TEXT,
    "storageKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectBackup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectBackupRestore" (
    "id" TEXT NOT NULL,
    "backupId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "restoredBy" TEXT NOT NULL,
    "previousDeploymentId" TEXT,
    "restoredDeploymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectBackupRestore_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectMember_projectId_piUsername_key" ON "ProjectMember"("projectId", "piUsername");
CREATE INDEX "ProjectMember_userId_status_idx" ON "ProjectMember"("userId", "status");
CREATE INDEX "ProjectMember_projectId_status_idx" ON "ProjectMember"("projectId", "status");

CREATE UNIQUE INDEX "ProjectInvite_token_key" ON "ProjectInvite"("token");
CREATE INDEX "ProjectInvite_projectId_status_idx" ON "ProjectInvite"("projectId", "status");
CREATE INDEX "ProjectInvite_piUsername_status_idx" ON "ProjectInvite"("piUsername", "status");

CREATE INDEX "TrafficEvent_projectId_recordedAt_idx" ON "TrafficEvent"("projectId", "recordedAt");
CREATE INDEX "TrafficEvent_deploymentId_recordedAt_idx" ON "TrafficEvent"("deploymentId", "recordedAt");

CREATE INDEX "ProjectBackup_projectId_createdAt_idx" ON "ProjectBackup"("projectId", "createdAt");

CREATE INDEX "ProjectBackupRestore_projectId_createdAt_idx" ON "ProjectBackupRestore"("projectId", "createdAt");
CREATE INDEX "ProjectBackupRestore_backupId_idx" ON "ProjectBackupRestore"("backupId");

ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ProjectInvite" ADD CONSTRAINT "ProjectInvite_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TrafficEvent" ADD CONSTRAINT "TrafficEvent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrafficEvent" ADD CONSTRAINT "TrafficEvent_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ProjectBackup" ADD CONSTRAINT "ProjectBackup_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectBackup" ADD CONSTRAINT "ProjectBackup_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ProjectBackupRestore" ADD CONSTRAINT "ProjectBackupRestore_backupId_fkey" FOREIGN KEY ("backupId") REFERENCES "ProjectBackup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectBackupRestore" ADD CONSTRAINT "ProjectBackupRestore_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
