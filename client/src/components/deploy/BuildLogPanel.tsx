import { useEffect, useRef } from 'react';
import Card from '../ui/Card';
import DeployFailureExplainerCard from './DeployFailureExplainerCard';
import { BuildJobInfo, BuildStatus } from '../../api/deployApi';

interface BuildLogPanelProps {
  info: BuildJobInfo;
  /** Re-run the same upload/import after a failure. */
  onRetry?: () => void;
  /** Start over — discard this build and return to the drop zone. */
  onReset: () => void;
}

const STATUS_LABEL: Record<BuildStatus, string> = {
  QUEUED: 'Queued…',
  INSTALLING: 'Installing dependencies…',
  BUILDING: 'Building…',
  COLLECTING: 'Collecting output…',
  DONE: 'Build complete',
  FAILED: 'Build failed',
};

export default function BuildLogPanel({ info, onRetry, onReset }: BuildLogPanelProps) {
  const logRef = useRef<HTMLPreElement | null>(null);
  const failed = info.status === 'FAILED';
  const running =
    info.status === 'QUEUED' ||
    info.status === 'INSTALLING' ||
    info.status === 'BUILDING' ||
    info.status === 'COLLECTING';

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [info.logs]);

  if (failed) {
    return (
      <DeployFailureExplainerCard
        failure={{
          error: info.error,
          logs: info.logs,
          phase: info.status === 'FAILED' ? 'build' : null,
        }}
        onRetry={onRetry}
        onUploadFixed={onReset}
      />
    );
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          {running && (
            <span className="w-2 h-2 rounded-full bg-[#0FB5AE] animate-pulse flex-shrink-0" />
          )}
          {info.status === 'DONE' && (
            <span className="w-2 h-2 rounded-full bg-emerald-400 flex-shrink-0" />
          )}
          <h2 className="text-sm font-semibold text-ink truncate">
            {STATUS_LABEL[info.status]}
          </h2>
        </div>
        <span className="text-[12px] uppercase tracking-wider text-ink-mut font-mono flex-shrink-0">
          {info.packageManager}
        </span>
      </div>

      <p className="text-ink-mut text-xs leading-relaxed mb-3">
        Cherri is building your app on the server — these are the real build logs.
        Building runs your project&apos;s own scripts, so it can take a minute.
      </p>

      <pre
        ref={logRef}
        className="bg-black/60 border border-hairline rounded-xl p-3.5 text-[12px] leading-relaxed text-ink-mut font-mono overflow-auto max-h-72 whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
      >
        {info.logs || 'Starting…'}
      </pre>
    </Card>
  );
}
