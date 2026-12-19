import { Check, Circle, Loader2, Minus, X } from 'lucide-react';
import { formatDuration } from '../../lib/format';
import type { TimelineStep, TimelineStepName } from '../../types';

const STEP_LABEL: Record<TimelineStepName, string> = {
  queued: 'Queued',
  validating: 'Validating',
  building: 'Building',
  uploading: 'Uploading',
  publishing: 'Publishing',
  live: 'Live',
  failed: 'Failed',
};

function StepIcon({ status }: { status: TimelineStep['status'] }) {
  if (status === 'succeeded') {
    return (
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-live/15 text-live">
        <Check size={16} strokeWidth={2.4} />
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-red-500/15 text-red-400">
        <X size={16} strokeWidth={2.4} />
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-cherry-500/15 text-cherry-300">
        <Loader2 size={16} className="animate-spin" />
      </span>
    );
  }
  if (status === 'skipped') {
    return (
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-800 text-ink-mut">
        <Minus size={16} />
      </span>
    );
  }
  return (
    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-800 text-ink-mut">
      <Circle size={12} />
    </span>
  );
}

interface BuildTimelineProps {
  steps: TimelineStep[];
  loading?: boolean;
  error?: string;
}

export default function BuildTimeline({ steps, loading = false, error }: BuildTimelineProps) {
  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading build timeline">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-12 rounded-xl bg-surface-800 animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-3 text-sm text-red-300">
        {error}
      </p>
    );
  }

  if (steps.length === 0) {
    return (
      <p className="text-sm text-ink-mut">
        Timeline steps appear here as soon as this version starts publishing.
      </p>
    );
  }

  const visible = steps.filter((step) => step.step !== 'failed' || step.status === 'failed');

  return (
    <ol className="space-y-2">
      {visible.map((step) => (
        <li
          key={step.step}
          className="flex items-start gap-3 rounded-xl border border-hairline bg-surface-800/70 px-3 py-2.5"
        >
          <StepIcon status={step.status} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-ink">{STEP_LABEL[step.step]}</p>
              <span className="shrink-0 font-mono text-[11px] text-ink-mut">
                {step.status === 'running' ? 'now' : formatDuration(step.durationMs)}
              </span>
            </div>
            {step.detail && (
              <p className="mt-0.5 text-xs leading-relaxed text-ink-mut">{step.detail}</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
