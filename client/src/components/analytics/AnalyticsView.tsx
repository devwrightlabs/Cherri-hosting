import { Activity, Gauge, HardDrive, Radio } from 'lucide-react';
import Card from '../ui/Card';
import StatTile from '../ui/StatTile';
import EmptyState from '../ui/EmptyState';
import ProgressBar from '../ui/ProgressBar';
import Skeleton from '../ui/Skeleton';
import Sparkline from './Sparkline';
import RangeSwitcher from './RangeSwitcher';
import UsageCostWatchCard from './UsageCostWatchCard';
import { formatBytes } from '../../lib/format';
import { formatLatency, formatUptime } from '../../lib/analyticsCharts';
import type { AnalyticsRange, AnalyticsSnapshot } from '../../types';

function stripColor(status: string): string {
  if (status === 'up') return 'bg-live';
  if (status === 'degraded') return 'bg-amber-400';
  if (status === 'down') return 'bg-red-400';
  return 'bg-surface-600';
}

export default function AnalyticsView({
  analytics,
  range,
  onRangeChange,
  isLoading,
  error,
  onRetry,
}: {
  analytics: AnalyticsSnapshot | null;
  range: AnalyticsRange;
  onRangeChange: (range: AnalyticsRange) => void;
  isLoading: boolean;
  error: string;
  onRetry: () => void;
}) {
  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-11 w-48" />
        <UsageCostWatchCard analytics={null} isLoading />
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-40" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-4">
        <UsageCostWatchCard analytics={null} error={error} onRetry={onRetry} />
        <EmptyState
          icon={<Activity size={24} />}
          title="Analytics did not load"
          description={error}
          action={
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[44px] w-full rounded-xl bg-surface-800 border border-surface-600 text-sm text-ink"
            >
              Retry
            </button>
          }
        />
      </div>
    );
  }

  if (!analytics || analytics.empty) {
    return (
      <div className="space-y-4">
        <RangeSwitcher value={range} onChange={onRangeChange} />
        <UsageCostWatchCard analytics={analytics} />
        <EmptyState
          icon={<Radio size={24} />}
          title="No traffic recorded yet"
          description="Request counts, bandwidth, and latency appear here after this site receives real visits or uptime probes."
        />
      </div>
    );
  }

  const labels = analytics.series.map((b) => b.t);

  return (
    <div className="space-y-4">
      <RangeSwitcher value={range} onChange={onRangeChange} />

      {/* CH-2 · Usage & Cost Watch Before a Surprise Bill */}
      <UsageCostWatchCard analytics={analytics} />

      <div className="grid grid-cols-2 gap-3">
        <StatTile
          label="Requests"
          value={analytics.hasTraffic ? analytics.totalRequests.toLocaleString() : '—'}
          icon={<Activity size={16} />}
          mono
        />
        <StatTile
          label="p95 latency"
          value={formatLatency(analytics.p95LatencyMs)}
          icon={<Gauge size={16} />}
          mono
        />
        <StatTile
          label="Uptime"
          value={formatUptime(analytics.uptimePercent)}
          icon={<Radio size={16} />}
          mono
        />
        <StatTile
          label="Bandwidth"
          value={analytics.hasTraffic ? formatBytes(analytics.bandwidthBytes) : '—'}
          icon={<HardDrive size={16} />}
          mono
        />
      </div>

      <Card>
        <div className="flex items-center justify-between gap-2 text-xs text-ink-mut mb-2">
          <span>Bandwidth allowance</span>
          <span className="font-mono text-ink">
            {analytics.hasTraffic ? formatBytes(analytics.bandwidthBytes) : '—'} /{' '}
            {formatBytes(analytics.bandwidthQuotaBytes)}
          </span>
        </div>
        <ProgressBar
          value={analytics.bandwidthUsedPercent}
          tone={analytics.bandwidthUsedPercent >= 80 ? 'brand' : 'live'}
        />
      </Card>

      {analytics.hasUptime && analytics.uptimeStrip.length > 0 && (
        <Card>
          <p className="text-sm font-semibold text-ink mb-2">Uptime strip</p>
          <div className="flex gap-1 h-7 rounded-lg overflow-hidden">
            {analytics.uptimeStrip.map((slot) => (
              <div
                key={slot.t}
                title={`${new Date(slot.t).toLocaleString()} · ${slot.status}${
                  slot.uptimePercent !== null ? ` · ${slot.uptimePercent}%` : ''
                }`}
                className={`flex-1 min-w-[4px] ${stripColor(slot.status)}`}
              />
            ))}
          </div>
        </Card>
      )}

      {analytics.hasTraffic ? (
        <>
          <Card>
            <p className="text-sm font-semibold text-ink mb-2">Requests</p>
            <Sparkline
              values={analytics.series.map((b) => b.requests)}
              labels={labels}
              formatValue={(n) => `${n} requests`}
            />
          </Card>
          <Card>
            <p className="text-sm font-semibold text-ink mb-2">Bandwidth</p>
            <Sparkline
              values={analytics.series.map((b) => b.bandwidthBytes)}
              labels={labels}
              formatValue={(n) => formatBytes(n)}
              stroke="#22D3EE"
            />
          </Card>
          <Card>
            <p className="text-sm font-semibold text-ink mb-3">Status codes</p>
            <div className="grid grid-cols-3 gap-2 text-center">
              {(['2xx', '4xx', '5xx'] as const).map((key) => (
                <div key={key} className="rounded-xl bg-surface-800 border border-hairline py-3">
                  <p className="font-mono text-lg text-ink">{analytics.statusBreakdown[key]}</p>
                  <p className="text-xs text-ink-mut mt-1">{key}</p>
                </div>
              ))}
            </div>
          </Card>
        </>
      ) : (
        <EmptyState
          icon={<Activity size={24} />}
          title="No request traffic recorded"
          description="Uptime probes are in, but no visitor requests have been recorded for this range yet."
        />
      )}
    </div>
  );
}
