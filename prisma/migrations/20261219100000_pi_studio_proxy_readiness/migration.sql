-- Pi App Studio importer, managed payment proxy, and .pi readiness scorecard.

ALTER TABLE "Project" ADD COLUMN "piValidationKey" TEXT;
ALTER TABLE "Project" ADD COLUMN "piApiKeyEncrypted" TEXT;
ALTER TABLE "Project" ADD COLUMN "piProxyKeyHash" TEXT;
ALTER TABLE "Project" ADD COLUMN "piPaymentPolicyJson" TEXT;
ALTER TABLE "Project" ADD COLUMN "piPrivacyUrl" TEXT;
ALTER TABLE "Project" ADD COLUMN "piTermsUrl" TEXT;
ALTER TABLE "Project" ADD COLUMN "piDomainVerified" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Project" ADD COLUMN "piSmokeTestPassed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Project" ADD COLUMN "piLastBundleScanJson" TEXT;

CREATE TABLE "PiProxyPayment" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "amount" DECIMAL(18,8) NOT NULL,
    "memo" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL,
    "txid" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PiProxyPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PiProxyPayment_projectId_paymentId_key" ON "PiProxyPayment"("projectId", "paymentId");
CREATE INDEX "PiProxyPayment_projectId_createdAt_idx" ON "PiProxyPayment"("projectId", "createdAt");

ALTER TABLE "PiProxyPayment" ADD CONSTRAINT "PiProxyPayment_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PiOrganicEvent" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL,

    CONSTRAINT "PiOrganicEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PiOrganicEvent_projectId_kind_occurredAt_idx" ON "PiOrganicEvent"("projectId", "kind", "occurredAt");
CREATE INDEX "PiOrganicEvent_projectId_occurredAt_idx" ON "PiOrganicEvent"("projectId", "occurredAt");

ALTER TABLE "PiOrganicEvent" ADD CONSTRAINT "PiOrganicEvent_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
