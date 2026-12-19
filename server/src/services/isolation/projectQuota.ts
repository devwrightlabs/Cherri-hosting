/**
 * Per-app request rate limiter and quota guard.
 *
 * Limits are per project (not global) and vary by the owner's tier:
 * requests-per-minute, daily cap, burst window, and payload size.
 * Exhaustion returns a structured 429 with Retry-After.
 */

export interface QuotaLimits {
  requestsPerMinute: number;
  dailyRequestCap: number;
  burstLimit: number;
  burstWindowMs: number;
  payloadSizeCap: number;
}

export interface QuotaSnapshot {
  tier: string;
  limits: QuotaLimits;
  usedThisMinute: number;
  usedToday: number;
  usedBurst: number;
  remainingMinute: number;
  remainingDay: number;
  remainingBurst: number;
}

export type QuotaDecision =
  | { ok: true; snapshot: QuotaSnapshot }
  | {
      ok: false;
      status: 413 | 429;
      retryAfterSeconds: number;
      kind: 'rate_limited' | 'daily_quota' | 'burst_limited' | 'payload_too_large';
      error: string;
      snapshot: QuotaSnapshot;
    };

const BURST_WINDOW_MS = 10_000;

const TIER_LIMITS: Record<string, QuotaLimits> = {
  FREE: {
    requestsPerMinute: 60,
    dailyRequestCap: 2_000,
    burstLimit: 20,
    burstWindowMs: BURST_WINDOW_MS,
    payloadSizeCap: 1 * 1024 * 1024,
  },
  TIER1: {
    requestsPerMinute: 180,
    dailyRequestCap: 20_000,
    burstLimit: 40,
    burstWindowMs: BURST_WINDOW_MS,
    payloadSizeCap: 5 * 1024 * 1024,
  },
  PREMIUM: {
    requestsPerMinute: 600,
    dailyRequestCap: 100_000,
    burstLimit: 80,
    burstWindowMs: BURST_WINDOW_MS,
    payloadSizeCap: 10 * 1024 * 1024,
  },
  TIER2: {
    requestsPerMinute: 600,
    dailyRequestCap: 100_000,
    burstLimit: 80,
    burstWindowMs: BURST_WINDOW_MS,
    payloadSizeCap: 10 * 1024 * 1024,
  },
  TIER3: {
    requestsPerMinute: 1_200,
    dailyRequestCap: 500_000,
    burstLimit: 120,
    burstWindowMs: BURST_WINDOW_MS,
    payloadSizeCap: 20 * 1024 * 1024,
  },
  TIER4: {
    requestsPerMinute: 1_200,
    dailyRequestCap: 500_000,
    burstLimit: 120,
    burstWindowMs: BURST_WINDOW_MS,
    payloadSizeCap: 20 * 1024 * 1024,
  },
};

export function quotaLimitsForTier(tier: string | null | undefined): QuotaLimits {
  return TIER_LIMITS[tier ?? 'FREE'] ?? TIER_LIMITS.FREE;
}

interface Counters {
  minuteWindowStart: number;
  minuteCount: number;
  dayWindowStart: number;
  dayCount: number;
  burstWindowStart: number;
  burstCount: number;
}

const store = new Map<string, Counters>();

function utcDayStart(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function getCounters(projectId: string, now: number): Counters {
  let c = store.get(projectId);
  if (!c) {
    c = {
      minuteWindowStart: now,
      minuteCount: 0,
      dayWindowStart: utcDayStart(now),
      dayCount: 0,
      burstWindowStart: now,
      burstCount: 0,
    };
    store.set(projectId, c);
  }
  if (now - c.minuteWindowStart >= 60_000) {
    c.minuteWindowStart = now;
    c.minuteCount = 0;
  }
  const dayStart = utcDayStart(now);
  if (c.dayWindowStart !== dayStart) {
    c.dayWindowStart = dayStart;
    c.dayCount = 0;
  }
  if (now - c.burstWindowStart >= BURST_WINDOW_MS) {
    c.burstWindowStart = now;
    c.burstCount = 0;
  }
  return c;
}

function snapshotFor(projectId: string, tier: string, now: number): QuotaSnapshot {
  const limits = quotaLimitsForTier(tier);
  const c = getCounters(projectId, now);
  return {
    tier,
    limits,
    usedThisMinute: c.minuteCount,
    usedToday: c.dayCount,
    usedBurst: c.burstCount,
    remainingMinute: Math.max(0, limits.requestsPerMinute - c.minuteCount),
    remainingDay: Math.max(0, limits.dailyRequestCap - c.dayCount),
    remainingBurst: Math.max(0, limits.burstLimit - c.burstCount),
  };
}

export function getQuotaStatus(projectId: string, tier: string, now: number = Date.now()): QuotaSnapshot {
  return snapshotFor(projectId, tier, now);
}

/**
 * Count one request against the project's quota. Does not increment when the
 * request is refused, so a 429 cannot itself burn remaining budget.
 */
export function consumeProjectQuota(opts: {
  projectId: string;
  tier: string;
  payloadBytes?: number;
  now?: number;
}): QuotaDecision {
  const now = opts.now ?? Date.now();
  const limits = quotaLimitsForTier(opts.tier);
  const payload = opts.payloadBytes ?? 0;

  if (payload > limits.payloadSizeCap) {
    return {
      ok: false,
      status: 413,
      retryAfterSeconds: 0,
      kind: 'payload_too_large',
      error: `This upload is larger than the ${Math.round(limits.payloadSizeCap / 1024 / 1024)} MB request cap for your plan.`,
      snapshot: snapshotFor(opts.projectId, opts.tier, now),
    };
  }

  const c = getCounters(opts.projectId, now);

  if (c.burstCount >= limits.burstLimit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((c.burstWindowStart + limits.burstWindowMs - now) / 1000));
    return {
      ok: false,
      status: 429,
      retryAfterSeconds,
      kind: 'burst_limited',
      error: 'This app hit its burst limit. Wait a few seconds and try again.',
      snapshot: snapshotFor(opts.projectId, opts.tier, now),
    };
  }
  if (c.minuteCount >= limits.requestsPerMinute) {
    const retryAfterSeconds = Math.max(1, Math.ceil((c.minuteWindowStart + 60_000 - now) / 1000));
    return {
      ok: false,
      status: 429,
      retryAfterSeconds,
      kind: 'rate_limited',
      error: 'This app hit its requests-per-minute limit. Try again shortly.',
      snapshot: snapshotFor(opts.projectId, opts.tier, now),
    };
  }
  if (c.dayCount >= limits.dailyRequestCap) {
    const retryAfterSeconds = Math.max(1, Math.ceil((c.dayWindowStart + 86_400_000 - now) / 1000));
    return {
      ok: false,
      status: 429,
      retryAfterSeconds,
      kind: 'daily_quota',
      error: 'This app hit its daily request cap. Try again tomorrow or upgrade your plan.',
      snapshot: snapshotFor(opts.projectId, opts.tier, now),
    };
  }

  c.burstCount += 1;
  c.minuteCount += 1;
  c.dayCount += 1;
  return { ok: true, snapshot: snapshotFor(opts.projectId, opts.tier, now) };
}

/** Test seam: wipe in-memory counters. */
export function resetProjectQuotaStore(): void {
  store.clear();
}
