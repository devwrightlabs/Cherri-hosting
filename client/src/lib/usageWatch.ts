/**
 * CH-2 · Usage & Cost Watch Before a Surprise Bill
 *
 * Pure analyzer over the existing AnalyticsSnapshot payload returned by
 * GET /api/analytics/overview and GET /api/projects/:id/analytics.
 *
 * Strict guardrails:
 *   - Uses ONLY metrics the existing backend already exposes.
 *   - Never invents numbers: returns "—" until real traffic is recorded.
 *   - Zero USD/dollar signs or prepaid credit displays.
 */

import type { AnalyticsSnapshot } from '../types';
import { formatBytes } from './format';

export type UsageWatchStatus = 'empty' | 'normal' | 'spike' | 'approaching-cap';

export interface UsageWatchSummary {
  status: UsageWatchStatus;
  verdictLabel: string;
  nudge: string | null;
  requestsDisplay: string;
  bandwidthDisplay: string;
  bandwidthUsedPercent: number | null;
  trendPercent: number | null;
  trendLabel: string;
  whatChanged: string[];
}

export function analyzeUsageWatch(analytics: AnalyticsSnapshot | null): UsageWatchSummary {
  if (!analytics || analytics.empty || !analytics.hasTraffic) {
    return {
      status: 'empty',
      verdictLabel: 'No traffic yet',
      nudge: null,
      requestsDisplay: '—',
      bandwidthDisplay: '—',
      bandwidthUsedPercent: null,
      trendPercent: null,
      trendLabel: '—',
      whatChanged: [],
    };
  }

  const requestsDisplay = analytics.totalRequests.toLocaleString();
  const bandwidthDisplay = formatBytes(analytics.bandwidthBytes);
  const bandwidthUsedPercent = Number.isFinite(analytics.bandwidthUsedPercent)
    ? Math.max(0, Math.round(analytics.bandwidthUsedPercent))
    : null;

  // Compare recent half vs earlier half of recorded series buckets
  let trendPercent: number | null = null;
  let trendLabel = 'Steady vs earlier in period';
  let spikeDetected = false;

  const series = analytics.series ?? [];
  if (series.length >= 4) {
    const mid = Math.floor(series.length / 2);
    const earlierSum = series.slice(0, mid).reduce((acc, b) => acc + b.requests, 0);
    const recentSum = series.slice(mid).reduce((acc, b) => acc + b.requests, 0);

    if (earlierSum > 0) {
      trendPercent = Math.round(((recentSum - earlierSum) / earlierSum) * 100);
      if (trendPercent >= 100 && recentSum >= 50) {
        spikeDetected = true;
      }
      trendLabel =
        trendPercent > 0
          ? `+${trendPercent}% vs earlier half`
          : trendPercent < 0
            ? `${trendPercent}% vs earlier half`
            : '0% vs earlier half';
    } else if (recentSum >= 100) {
      spikeDetected = true;
      trendLabel = 'New traffic surge in recent window';
    }
  }

  // Also check single-bucket spike (>= 3x average bucket with meaningful volume)
  if (!spikeDetected && series.length >= 3) {
    const avg = analytics.totalRequests / series.length;
    const peak = Math.max(...series.map((b) => b.requests));
    if (avg > 0 && peak >= avg * 3 && peak >= 50) {
      spikeDetected = true;
    }
  }

  const approachingCap = bandwidthUsedPercent !== null && bandwidthUsedPercent >= 80;

  let status: UsageWatchStatus = 'normal';
  let verdictLabel = 'Usage normal';
  let nudge: string | null = null;

  if (spikeDetected) {
    status = 'spike';
    verdictLabel = 'Traffic spike detected';
    nudge =
      'Requests are well above your usual level. Check whether this is real visitors or automated traffic.';
  } else if (approachingCap) {
    status = 'approaching-cap';
    verdictLabel = 'Approaching bandwidth limit';
    nudge = `You have used ${bandwidthUsedPercent}% of this period's included bandwidth. Review heavy assets before hitting your plan cap.`;
  }

  const whatChanged: string[] = [];
  if (series.length > 0) {
    const peakBucket = series.reduce(
      (best, cur) => (cur.requests > best.requests ? cur : best),
      series[0],
    );
    if (peakBucket.requests > 0) {
      whatChanged.push(
        `Peak bucket hit ${peakBucket.requests.toLocaleString()} requests (${formatBytes(peakBucket.bandwidthBytes)}).`,
      );
    }
  }

  if (bandwidthUsedPercent !== null && analytics.bandwidthQuotaBytes > 0) {
    whatChanged.push(
      `Bandwidth is at ${bandwidthUsedPercent}% of your ${formatBytes(analytics.bandwidthQuotaBytes)} period allowance.`,
    );
  }

  const errorRequests =
    (analytics.statusBreakdown?.['4xx'] ?? 0) + (analytics.statusBreakdown?.['5xx'] ?? 0);
  if (errorRequests > 0 && analytics.totalRequests > 0) {
    const errPct = Math.round((errorRequests / analytics.totalRequests) * 100);
    whatChanged.push(
      `${errorRequests.toLocaleString()} non-2xx responses (${errPct}% of requests) — elevated 4xx counts often signal bots or scrapers.`,
    );
  } else {
    whatChanged.push('All recorded responses in this window returned healthy 2xx status codes.');
  }

  return {
    status,
    verdictLabel,
    nudge,
    requestsDisplay,
    bandwidthDisplay,
    bandwidthUsedPercent,
    trendPercent,
    trendLabel,
    whatChanged,
  };
}
