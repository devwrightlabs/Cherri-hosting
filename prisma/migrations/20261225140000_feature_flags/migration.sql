-- Wave 1 fail-closed feature flags (FEATURE_FLAGS_SPEC.md §2B, PostgreSQL).
-- Additive only. No flags are seeded: Cherri Hosting has no Wave 1 starter keys
-- in the spec table, and every new flag must ship enabled = false.

CREATE TABLE IF NOT EXISTS "feature_flags" (
  "key" TEXT PRIMARY KEY,
  "enabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "stage" TEXT NOT NULL DEFAULT 'wave1' CHECK ("stage" IN ('draft', 'wave1', 'wave2', 'ga')),
  "compliance_tier" SMALLINT NOT NULL DEFAULT 0 CHECK ("compliance_tier" IN (0, 1, 2)),
  "requires_legal_signoff" BOOLEAN NOT NULL DEFAULT FALSE,
  "legal_signoff_ref" TEXT,
  "description" TEXT NOT NULL DEFAULT '',
  "updated_by" TEXT NOT NULL DEFAULT 'system',
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_tier2_requires_legal CHECK ("compliance_tier" <> 2 OR "requires_legal_signoff" = TRUE)
);

CREATE TABLE IF NOT EXISTS "feature_flag_audit" (
  "id" BIGSERIAL PRIMARY KEY,
  "flag_key" TEXT NOT NULL REFERENCES "feature_flags"("key"),
  "previous_enabled" BOOLEAN NOT NULL,
  "new_enabled" BOOLEAN NOT NULL,
  "actor" TEXT NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "idx_feature_flag_audit_key_created"
  ON "feature_flag_audit" ("flag_key", "created_at" DESC);
