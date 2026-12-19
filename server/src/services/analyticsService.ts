/**
 * Traffic / uptime / bandwidth analytics.
 *
 * Aggregates ONLY recorded TrafficEvent rows and WatchdogCheck probes.
 * When a project has recorded zero traffic, `empty` is true and series is
 * empty — callers must not invent live numbers.
 */
import { prisma } from '../utils/prismaClient';
import { bandwidthQuotaBytesForTier } from '../utils/constants';
import { listAccessibleProjectIds } from './projectAccess';

export type AnalyticsRange = '24h' | '7d' | '30d';

export function parseAnalyticsRange(raw: unknown): AnalyticsRange | null {
  if (raw === '24h' || raw === '7d' || raw === '30d') return raw;
  if (raw === undefined || raw === null || raw === '') return '24h';
  return null;
}

export function rangeWindow(range: AnalyticsRange, now = new Date()): {
  start: Date;
  bucketMs: number;
  bucketCount: number;
} {
  if (range === '24h') {
    return { start: new Date(now.getTime() - 24 * 3600_000), bucketMs: 3600_000, bucketCount: 24 };
  }
  if (range === '7d') {
    return { start: new Date(now.getTime() - 7 * 24 * 3600_000), bucketMs: 6 * 3600_000, bucketCount: 28 };
  }
  return { start: new Date(now.getTime() - 30 * 24 * 3600_000), bucketMs: 24 * 3600_000, bucketCount: 30 };
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

export function statusBucket(code: number): '2xx' | '4xx' | '5xx' | 'other' {
  if (code >= 200 && code < 300) return '2xx';
  if (code >= 400 && code < 500) return '4xx';
  if (code >= 500 && code < 600) return '5xx';
  return 'other';
}

export interface AnalyticsBucket {
  t: string;
  requests: number;
  bandwidthBytes: number;
  errors: number;
  p95LatencyMs: number | null;
  uptimePercent: number | null;
}

export interface AnalyticsSnapshot {
  range: AnalyticsRange;
  empty: boolean;
  hasTraffic: boolean;
  hasUptime: boolean;
  totalRequests: number;
  bandwidthBytes: number;
  bandwidthQuotaBytes: number;
  bandwidthUsedPercent: number;
  uptimePercent: number | null;
  p95LatencyMs: number | null;
  statusBreakdown: { '2xx': number; '4xx': number; '5xx': number; other: number };
  series: AnalyticsBucket[];
  uptimeStrip: Array<{ t: string; status: 'up' | 'down' | 'degraded' | 'unknown'; uptimePercent: number | null }>;
}

interface EventRow {
  statusCode: number;
  bytesTransferred: bigint | number;
  latencyMs: number;
  recordedAt: Date;
}

interface CheckRow {
  status: string;
  responseTimeMs: number;
  checkedAt: Date;
}

function bytesOf(v: bigint | number): number {
  return typeof v === 'bigint' ? Number(v) : v;
}

export function aggregateAnalytics(opts: {
  range: AnalyticsRange;
  events: EventRow[];
  checks: CheckRow[];
  quotaBytes: number;
  now?: Date;
}): AnalyticsSnapshot {
  const now = opts.now ?? new Date();
  const { start, bucketMs, bucketCount } = rangeWindow(opts.range, now);
  const hasTraffic = opts.events.length > 0;
  const hasUptime = opts.checks.length > 0;
  const empty = !hasTraffic && !hasUptime;

  const statusBreakdown = { '2xx': 0, '4xx': 0, '5xx': 0, other: 0 };
  let bandwidthBytes = 0;
  const latencies: number[] = [];

  for (const e of opts.events) {
    statusBreakdown[statusBucket(e.statusCode)] += 1;
    bandwidthBytes += bytesOf(e.bytesTransferred);
    if (e.latencyMs >= 0) latencies.push(e.latencyMs);
  }

  const checkLatencies = opts.checks.map((c) => c.responseTimeMs).filter((n) => n >= 0);
  const p95LatencyMs = percentile(latencies.length > 0 ? latencies : checkLatencies, 95);

  let uptimePercent: number | null = null;
  if (hasUptime) {
    const up = opts.checks.filter((c) => c.status === 'up').length;
    uptimePercent = Math.round((up / opts.checks.length) * 10_000) / 100;
  }

  const series: AnalyticsBucket[] = [];
  const uptimeStrip: AnalyticsSnapshot['uptimeStrip'] = [];

  if (!empty) {
    for (let i = 0; i < bucketCount; i++) {
      const bucketStart = new Date(start.getTime() + i * bucketMs);
      const bucketEnd = new Date(bucketStart.getTime() + bucketMs);
      const bucketEvents = opts.events.filter(
        (e) => e.recordedAt >= bucketStart && e.recordedAt < bucketEnd,
      );
      const bucketChecks = opts.checks.filter(
        (c) => c.checkedAt >= bucketStart && c.checkedAt < bucketEnd,
      );
      const bucketLatencies = bucketEvents.map((e) => e.latencyMs);
      const bucketCheckLat = bucketChecks.map((c) => c.responseTimeMs);
      let bucketUptime: number | null = null;
      let stripStatus: 'up' | 'down' | 'degraded' | 'unknown' = 'unknown';
      if (bucketChecks.length > 0) {
        const up = bucketChecks.filter((c) => c.status === 'up').length;
        bucketUptime = Math.round((up / bucketChecks.length) * 10_000) / 100;
        if (bucketChecks.some((c) => c.status === 'down')) stripStatus = 'down';
        else if (bucketChecks.some((c) => c.status === 'degraded')) stripStatus = 'degraded';
        else stripStatus = 'up';
      }
      series.push({
        t: bucketStart.toISOString(),
        requests: bucketEvents.length,
        bandwidthBytes: bucketEvents.reduce((acc, e) => acc + bytesOf(e.bytesTransferred), 0),
        errors: bucketEvents.filter((e) => e.statusCode >= 400).length,
        p95LatencyMs: percentile(
          bucketLatencies.length > 0 ? bucketLatencies : bucketCheckLat,
          95,
        ),
        uptimePercent: bucketUptime,
      });
      uptimeStrip.push({
        t: bucketStart.toISOString(),
        status: stripStatus,
        uptimePercent: bucketUptime,
      });
    }
  }

  const quota = opts.quotaBytes > 0 ? opts.quotaBytes : 1;
  return {
    range: opts.range,
    empty,
    hasTraffic,
    hasUptime,
    totalRequests: opts.events.length,
    bandwidthBytes,
    bandwidthQuotaBytes: opts.quotaBytes,
    bandwidthUsedPercent: Math.min(100, Math.round((bandwidthBytes / quota) * 10_000) / 100),
    uptimePercent,
    p95LatencyMs,
    statusBreakdown,
    series,
    uptimeStrip,
  };
}

async function loadQuotaForOwner(ownerId: string): Promise<number> {
  const owner = await prisma.user.findUnique({
    where: { id: ownerId },
    select: { tier: true },
  });
  return bandwidthQuotaBytesForTier(owner?.tier ?? 'FREE');
}

async function loadEventsAndChecks(projectIds: string[], start: Date) {
  if (projectIds.length === 0) {
    return { events: [] as EventRow[], checks: [] as CheckRow[] };
  }
  const events = await prisma.trafficEvent.findMany({
    where: { projectId: { in: projectIds }, recordedAt: { gte: start } },
    select: {
      statusCode: true,
      bytesTransferred: true,
      latencyMs: true,
      recordedAt: true,
    },
  });
  const deployments = await prisma.deployment.findMany({
    where: { projectId: { in: projectIds } },
    select: { id: true },
  });
  const deploymentIds = deployments.map((d) => d.id);
  const checks =
    deploymentIds.length === 0
      ? []
      : await prisma.watchdogCheck.findMany({
          where: { deploymentId: { in: deploymentIds }, checkedAt: { gte: start } },
          select: { status: true, responseTimeMs: true, checkedAt: true },
        });
  return { events, checks };
}

export async function getProjectAnalytics(
  projectId: string,
  ownerId: string,
  range: AnalyticsRange,
): Promise<AnalyticsSnapshot> {
  const { start } = rangeWindow(range);
  const [{ events, checks }, quotaBytes] = await Promise.all([
    loadEventsAndChecks([projectId], start),
    loadQuotaForOwner(ownerId),
  ]);
  return aggregateAnalytics({ range, events, checks, quotaBytes });
}

export async function getOverviewAnalytics(
  userId: string,
  range: AnalyticsRange,
): Promise<AnalyticsSnapshot & { projectCount: number }> {
  const projectIds = await listAccessibleProjectIds(userId);
  const { start } = rangeWindow(range);
  const [{ events, checks }, user] = await Promise.all([
    loadEventsAndChecks(projectIds, start),
    prisma.user.findUnique({ where: { id: userId }, select: { tier: true } }),
  ]);
  const snapshot = aggregateAnalytics({
    range,
    events,
    checks,
    quotaBytes: bandwidthQuotaBytesForTier(user?.tier ?? 'FREE'),
  });
  return { ...snapshot, projectCount: projectIds.length };
}

export async function recordTrafficEvent(input: {
  projectId: string;
  deploymentId?: string | null;
  statusCode: number;
  bytesTransferred: number;
  latencyMs: number;
  path?: string | null;
}): Promise<void> {
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, lifecycleStatus: 'ACTIVE' },
    select: { id: true },
  });
  if (!project) return;
  await prisma.trafficEvent.create({
    data: {
      projectId: input.projectId,
      deploymentId: input.deploymentId ?? null,
      statusCode: input.statusCode,
      bytesTransferred: BigInt(Math.max(0, Math.floor(input.bytesTransferred))),
      latencyMs: Math.max(0, Math.floor(input.latencyMs)),
      path: input.path ?? null,
    },
  });
}
