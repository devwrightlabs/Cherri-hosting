import type { AnalyticsRange } from '../../types';

const RANGES: AnalyticsRange[] = ['24h', '7d', '30d'];

export default function RangeSwitcher({
  value,
  onChange,
}: {
  value: AnalyticsRange;
  onChange: (range: AnalyticsRange) => void;
}) {
  return (
    <div className="flex gap-2" role="tablist" aria-label="Time range">
      {RANGES.map((range) => {
        const active = range === value;
        return (
          <button
            key={range}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(range)}
            className={`min-h-[44px] min-w-[44px] px-4 rounded-xl text-sm font-medium transition-all ${
              active
                ? 'bg-cherry-gradient text-surface-950 shadow-gold-sm'
                : 'bg-surface-800 text-ink-mut border border-surface-600 hover:text-ink'
            }`}
          >
            {range}
          </button>
        );
      })}
    </div>
  );
}
