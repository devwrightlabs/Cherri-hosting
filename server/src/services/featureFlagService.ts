/**
 * Fail-closed feature-flag service (FEATURE_FLAGS_SPEC.md).
 *
 * - Missing flag, disabled flag, missing DB, or DB read error => disabled.
 * - 30s TTL cache; invalidated on every successful write.
 * - Tier 2 / requires_legal_signoff stays disabled at runtime unless
 *   ALLOW_TIER2_FLAGS === "true".
 * - At most 3 inactive (enabled = false) flags may exist.
 */
import { prisma } from '../utils/prismaClient';

export const FEATURE_FLAG_CACHE_TTL_MS = 30_000;
export const MAX_INACTIVE_FLAGS = 3;

/** Tier 1 monetization stays paused unless ALLOW_TIER1_FLAGS === "true". */
export function isTier1Paused(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ALLOW_TIER1_FLAGS !== 'true';
}

export const FLAG_KEY_RE = /^[a-z0-9_]{2,64}$/;

export interface FeatureFlagRow {
  key: string;
  enabled: boolean;
  stage: string;
  complianceTier: number;
  requiresLegalSignoff: boolean;
  legalSignoffRef: string | null;
  description: string;
  updatedBy: string;
  updatedAt: Date;
}

export interface FeatureFlagAuditRow {
  id: string;
  flagKey: string;
  previousEnabled: boolean;
  newEnabled: boolean;
  actor: string;
  reason: string;
  createdAt: Date;
}

type CacheEntry = { rows: FeatureFlagRow[]; loadedAt: number };

let cache: CacheEntry | null = null;

/** Test seam: override the clock. */
let nowFn: () => number = () => Date.now();

export function setFeatureFlagClock(fn: (() => number) | null): void {
  nowFn = fn ?? (() => Date.now());
}

export function invalidateFeatureFlagCache(): void {
  cache = null;
}

function tier2RuntimeLocked(row: FeatureFlagRow, env: NodeJS.ProcessEnv = process.env): boolean {
  return (row.complianceTier === 2 || row.requiresLegalSignoff) && env.ALLOW_TIER2_FLAGS !== 'true';
}

/** Effective public state: enabled AND not runtime-locked by the Tier 2 rule. */
export function effectiveEnabled(row: FeatureFlagRow, env: NodeJS.ProcessEnv = process.env): boolean {
  if (row.enabled !== true) return false;
  if (tier2RuntimeLocked(row, env)) return false;
  return true;
}

async function loadRows(): Promise<FeatureFlagRow[]> {
  const now = nowFn();
  if (cache && now - cache.loadedAt < FEATURE_FLAG_CACHE_TTL_MS) {
    return cache.rows;
  }
  const rows = await prisma.featureFlag.findMany();
  cache = { rows, loadedAt: now };
  return rows;
}

export async function isFeatureEnabled(key: string): Promise<boolean> {
  if (!key || typeof key !== 'string') return false;
  try {
    const rows = await loadRows();
    const row = rows.find((r) => r.key === key);
    if (!row) return false;
    return effectiveEnabled(row);
  } catch {
    // Fail-closed, and do not cache the failure as a success.
    cache = null;
    return false;
  }
}

export interface PublicFeaturesPayload {
  flags: Record<string, boolean>;
  degraded: boolean;
  updatedAt: string;
}

export async function getPublicFeatures(): Promise<PublicFeaturesPayload> {
  try {
    const rows = await loadRows();
    const flags: Record<string, boolean> = {};
    let latest = 0;
    for (const row of [...rows].sort((a, b) => a.key.localeCompare(b.key))) {
      flags[row.key] = effectiveEnabled(row);
      const t = row.updatedAt instanceof Date ? row.updatedAt.getTime() : Date.parse(String(row.updatedAt));
      if (Number.isFinite(t) && t > latest) latest = t;
    }
    return {
      flags,
      degraded: false,
      updatedAt: new Date(latest || nowFn()).toISOString(),
    };
  } catch {
    cache = null;
    return { flags: {}, degraded: true, updatedAt: new Date(nowFn()).toISOString() };
  }
}

function serializeFlag(row: FeatureFlagRow) {
  return {
    key: row.key,
    enabled: row.enabled,
    stage: row.stage,
    compliance_tier: row.complianceTier,
    requires_legal_signoff: row.requiresLegalSignoff,
    legal_signoff_ref: row.legalSignoffRef,
    description: row.description,
    updated_by: row.updatedBy,
    updated_at: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

function serializeAudit(row: {
  id: bigint | number | string;
  flagKey: string;
  previousEnabled: boolean;
  newEnabled: boolean;
  actor: string;
  reason: string;
  createdAt: Date;
}) {
  return {
    id: String(row.id),
    flag_key: row.flagKey,
    previous_enabled: row.previousEnabled,
    new_enabled: row.newEnabled,
    actor: row.actor,
    reason: row.reason,
    created_at: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

export async function listAdminFeatures(): Promise<{
  flags: ReturnType<typeof serializeFlag>[];
  audit: ReturnType<typeof serializeAudit>[];
  tier1_paused: boolean;
}> {
  const [flags, audit] = await Promise.all([
    prisma.featureFlag.findMany({ orderBy: [{ complianceTier: 'asc' }, { key: 'asc' }] }),
    prisma.featureFlagAudit.findMany({ orderBy: { createdAt: 'desc' }, take: 25 }),
  ]);
  return { flags: flags.map(serializeFlag), audit: audit.map(serializeAudit), tier1_paused: isTier1Paused() };
}

export class FeatureFlagError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(String(body.error ?? 'feature_flag_error'));
    this.status = status;
    this.body = body;
  }
}

export async function countInactiveFlags(): Promise<number> {
  return prisma.featureFlag.count({ where: { enabled: false } });
}

export interface CreateFeatureFlagInput {
  key: string;
  stage?: string;
  complianceTier?: 0 | 1 | 2;
  requiresLegalSignoff?: boolean;
  legalSignoffRef?: string | null;
  description?: string;
}

/**
 * Internal creation path. New flags always ship enabled = false.
 * Rejects creation when 3 inactive flags already exist.
 */
export async function createFeatureFlag(input: CreateFeatureFlagInput): Promise<FeatureFlagRow> {
  if (!FLAG_KEY_RE.test(input.key)) {
    throw new FeatureFlagError(400, { error: 'INVALID_FLAG_KEY' });
  }
  const tier = input.complianceTier ?? 0;
  const requiresLegal = tier === 2 ? true : Boolean(input.requiresLegalSignoff);
  const inactive = await countInactiveFlags();
  if (inactive >= MAX_INACTIVE_FLAGS) {
    throw new FeatureFlagError(409, {
      error: 'INACTIVE_FLAG_LIMIT',
      message: 'At most 3 inactive feature flags may exist.',
    });
  }
  const row = await prisma.featureFlag.create({
    data: {
      key: input.key,
      enabled: false,
      stage: input.stage ?? 'wave1',
      complianceTier: tier,
      requiresLegalSignoff: requiresLegal,
      legalSignoffRef: input.legalSignoffRef ?? null,
      description: input.description ?? '',
      updatedBy: 'system',
    },
  });
  invalidateFeatureFlagCache();
  return row;
}

export interface PatchFeatureFlagInput {
  key: string;
  enabled: unknown;
  reason?: unknown;
  actor: string;
}

export async function patchFeatureFlag(input: PatchFeatureFlagInput) {
  if (!FLAG_KEY_RE.test(input.key) || typeof input.enabled !== 'boolean') {
    throw new FeatureFlagError(400, { error: 'INVALID_REQUEST' });
  }
  if (input.reason !== undefined && typeof input.reason !== 'string') {
    throw new FeatureFlagError(400, { error: 'INVALID_REQUEST' });
  }
  const enabled = input.enabled;
  const reason = typeof input.reason === 'string' ? input.reason.slice(0, 500) : '';

  const existing = await prisma.featureFlag.findUnique({ where: { key: input.key } });
  if (!existing) {
    throw new FeatureFlagError(404, { error: 'FLAG_NOT_FOUND', flag: input.key });
  }

  // Tier 2 Compliance Lock
  if (enabled === true && (existing.complianceTier === 2 || existing.requiresLegalSignoff)) {
    const signed = Boolean(existing.legalSignoffRef && existing.legalSignoffRef.trim());
    if (!signed || process.env.ALLOW_TIER2_FLAGS !== 'true') {
      throw new FeatureFlagError(403, {
        error: 'COMPLIANCE_LOCKED',
        flag: input.key,
        message: 'Tier 2 flag requires legal_signoff_ref and server unlock.',
      });
    }
  }


  // Tier 1 monetization pause (server-controlled via ALLOW_TIER1_FLAGS).
  if (enabled === true && existing.complianceTier === 1 && isTier1Paused()) {
    throw new FeatureFlagError(403, {
      error: 'TIER1_PAUSED',
      flag: input.key,
      message: 'Tier 1 monetization is paused.',
    });
  }

  // Emergency kill switch: ON -> OFF is never blocked by the inactive-flag cap.
  // The max-3 inactive cap applies only to createFeatureFlag.

  const [flag, audit] = await prisma.$transaction([
    prisma.featureFlag.update({
      where: { key: input.key },
      data: { enabled, updatedBy: input.actor, updatedAt: new Date() },
    }),
    prisma.featureFlagAudit.create({
      data: {
        flagKey: input.key,
        previousEnabled: existing.enabled,
        newEnabled: enabled,
        actor: input.actor,
        reason,
      },
    }),
  ]);

  invalidateFeatureFlagCache();
  return { flag: serializeFlag(flag), audit: serializeAudit(audit) };
}
