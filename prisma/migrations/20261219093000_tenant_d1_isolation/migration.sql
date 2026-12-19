-- One isolated D1 database per paid full-stack tenant.
CREATE TABLE "TenantDatabase" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "databaseName" TEXT NOT NULL,
    "databaseId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'STUBBED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantDatabase_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TenantDatabase_projectId_key" ON "TenantDatabase"("projectId");
CREATE UNIQUE INDEX "TenantDatabase_databaseName_key" ON "TenantDatabase"("databaseName");

ALTER TABLE "TenantDatabase" ADD CONSTRAINT "TenantDatabase_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
