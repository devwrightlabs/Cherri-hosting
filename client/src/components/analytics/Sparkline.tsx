import { useMemo, useState } from 'react';
import { nearestIndex, sparklinePoints } from '../../lib/analyticsCharts';

interface SparklineProps {
  values: number[];
  labels: string[];
  formatValue: (n: number) => string;
  stroke?: string;
  height?: number;
  emptyLabel?: string;
}

export default function Sparkline({
  values,
  labels,
  formatValue,
  stroke = '#06B6D4',
  height = 120,
  emptyLabel = 'No recorded points in this range',
}: SparklineProps) {
  const width = 320;
  const [hover, setHover] = useState<number | null>(null);
  const points = useMemo(() => sparklinePoints(values, width, height), [values, height]);

  if (values.length === 0) {
    return (
      <div className="h-[120px] flex items-center justify-center text-xs text-ink-mut">
        {emptyLabel}
      </div>
    );
  }

  const active = hover !== null ? values[hover] : values[values.length - 1];
  const activeLabel = hover !== null ? labels[hover] : labels[labels.length - 1];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[120px] touch-none"
        role="img"
        aria-label="Time series chart"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setHover(nearestIndex(e.clientX, rect.left, rect.width, values.length));
        }}
        onTouchStart={(e) => {
          const touch = e.touches[0];
          if (!touch) return;
          const rect = e.currentTarget.getBoundingClientRect();
          setHover(nearestIndex(touch.clientX, rect.left, rect.width, values.length));
        }}
      >
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={points}
        />
        {hover !== null && points && (
          <circle
            cx={points.split(' ')[hover]?.split(',')[0]}
            cy={points.split(' ')[hover]?.split(',')[1]}
            r="4"
            fill={stroke}
          />
        )}
      </svg>
      <div className="mt-2 flex items-center justify-between text-xs text-ink-mut min-h-[20px]">
        <span className="truncate">{activeLabel ? new Date(activeLabel).toLocaleString() : ''}</span>
        <span className="font-mono text-ink">{formatValue(active ?? 0)}</span>
      </div>
    </div>
  );
}
