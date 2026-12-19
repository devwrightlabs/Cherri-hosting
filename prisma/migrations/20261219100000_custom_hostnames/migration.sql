-- Custom HTTPS hostnames provisioned through Cloudflare for SaaS.
CREATE TABLE "CustomHostname" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "cloudflareHostnameId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "sslStatus" TEXT,
    "verificationTxtName" TEXT,
    "verificationTxtValue" TEXT,
    "cnameTarget" TEXT,
    "validationErrors" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomHostname_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CustomHostname_hostname_key" ON "CustomHostname"("hostname");

CREATE INDEX "CustomHostname_projectId_idx" ON "CustomHostname"("projectId");

ALTER TABLE "CustomHostname" ADD CONSTRAINT "CustomHostname_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
