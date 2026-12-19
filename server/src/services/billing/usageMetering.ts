/**
 * Per-project usage metering, hard spend caps, and Pi credit top-ups.
 *
 * Integer-only money/credit math:
 *   - 1 Pi = 1_000_000 microPi
 *   - costs stored as micro-USD
 *   - bandwidth/storage in bytes, compute in request counts
 *
 * Hard caps exist so overage cannot silently become a surprise provider bill.
 * At 80% of a cap we warn; at 100% we throttle or pause unless prepaid credits
 * remain. A verified catalog top-up credits the project and lifts a pause.
 */
import { prisma } from '../../utils/prismaClient';
import { logger } from '../../utils/logger';
import { notifyOnce } from '../notificationService';
import { resolveProjectAccess } from '../projectAccess';
import {
  BANDWIDTH_MICROP_I_PER_GB,
  BYTES_PER_GB,
  COMPUTE_MICROP_I_PER_REQUEST,
  FEATURED_PACK_KEY,
  MICRO_PI_PER_PI,
  STORAGE_MICROP_I_PER_GB,
  assertCatalogPrice,
  getCreditPack,
  serializeCreditPack,
  CREDIT_PACKS,
} from '../../config/creditPacks';

export { MICRO_PI_PER_PI, FEATURED_PACK_KEY, CREDIT_PACKS, serializeCreditPack };

const WARN_PERCENT = 80n;
const CAP_PERCENT = 100n;
const INTENT_TTL_MS = 30 * 60 * 1000;

/** Included monthly allowances by user tier. Integer bytes / request counts. */
const INCLUDED: Record<
  string,
  { bandwidthBytes: bigint; computeRequests: bigint; storageBytes: bigint }
> = {
  FREE: {
    bandwidthBytes: 10n * BYTES_PER_GB,
    computeRequests: 100_000n,
    storageBytes: 500_000_000n,
  },
  PREMIUM: {
    bandwidthBytes: 500n * BYTES_PER_GB,
    computeRequests: 5_000_000n,
    storageBytes: 10n * BYTES_PER_GB,
  },
  TIER1: {
    bandwidthBytes: 100n * BYTES_PER_GB,
    computeRequests: 1_000_000n,
    storageBytes: 2n * BYTES_PER_GB,
  },
  TIER2: {
    bandwidthBytes: 500n * BYTES_PER_GB,
    computeRequests: 5_000_000n,
    storageBytes: 10n * BYTES_PER_GB,
  },
  TIER3: {
    bandwidthBytes: 2_000n * BYTES_PER_GB,
    computeRequests: 20_000_000n,
    storageBytes: 50n * BYTES_PER_GB,
  },
  TIER4: {
    bandwidthBytes: 4_000n * BYTES_PER_GB,
    computeRequests: 40_000_000n,
    storageBytes: 100n * BYTES_PER_GB,
  },
};

const COST_MICROS_PER_GB_BANDWIDTH = 100_000n; // $0.10
const COST_MICROS_PER_COMPUTE_REQUEST = 1n;
const COST_MICROS_PER_GB_STORAGE = 20_000n; // $0.02

export type CapReachedAction = 'THROTTLE' | 'PAUSE' | 'TOP_UP_REQUIRED';

export class UsageMeteringError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'UsageMeteringError';
    this.status = status;
  }
}

export class CreditTopUpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'CreditTopUpError';
    this.status = status;
  }
}

export function piToMicroPi(pi: number): bigint {
  if (!Number.isInteger(pi) || !Number.isFinite(pi) || pi < 0) {
    throw new Error('Pi amount must be a non-negative integer');
  }
  return BigInt(pi) * MICRO_PI_PER_PI;
}

export function microPiToPiString(micro: bigint): string {
  const negative = micro < 0n;
  const value = negative ? -micro : micro;
  const whole = value / MICRO_PI_PER_PI;
  const frac = value % MICRO_PI_PER_PI;
  const sign = negative ? '-' : '';
  if (frac === 0n) return `${sign}${whole.toString()}`;
  const fracStr = frac.toString().padStart(6, '0').replace(/0+$/, '');
  return `${sign}${whole.toString()}.${fracStr}`;
}

/** Convert a Pi payment amount (up to 7 decimal stroops) into integer microPi. */
export function paymentAmountToMicroPi(amount: number): bigint {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new CreditTopUpError('Payment amount is invalid.');
  }
  const stroops = BigInt(Math.round(amount * 10_000_000));
  if (stroops % 10n !== 0n) {
    throw new CreditTopUpError('Payment amount is not an exact micro-Pi value.');
  }
  return stroops / 10n;
}

export function percentOfCap(used: bigint, cap: bigint): number {
  if (cap <= 0n) return used > 0n ? 100 : 0;
  return Number((used * 100n) / cap);
}

export function crossedThreshold(used: bigint, cap: bigint, percent: bigint): boolean {
  if (cap <= 0n) return used > 0n;
  return used * 100n >= cap * percent;
}

export function includedAllowances(tier: string) {
  return INCLUDED[tier] ?? INCLUDED.FREE;
}

function ceilDiv(n: bigint, d: bigint): bigint {
  if (d === 0n) return 0n;
  return (n + d - 1n) / d;
}

export function overageMicroPi(input: {
  bandwidthBytes: bigint;
  computeRequests: bigint;
  storageBytes: bigint;
  includedBandwidthBytes: bigint;
  includedComputeRequests: bigint;
  includedStorageBytes: bigint;
}): bigint {
  const extraBw =
    input.bandwidthBytes > input.includedBandwidthBytes
      ? input.bandwidthBytes - input.includedBandwidthBytes
      : 0n;
  const extraCompute =
    input.computeRequests > input.includedComputeRequests
      ? input.computeRequests - input.includedComputeRequests
      : 0n;
  const extraStorage =
    input.storageBytes > input.includedStorageBytes
      ? input.storageBytes - input.includedStorageBytes
      : 0n;

  const bwCost = extraBw === 0n ? 0n : ceilDiv(extraBw * BANDWIDTH_MICROP_I_PER_GB, BYTES_PER_GB);
  const computeCost = extraCompute * COMPUTE_MICROP_I_PER_REQUEST;
  const storageCost =
    extraStorage === 0n ? 0n : ceilDiv(extraStorage * STORAGE_MICROP_I_PER_GB, BYTES_PER_GB);
  return bwCost + computeCost + storageCost;
}

export function estimateCostMicroUsd(input: {
  bandwidthBytes: bigint;
  computeRequests: bigint;
  storageBytes: bigint;
}): bigint {
  const bw = ceilDiv(input.bandwidthBytes * COST_MICROS_PER_GB_BANDWIDTH, BYTES_PER_GB);
  const compute = input.computeRequests * COST_MICROS_PER_COMPUTE_REQUEST;
  const storage = ceilDiv(input.storageBytes * COST_MICROS_PER_GB_STORAGE, BYTES_PER_GB);
  return bw + compute + storage;
}

export function currentBillingPeriod(now = new Date()): { periodStart: Date; periodEnd: Date } {
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { periodStart, periodEnd };
}

function parseBigIntField(value: unknown, field: string): bigint | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'bigint') {
    if (value < 0n) throw new UsageMeteringError(`${field} must be zero or greater.`);
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0) {
      throw new UsageMeteringError(`${field} must be a non-negative integer.`);
    }
    return BigInt(value);
  }
  if (typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)) {
    return BigInt(value);
  }
  throw new UsageMeteringError(`${field} must be a non-negative integer.`);
}

async function loadOwnedProject(projectId: string, userId: string) {
  const access = await resolveProjectAccess(projectId, userId);
  if (!access) {
    throw new UsageMeteringError('Project not found', 404);
  }
  const project = await prisma.project.findFirst({
    where: { id: access.projectId },
    include: { user: { select: { id: true, tier: true, piUserId: true } } },
  });
  if (!project) {
    throw new UsageMeteringError('Project not found', 404);
  }
  return project;
}

async function ensureSpendCap(projectId: string, tier: string) {
  const included = includedAllowances(tier);
  return prisma.projectSpendCap.upsert({
    where: { projectId },
    update: {},
    create: {
      projectId,
      hardCapEnabled: true,
      maxBandwidthBytes: included.bandwidthBytes,
      maxComputeRequests: included.computeRequests,
      maxStorageBytes: included.storageBytes,
      creditBalancePi: 0n,
      capReachedAction: 'PAUSE',
    },
  });
}

async function ensureLedger(projectId: string) {
  const { periodStart, periodEnd } = currentBillingPeriod();
  return prisma.projectUsageLedger.upsert({
    where: { projectId_periodStart: { projectId, periodStart } },
    update: {},
    create: { projectId, periodStart, periodEnd },
  });
}

async function observedStorageBytes(projectId: string, ledgerStorage: bigint): Promise<bigint> {
  const agg = await prisma.deployment.aggregate({
    where: { projectId, status: { in: ['ACTIVE', 'PINNING', 'UPLOADING'] } },
    _sum: { size: true },
  });
  const deployed = agg._sum.size ?? 0n;
  return deployed > ledgerStorage ? deployed : ledgerStorage;
}

function capLimits(
  cap: {
    maxBandwidthBytes: bigint | null;
    maxComputeRequests: bigint | null;
    maxStorageBytes: bigint | null;
  },
  included: { bandwidthBytes: bigint; computeRequests: bigint; storageBytes: bigint },
) {
  return {
    bandwidthBytes: cap.maxBandwidthBytes ?? included.bandwidthBytes,
    computeRequests: cap.maxComputeRequests ?? included.computeRequests,
    storageBytes: cap.maxStorageBytes ?? included.storageBytes,
  };
}

export interface SpendCapCheck {
  allowed: boolean;
  warning80: boolean;
  reached100: boolean;
  action: CapReachedAction | null;
  capReachedAt: Date | null;
  creditBalanceMicroPi: string;
  reason: string | null;
}

export async function checkProjectSpendCap(projectId: string): Promise<SpendCapCheck> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { user: { select: { id: true, tier: true } } },
  });
  if (!project) {
    throw new UsageMeteringError('Project not found', 404);
  }

  const included = includedAllowances(project.user.tier);
  const cap = await ensureSpendCap(projectId, project.user.tier);
  const ledger = await ensureLedger(projectId);
  const storageBytes = await observedStorageBytes(projectId, ledger.storageBytes);
  const limits = capLimits(cap, included);

  const warning80 =
    crossedThreshold(ledger.bandwidthBytes, limits.bandwidthBytes, WARN_PERCENT) ||
    crossedThreshold(ledger.computeRequests, limits.computeRequests, WARN_PERCENT) ||
    crossedThreshold(storageBytes, limits.storageBytes, WARN_PERCENT);

  const reached100 =
    crossedThreshold(ledger.bandwidthBytes, limits.bandwidthBytes, CAP_PERCENT) ||
    crossedThreshold(ledger.computeRequests, limits.computeRequests, CAP_PERCENT) ||
    crossedThreshold(storageBytes, limits.storageBytes, CAP_PERCENT);

  const overage = overageMicroPi({
    bandwidthBytes: ledger.bandwidthBytes,
    computeRequests: ledger.computeRequests,
    storageBytes,
    includedBandwidthBytes: included.bandwidthBytes,
    includedComputeRequests: included.computeRequests,
    includedStorageBytes: included.storageBytes,
  });
  const unpaidOverage = overage > cap.creditBalancePi;

  const periodKey = ledger.periodStart.toISOString();
  if (warning80) {
    const warnKey = `spendcap-80:${projectId}:${periodKey}`;
    const alreadyWarned = await prisma.notification.findFirst({
      where: { userId: project.user.id, type: 'CAP_WARNING_80', invoiceId: warnKey },
      select: { id: true },
    });
    if (!alreadyWarned) {
      await notifyOnce({
        userId: project.user.id,
        type: 'CAP_WARNING_80',
        message: `Project "${project.name}" has used 80% of a spend-cap limit this billing period.`,
        invoiceId: warnKey,
      });
    }
  }

  let allowed = true;
  let action: CapReachedAction | null = null;
  let capReachedAt = cap.capReachedAt;
  let reason: string | null = null;

  // Unpaid overage is always enforced. Disabling hardCapEnabled must not let a
  // leftover micro-Pi balance bypass a larger unpaid overage.
  const blockForOverage = unpaidOverage && cap.creditBalancePi < overage;
  const blockForHardCap = cap.hardCapEnabled && reached100 && cap.creditBalancePi <= 0n && !unpaidOverage;
  if (blockForOverage || blockForHardCap) {
    allowed = false;
    action = (cap.capReachedAction as CapReachedAction) || 'PAUSE';
    reason =
      action === 'THROTTLE'
        ? 'This project reached its hard spend cap. Traffic is throttled until you add credits or raise the cap.'
        : 'This project reached its hard spend cap. Usage is paused until you add credits or raise the cap.';
    if (!capReachedAt) {
      const updated = await prisma.projectSpendCap.update({
        where: { projectId },
        data: { capReachedAt: new Date() },
      });
      capReachedAt = updated.capReachedAt;
    }
    const capKey = `spendcap-100:${projectId}:${periodKey}`;
    const alreadyCapped = await prisma.notification.findFirst({
      where: { userId: project.user.id, type: 'CAP_REACHED_100', invoiceId: capKey },
      select: { id: true },
    });
    if (!alreadyCapped) {
      await notifyOnce({
        userId: project.user.id,
        type: 'CAP_REACHED_100',
        message: `Project "${project.name}" reached its hard spend cap. Add credits or raise the cap to continue.`,
        invoiceId: capKey,
      });
    }
  } else if (cap.capReachedAt && !blockForOverage && !blockForHardCap) {
    await prisma.projectSpendCap.update({
      where: { projectId },
      data: { capReachedAt: null },
    });
    capReachedAt = null;
  }

  return {
    allowed,
    warning80,
    reached100,
    action,
    capReachedAt,
    creditBalanceMicroPi: cap.creditBalancePi.toString(),
    reason,
  };
}

export async function recordProjectUsage(
  projectId: string,
  delta: { bandwidthBytes?: bigint; computeRequests?: bigint; storageBytes?: bigint },
): Promise<void> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { user: { select: { tier: true } } },
  });
  if (!project) throw new UsageMeteringError('Project not found', 404);

  const current = await checkProjectSpendCap(projectId);
  if (!current.allowed) {
    throw new UsageMeteringError(
      current.reason ?? 'This project is paused at its hard spend cap. Add a credit top-up to continue.',
      402,
    );
  }

  const ledger = await ensureLedger(projectId);
  const included = includedAllowances(project.user.tier);
  const previousOverage = overageMicroPi({
    bandwidthBytes: ledger.bandwidthBytes,
    computeRequests: ledger.computeRequests,
    storageBytes: ledger.storageBytes,
    includedBandwidthBytes: included.bandwidthBytes,
    includedComputeRequests: included.computeRequests,
    includedStorageBytes: included.storageBytes,
  });
  const bandwidthBytes = ledger.bandwidthBytes + (delta.bandwidthBytes ?? 0n);
  const computeRequests = ledger.computeRequests + (delta.computeRequests ?? 0n);
  const storageBytes =
    delta.storageBytes !== undefined ? delta.storageBytes : ledger.storageBytes;
  const estimatedCostMicroUsd = estimateCostMicroUsd({
    bandwidthBytes,
    computeRequests,
    storageBytes,
  });

  await prisma.projectUsageLedger.update({
    where: { id: ledger.id },
    data: { bandwidthBytes, computeRequests, storageBytes, estimatedCostMicroUsd },
  });

  const nextOverage = overageMicroPi({
    bandwidthBytes,
    computeRequests,
    storageBytes,
    includedBandwidthBytes: included.bandwidthBytes,
    includedComputeRequests: included.computeRequests,
    includedStorageBytes: included.storageBytes,
  });
  const incrementalOverage = nextOverage > previousOverage ? nextOverage - previousOverage : 0n;
  if (incrementalOverage > 0n) {
    const cap = await ensureSpendCap(projectId, project.user.tier);
    const nextBalance =
      cap.creditBalancePi > incrementalOverage ? cap.creditBalancePi - incrementalOverage : 0n;
    if (nextBalance !== cap.creditBalancePi) {
      await prisma.projectSpendCap.update({
        where: { projectId },
        data: { creditBalancePi: nextBalance },
      });
    }
  }

  await checkProjectSpendCap(projectId);
}

export async function getProjectUsageSnapshot(projectId: string, userId: string) {
  const project = await loadOwnedProject(projectId, userId);
  const included = includedAllowances(project.user.tier);
  const cap = await ensureSpendCap(projectId, project.user.tier);
  const ledger = await ensureLedger(projectId);
  const storageBytes = await observedStorageBytes(projectId, ledger.storageBytes);
  const check = await checkProjectSpendCap(projectId);
  const limits = capLimits(cap, included);
  const estimatedCostMicroUsd = estimateCostMicroUsd({
    bandwidthBytes: ledger.bandwidthBytes,
    computeRequests: ledger.computeRequests,
    storageBytes,
  });

  return {
    projectId,
    periodStart: ledger.periodStart.toISOString(),
    periodEnd: ledger.periodEnd.toISOString(),
    bandwidthBytes: ledger.bandwidthBytes.toString(),
    computeRequests: ledger.computeRequests.toString(),
    storageBytes: storageBytes.toString(),
    estimatedCostMicroUsd: estimatedCostMicroUsd.toString(),
    included: {
      bandwidthBytes: included.bandwidthBytes.toString(),
      computeRequests: included.computeRequests.toString(),
      storageBytes: included.storageBytes.toString(),
    },
    percentOfIncluded: {
      bandwidth: percentOfCap(ledger.bandwidthBytes, included.bandwidthBytes),
      compute: percentOfCap(ledger.computeRequests, included.computeRequests),
      storage: percentOfCap(storageBytes, included.storageBytes),
    },
    creditBalanceMicroPi: cap.creditBalancePi.toString(),
    creditBalancePi: microPiToPiString(cap.creditBalancePi),
    hardCap: {
      enabled: cap.hardCapEnabled,
      maxBandwidthBytes: limits.bandwidthBytes.toString(),
      maxComputeRequests: limits.computeRequests.toString(),
      maxStorageBytes: limits.storageBytes.toString(),
      capReachedAction: cap.capReachedAction,
      capReachedAt: check.capReachedAt ? check.capReachedAt.toISOString() : null,
      warning80: check.warning80,
      reached100: check.reached100,
      allowed: check.allowed,
      action: check.action,
      reason: check.reason,
    },
  };
}

export async function updateProjectSpendCap(
  projectId: string,
  userId: string,
  input: {
    hardCapEnabled?: boolean;
    maxBandwidthBytes?: bigint | string | number | null;
    maxComputeRequests?: bigint | string | number | null;
    maxStorageBytes?: bigint | string | number | null;
    capReachedAction?: string;
  },
) {
  const project = await loadOwnedProject(projectId, userId);
  await ensureSpendCap(projectId, project.user.tier);

  if (
    input.capReachedAction !== undefined &&
    input.capReachedAction !== 'THROTTLE' &&
    input.capReachedAction !== 'PAUSE'
  ) {
    throw new UsageMeteringError('capReachedAction must be THROTTLE or PAUSE.');
  }

  const data: {
    hardCapEnabled?: boolean;
    maxBandwidthBytes?: bigint | null;
    maxComputeRequests?: bigint | null;
    maxStorageBytes?: bigint | null;
    capReachedAction?: string;
    capReachedAt?: Date | null;
  } = {};

  if (typeof input.hardCapEnabled === 'boolean') data.hardCapEnabled = input.hardCapEnabled;
  if (input.maxBandwidthBytes !== undefined) {
    data.maxBandwidthBytes =
      input.maxBandwidthBytes === null ? null : parseBigIntField(input.maxBandwidthBytes, 'maxBandwidthBytes')!;
  }
  if (input.maxComputeRequests !== undefined) {
    data.maxComputeRequests =
      input.maxComputeRequests === null
        ? null
        : parseBigIntField(input.maxComputeRequests, 'maxComputeRequests')!;
  }
  if (input.maxStorageBytes !== undefined) {
    data.maxStorageBytes =
      input.maxStorageBytes === null ? null : parseBigIntField(input.maxStorageBytes, 'maxStorageBytes')!;
  }
  if (input.capReachedAction) data.capReachedAction = input.capReachedAction;

  await prisma.projectSpendCap.update({ where: { projectId }, data });
  await checkProjectSpendCap(projectId);
  return getProjectUsageSnapshot(projectId, userId);
}

function serializeIntent(intent: {
  id: string;
  projectId: string;
  packKey: string;
  priceMicroPi: bigint;
  creditsMicroPi: bigint;
  status: string;
  paymentId: string | null;
  env: string;
  expiresAt: Date;
}) {
  const pack = getCreditPack(intent.packKey);
  return {
    id: intent.id,
    projectId: intent.projectId,
    packKey: intent.packKey,
    pricePi: pack?.pricePi ?? Number(intent.priceMicroPi / MICRO_PI_PER_PI),
    priceMicroPi: intent.priceMicroPi.toString(),
    creditsMicroPi: intent.creditsMicroPi.toString(),
    status: intent.status,
    paymentId: intent.paymentId,
    env: intent.env,
    expiresAt: intent.expiresAt.toISOString(),
    pack: pack ? serializeCreditPack(pack) : null,
  };
}

export async function createCreditTopUpIntent(input: {
  projectId: string;
  userId: string;
  packKey: string;
  idempotencyKey?: string;
  env?: string;
  clientPricePi?: number;
  clientCreditsMicroPi?: bigint;
  clientCreditsPi?: number;
}) {
  const project = await loadOwnedProject(input.projectId, input.userId);
  const pack = getCreditPack(input.packKey);
  if (!pack) {
    throw new CreditTopUpError('Unknown credit pack.');
  }

  if (input.clientPricePi !== undefined || input.clientCreditsMicroPi !== undefined || input.clientCreditsPi !== undefined) {
    try {
      assertCatalogPrice(pack, {
        pricePi: input.clientPricePi,
        creditsMicroPi:
          input.clientCreditsMicroPi ??
          (input.clientCreditsPi !== undefined ? piToMicroPi(input.clientCreditsPi) : undefined),
      });
    } catch {
      throw new CreditTopUpError('Price or credit amount does not match the catalog pack.');
    }
    // Even a matching client amount is ignored; catalog values are authoritative.
    throw new CreditTopUpError('Do not send a price or credit amount. The catalog pack is the source of truth.');
  }

  if (input.idempotencyKey) {
    const existing = await prisma.creditTopUpIntent.findUnique({
      where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
    });
    if (existing) {
      if (existing.projectId !== input.projectId || existing.packKey !== pack.key) {
        throw new CreditTopUpError('Idempotency key was already used for a different top-up.', 409);
      }
      return serializeIntent(existing);
    }
  }

  await ensureSpendCap(project.id, project.user.tier);

  const intent = await prisma.creditTopUpIntent.create({
    data: {
      projectId: project.id,
      userId: input.userId,
      packKey: pack.key,
      priceMicroPi: pack.priceMicroPi,
      creditsMicroPi: pack.creditsMicroPi,
      status: 'PENDING',
      idempotencyKey: input.idempotencyKey ?? null,
      env: input.env === 'mainnet' ? 'mainnet' : 'testnet',
      expiresAt: new Date(Date.now() + INTENT_TTL_MS),
    },
  });

  logger.info('Credit top-up intent created', {
    intentId: intent.id,
    projectId: project.id,
    packKey: pack.key,
  });

  return serializeIntent(intent);
}

export async function applyVerifiedCreditTopUp(input: {
  intentId: string;
  userId: string;
  payerPiUserId: string;
  paidMicroPi: bigint;
  paymentId: string;
  txid: string;
  ignoreExpiry?: boolean;
}) {
  const intent = await prisma.creditTopUpIntent.findUnique({
    where: { id: input.intentId },
    include: { user: { select: { id: true, piUserId: true } }, project: { select: { userId: true } } },
  });
  if (!intent) throw new CreditTopUpError('Top-up intent not found.', 404);
  if (intent.userId !== input.userId || intent.project.userId !== input.userId) {
    throw new CreditTopUpError('This top-up belongs to a different account.', 403);
  }
  if (intent.user.piUserId !== input.payerPiUserId) {
    throw new CreditTopUpError('This payment belongs to a different account.', 403);
  }

  if (intent.status === 'PAID') {
    if (intent.txid === input.txid || intent.paymentId === input.paymentId) {
      const cap = await prisma.projectSpendCap.findUnique({ where: { projectId: intent.projectId } });
      const balance = intent.env === 'mainnet' ? cap?.creditBalancePi : cap?.creditBalanceTestnetPi;
      return {
        credited: false,
        creditBalanceMicroPi: (balance ?? 0n).toString(),
        paymentId: intent.paymentId ?? input.paymentId,
        txid: intent.txid ?? input.txid,
        intentId: intent.id,
      };
    }
    throw new CreditTopUpError('This top-up was already paid.', 409);
  }

  if (intent.status !== 'PENDING') {
    throw new CreditTopUpError('This top-up is no longer payable.', 409);
  }
  if (!input.ignoreExpiry && intent.expiresAt.getTime() < Date.now()) {
    await prisma.creditTopUpIntent.update({
      where: { id: intent.id },
      data: { status: 'EXPIRED' },
    });
    throw new CreditTopUpError('This top-up expired. Start a new one.');
  }

  const pack = getCreditPack(intent.packKey);
  if (!pack) throw new CreditTopUpError('Unknown credit pack.');
  if (input.paidMicroPi !== pack.priceMicroPi || intent.priceMicroPi !== pack.priceMicroPi) {
    throw new CreditTopUpError('Payment amount does not match the catalog pack price.');
  }
  if (intent.creditsMicroPi !== pack.creditsMicroPi) {
    throw new CreditTopUpError('Credit amount does not match the catalog pack.');
  }

  const result = await prisma.$transaction(async (tx) => {
    const paid = await tx.creditTopUpIntent.updateMany({
      where: { id: intent.id, status: 'PENDING' },
      data: { status: 'PAID', paymentId: input.paymentId, txid: input.txid },
    });
    if (paid.count !== 1) {
      const again = await tx.creditTopUpIntent.findUnique({ where: { id: intent.id } });
      if (again?.status === 'PAID' && (again.txid === input.txid || again.paymentId === input.paymentId)) {
        const cap = await tx.projectSpendCap.findUnique({ where: { projectId: intent.projectId } });
        return {
          credited: false,
          creditBalanceMicroPi: (cap?.creditBalancePi ?? 0n).toString(),
          paymentId: again.paymentId ?? input.paymentId,
          txid: again.txid ?? input.txid,
          intentId: intent.id,
        };
      }
      throw new CreditTopUpError('This top-up could not be credited.', 409);
    }

    const creditMainnet = intent.env === 'mainnet';
    const cap = await tx.projectSpendCap.upsert({
      where: { projectId: intent.projectId },
      update: creditMainnet
        ? {
            creditBalancePi: { increment: pack.creditsMicroPi },
            capReachedAt: null,
          }
        : {
            creditBalanceTestnetPi: { increment: pack.creditsMicroPi },
          },
      create: {
        projectId: intent.projectId,
        creditBalancePi: creditMainnet ? pack.creditsMicroPi : 0n,
        creditBalanceTestnetPi: creditMainnet ? 0n : pack.creditsMicroPi,
        hardCapEnabled: true,
        capReachedAction: 'PAUSE',
      },
    });

    return {
      credited: true,
      creditBalanceMicroPi: (creditMainnet ? cap.creditBalancePi : cap.creditBalanceTestnetPi).toString(),
      paymentId: input.paymentId,
      txid: input.txid,
      intentId: intent.id,
    };
  });

  await checkProjectSpendCap(intent.projectId);
  logger.info('Credit top-up applied', {
    intentId: intent.id,
    projectId: intent.projectId,
    credited: result.credited,
  });
  return result;
}

export async function bindTopUpPayment(intentId: string, userId: string, paymentId: string) {
  const intent = await prisma.creditTopUpIntent.findUnique({ where: { id: intentId } });
  if (!intent) throw new CreditTopUpError('Top-up intent not found.', 404);
  if (intent.userId !== userId) throw new CreditTopUpError('This top-up belongs to a different account.', 403);
  if (intent.paymentId && intent.paymentId !== paymentId) {
    throw new CreditTopUpError('This top-up was already used for another payment.', 409);
  }
  if (intent.status !== 'PENDING') {
    throw new CreditTopUpError('This top-up is no longer payable.', 409);
  }
  const bound = await prisma.creditTopUpIntent.updateMany({
    where: { id: intentId, paymentId: null },
    data: { paymentId },
  });
  if (bound.count === 0) {
    const again = await prisma.creditTopUpIntent.findUnique({ where: { id: intentId } });
    if (again?.paymentId !== paymentId) {
      throw new CreditTopUpError('This top-up was already used for another payment.', 409);
    }
  }
  return prisma.creditTopUpIntent.findUniqueOrThrow({ where: { id: intentId } });
}

export function listSerializedCreditPacks() {
  return CREDIT_PACKS.map(serializeCreditPack);
}
