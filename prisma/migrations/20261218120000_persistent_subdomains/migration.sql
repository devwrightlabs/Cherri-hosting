-- Persistent subdomain reservations and hostname routing (PiNet, .pi, custom).

CREATE TABLE "HostedSubdomain" (
    "id"        TEXT NOT NULL,
    "slug"      TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId"    TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostedSubdomain_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DomainRoute" (
    "id"                   TEXT NOT NULL,
    "hostname"             TEXT NOT NULL,
    "kind"                 TEXT NOT NULL,
    "projectId"            TEXT NOT NULL,
    "userId"               TEXT NOT NULL,
    "expectedCid"          TEXT,
    "dnslink"              TEXT,
    "verificationStatus"   TEXT NOT NULL DEFAULT 'UNCHECKED',
    "verificationDetail"   TEXT,
    "verifiedAt"           TIMESTAMP(3),
    "dnsProvider"          TEXT NOT NULL DEFAULT 'NONE',
    "dnsRecordId"          TEXT,
    "createdAt"            TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"            TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DomainRoute_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HostedSubdomain_slug_key" ON "HostedSubdomain"("slug");
CREATE UNIQUE INDEX "HostedSubdomain_projectId_key" ON "HostedSubdomain"("projectId");
CREATE INDEX "HostedSubdomain_userId_idx" ON "HostedSubdomain"("userId");

CREATE UNIQUE INDEX "DomainRoute_hostname_key" ON "DomainRoute"("hostname");
CREATE INDEX "DomainRoute_projectId_idx" ON "DomainRoute"("projectId");
CREATE INDEX "DomainRoute_userId_idx" ON "DomainRoute"("userId");
CREATE INDEX "DomainRoute_kind_idx" ON "DomainRoute"("kind");

ALTER TABLE "HostedSubdomain" ADD CONSTRAINT "HostedSubdomain_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HostedSubdomain" ADD CONSTRAINT "HostedSubdomain_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DomainRoute" ADD CONSTRAINT "DomainRoute_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DomainRoute" ADD CONSTRAINT "DomainRoute_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
