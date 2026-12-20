-- T2.3 operator review lane.
-- A content-scanner hold is PENDING_REVIEW / contentReviewStatus=PENDING until
-- an operator approves (site may go live) or rejects (never published).
-- Existing rows stay NONE so already-published deploys are not pulled into the queue.

ALTER TABLE "Deployment" ADD COLUMN "contentReviewStatus" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "Deployment" ADD COLUMN "contentScanVerdict" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "contentScanFindings" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "reviewedByPiUserId" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "reviewedAt" TIMESTAMP(3);
ALTER TABLE "Deployment" ADD COLUMN "rejectionReason" TEXT;

CREATE INDEX "Deployment_contentReviewStatus_updatedAt_idx" ON "Deployment"("contentReviewStatus", "updatedAt");

CREATE TABLE "ContentReviewEvent" (
    "id" TEXT NOT NULL,
    "deploymentId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorPiUserId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentReviewEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ContentReviewEvent_deploymentId_createdAt_idx" ON "ContentReviewEvent"("deploymentId", "createdAt");

ALTER TABLE "ContentReviewEvent" ADD CONSTRAINT "ContentReviewEvent_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
