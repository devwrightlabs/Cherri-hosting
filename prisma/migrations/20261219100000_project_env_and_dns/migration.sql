-- Per-project encrypted environment variables, reveal audit, and last DNS check.

CREATE TABLE "ProjectEnvVar" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "encryptedValue" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "isSecret" BOOLEAN NOT NULL DEFAULT true,
    "scope" TEXT NOT NULL DEFAULT 'all',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectEnvVar_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectEnvVarReveal" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "envVarId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectEnvVarReveal_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectDomainCheck" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectDomainCheck_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectEnvVar_projectId_key_scope_key" ON "ProjectEnvVar"("projectId", "key", "scope");
CREATE INDEX "ProjectEnvVar_projectId_idx" ON "ProjectEnvVar"("projectId");
CREATE INDEX "ProjectEnvVarReveal_projectId_createdAt_idx" ON "ProjectEnvVarReveal"("projectId", "createdAt");
CREATE INDEX "ProjectEnvVarReveal_envVarId_createdAt_idx" ON "ProjectEnvVarReveal"("envVarId", "createdAt");
CREATE UNIQUE INDEX "ProjectDomainCheck_projectId_key" ON "ProjectDomainCheck"("projectId");

ALTER TABLE "ProjectEnvVar" ADD CONSTRAINT "ProjectEnvVar_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProjectEnvVarReveal" ADD CONSTRAINT "ProjectEnvVarReveal_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProjectDomainCheck" ADD CONSTRAINT "ProjectDomainCheck_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
