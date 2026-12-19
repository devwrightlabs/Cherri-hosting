-- Dual-path hosting: per-project Pi validation keys + partner provider sites.

ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "piValidationKey" TEXT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "piValidationKeyUpdatedAt" TIMESTAMP(3);

CREATE TABLE "ProviderSite" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tier" TEXT NOT NULL DEFAULT 'FREE',
    "runtime" TEXT NOT NULL DEFAULT 'static',
    "status" TEXT NOT NULL DEFAULT 'PROVISIONING',
    "liveUrl" TEXT,
    "previewUrl" TEXT,
    "activeDeploymentId" TEXT,
    "domain" TEXT,
    "domainStatus" TEXT NOT NULL DEFAULT 'UNATTACHED',
    "domainDetail" TEXT,
    "piValidationKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderSite_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProviderDeployment" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "liveUrl" TEXT,
    "previewUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderDeployment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProviderIdempotencyRecord" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "responseStatus" INTEGER NOT NULL,
    "responseBody" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderIdempotencyRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProviderSite_status_idx" ON "ProviderSite"("status");
CREATE INDEX "ProviderDeployment_siteId_createdAt_idx" ON "ProviderDeployment"("siteId", "createdAt");
CREATE UNIQUE INDEX "ProviderIdempotencyRecord_idempotencyKey_method_path_key" ON "ProviderIdempotencyRecord"("idempotencyKey", "method", "path");

ALTER TABLE "ProviderDeployment" ADD CONSTRAINT "ProviderDeployment_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "ProviderSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;
