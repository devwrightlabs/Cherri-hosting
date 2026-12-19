-- Keep Test-Pi top-ups off the production credit balance used for spend caps.
ALTER TABLE "ProjectSpendCap" ADD COLUMN "creditBalanceTestnetPi" BIGINT NOT NULL DEFAULT 0;
