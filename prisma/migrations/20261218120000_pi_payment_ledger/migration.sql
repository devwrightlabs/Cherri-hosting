-- CreateTable
CREATE TABLE "PiPaymentLedger" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "env" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'user_to_app',
    "amount" DECIMAL(18,8) NOT NULL,
    "txid" TEXT,
    "txVerified" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "tier" TEXT,
    "quoteId" TEXT,
    "refundPaymentId" TEXT,
    "refundTxid" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PiPaymentLedger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PiPaymentLedger_paymentId_key" ON "PiPaymentLedger"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "PiPaymentLedger_txid_key" ON "PiPaymentLedger"("txid");

-- CreateIndex
CREATE UNIQUE INDEX "PiPaymentLedger_refundPaymentId_key" ON "PiPaymentLedger"("refundPaymentId");

-- CreateIndex
CREATE INDEX "PiPaymentLedger_userId_status_idx" ON "PiPaymentLedger"("userId", "status");

-- AddForeignKey
ALTER TABLE "PiPaymentLedger" ADD CONSTRAINT "PiPaymentLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
