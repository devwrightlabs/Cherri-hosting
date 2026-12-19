-- CreateTable
CREATE TABLE "ProjectUsageLedger" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "bandwidthBytes" BIGINT NOT NULL DEFAULT 0,
    "computeRequests" BIGINT NOT NULL DEFAULT 0,
    "storageBytes" BIGINT NOT NULL DEFAULT 0,
    "estimatedCostMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectUsageLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectSpendCap" (
    "projectId" TEXT NOT NULL,
    "hardCapEnabled" BOOLEAN NOT NULL DEFAULT true,
    "maxBandwidthBytes" BIGINT,
    "maxComputeRequests" BIGINT,
    "maxStorageBytes" BIGINT,
    "creditBalancePi" BIGINT NOT NULL DEFAULT 0,
    "capReachedAction" TEXT NOT NULL DEFAULT 'PAUSE',
    "capReachedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectSpendCap_pkey" PRIMARY KEY ("projectId")
);

-- CreateTable
CREATE TABLE "CreditTopUpIntent" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "packKey" TEXT NOT NULL,
    "priceMicroPi" BIGINT NOT NULL,
    "creditsMicroPi" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "paymentId" TEXT,
    "txid" TEXT,
    "idempotencyKey" TEXT,
    "env" TEXT NOT NULL DEFAULT 'testnet',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreditTopUpIntent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectUsageLedger_projectId_periodStart_key" ON "ProjectUsageLedger"("projectId", "periodStart");

-- CreateIndex
CREATE INDEX "ProjectUsageLedger_projectId_periodStart_idx" ON "ProjectUsageLedger"("projectId", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "CreditTopUpIntent_paymentId_key" ON "CreditTopUpIntent"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditTopUpIntent_txid_key" ON "CreditTopUpIntent"("txid");

-- CreateIndex
CREATE UNIQUE INDEX "CreditTopUpIntent_userId_idempotencyKey_key" ON "CreditTopUpIntent"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "CreditTopUpIntent_projectId_status_idx" ON "CreditTopUpIntent"("projectId", "status");

-- CreateIndex
CREATE INDEX "CreditTopUpIntent_userId_createdAt_idx" ON "CreditTopUpIntent"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProjectUsageLedger" ADD CONSTRAINT "ProjectUsageLedger_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectSpendCap" ADD CONSTRAINT "ProjectSpendCap_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditTopUpIntent" ADD CONSTRAINT "CreditTopUpIntent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditTopUpIntent" ADD CONSTRAINT "CreditTopUpIntent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
