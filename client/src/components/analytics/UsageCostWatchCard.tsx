import { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { analyzeUsageWatch } from '../../lib/usageWatch';
import type { AnalyticsSnapshot } from '../../types';

export interface UsageCostWatchCardProps {
  analytics: AnalyticsSnapshot | null;
  isLoading?: boolean;
  error?: string;
  onRetry?: () => void;
}

export default function UsageCostWatchCard({
  analytics,
  isLoading = false,
  error = '',
  onRetry,
}: UsageCostWatchCardProps) {
  const [expanded, setExpanded] = useState(false);

  // Loading state: shimmer card x 140px
  if (isLoading) {
    return (
      <div
        className="h-[140px] w-full rounded-2xl border border-hairline bg-surface-800 animate-pulse"
        aria-busy="true"
        aria-label="Loading usage watch"
      />
    );
  }

  // Error state
  if (error) {
    return (
      <Card className="border-red-500/30 bg-red-500/5 space-y-3" role="alert">
        <p className="text-sm font-semibold text-ink">Usage data is unavailable right now.</p>
        <p className="text-xs text-ink-mut leading-relaxed">
          Your hosted sites are unaffected. Try refreshing in a moment.
        </p>
        {onRetry && (
          <Button
            variant="secondary"
            className="w-full min-h-[44px] justify-center"
            onClick={onRetry}
          >
            Retry
          </Button>
        )}
      </Card>
    );
  }

  const summary = analyzeUsageWatch(analytics);

  // Empty state
  if (summary.status === 'empty') {
    return (
      <Card className="space-y-3">
        <div className="flex items-center gap-2 text-[#0FB5AE]">
          <Activity size={18} aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Usage watch</h2>
        </div>
        <p className="text-xs text-ink-mut leading-relaxed">
          Usage appears after your first deploy. Requests and bandwidth are shown from real recorded traffic only.
        </p>
        <Button to="/deploy" className="w-full min-h-[44px] justify-center bg-[#0FB5AE] text-[#0F1117]">
          Deploy a site
        </Button>
      </Card>
    );
  }

  const isAlert = summary.status === 'spike' || summary.status === 'approaching-cap';

  return (
    <Card
      className={`space-y-3.5 ${isAlert ? 'border-amber-500/35' : 'border-[#0FB5AE]/25'}`}
      role="region"
      aria-label="Usage and traffic watch"
    >
      {/* Verdict strip */}
      <div
        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 ${
          isAlert
            ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
            : 'border-[#0FB5AE]/30 bg-[#0FB5AE]/10 text-[#0FB5AE]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {isAlert ? (
            <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
          )}
          <span className="text-xs font-semibold truncate">{summary.verdictLabel}</span>
        </div>
        <span className="shrink-0 text-xs font-mono text-ink-mut">{summary.trendLabel}</span>
      </div>

      {/* Metrics row */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-hairline bg-surface-800/70 p-3">
          <p className="text-xs text-ink-mut">Bandwidth this period</p>
          <p className="mt-1 font-mono text-base font-bold text-ink">
            {summary.bandwidthDisplay}
          </p>
          {summary.bandwidthUsedPercent !== null && (
            <p className="mt-0.5 text-xs text-ink-mut">
              {summary.bandwidthUsedPercent}% of allowance
            </p>
          )}
        </div>
        <div className="rounded-xl border border-hairline bg-surface-800/70 p-3">
          <p className="text-xs text-ink-mut">Requests</p>
          <p className="mt-1 font-mono text-base font-bold text-ink">
            {summary.requestsDisplay}
          </p>
          <p className="mt-0.5 text-xs text-ink-mut">Recorded traffic</p>
        </div>
      </div>

      {/* Proactive spike nudge */}
      {summary.nudge && (
        <p className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2.5 text-xs leading-relaxed text-amber-200">
          {summary.nudge}
        </p>
      )}

      {/* 1-tap See what changed */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full min-h-[44px] items-center justify-between rounded-xl border border-hairline bg-surface-800/70 px-3.5 text-xs font-medium text-ink hover:border-[#0FB5AE]/40 transition-colors"
      >
        <span>See what changed</span>
        {expanded ? (
          <ChevronUp size={16} aria-hidden="true" />
        ) : (
          <ChevronDown size={16} aria-hidden="true" />
        )}
      </button>

      {expanded && summary.whatChanged.length > 0 && (
        <ul className="space-y-1.5 rounded-xl border border-hairline bg-surface-950/60 p-3 text-xs leading-relaxed text-ink-mut">
          {summary.whatChanged.map((line, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0FB5AE]" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
