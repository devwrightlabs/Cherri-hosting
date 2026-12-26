import { useCallback, useEffect, useRef, useState } from 'react';
import Card from '../ui/Card';
import { deploymentsApi, extractApiError } from '../../lib/api';
import type { DeploymentLogLine, DeploymentLogsPayload, TimelineStep } from '../../types';
import BuildTimeline from './BuildTimeline';
import LiveLogViewer from './LiveLogViewer';
import DeployFailureExplainerCard from './DeployFailureExplainerCard';

interface DeploymentLogsPanelProps {
  deploymentId: string;
  live?: boolean;
  title?: string;
}

export default function DeploymentLogsPanel({
  deploymentId,
  live = false,
  title = 'Build timeline & logs',
}: DeploymentLogsPanelProps) {
  const [timeline, setTimeline] = useState<TimelineStep[]>([]);
  const [lines, setLines] = useState<DeploymentLogLine[]>([]);
  const [deployStatus, setDeployStatus] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [copied, setCopied] = useState(false);
  const cursorRef = useRef(0);

  const load = useCallback(
    async (after = 0, replace = false) => {
      try {
        const res = await deploymentsApi.logs(deploymentId, {
          cursor: after || undefined,
          limit: 500,
        });
        const payload = res.data as DeploymentLogsPayload;
        setTimeline(payload.timeline);
        setDeployStatus(payload.status);
        setLines((prev) => (replace || after === 0 ? payload.lines : [...prev, ...payload.lines]));
        if (payload.nextCursor) {
          cursorRef.current = payload.nextCursor;
        }
        setError('');
        return payload.status;
      } catch (err) {
        setError(extractApiError(err, 'Could not load logs for this version.'));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [deploymentId],
  );

  useEffect(() => {
    setLoading(true);
    setLines([]);
    cursorRef.current = 0;
    void load(0, true);
  }, [load]);

  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => {
      void load(cursorRef.current, false);
    }, 1500);
    return () => window.clearInterval(id);
  }, [live, load]);

  async function handleCopy(): Promise<void> {
    const text = lines.map((line) => `${line.level} ${line.message}`).join('\n');
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  async function handleDownload(): Promise<void> {
    setDownloading(true);
    try {
      const res = await deploymentsApi.downloadLogs(deploymentId);
      const blob = res.data as Blob;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cherri-${deploymentId.slice(0, 8)}.log`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(extractApiError(err, 'Could not download the log file.'));
    } finally {
      setDownloading(false);
    }
  }

  const isFailed = deployStatus === 'FAILED';
  const rawLogsText = lines.map((line) => `[${line.level}] ${line.message}`).join('\n');

  return (
    <div className="space-y-4">
      {isFailed && !loading && (
        <DeployFailureExplainerCard
          failure={{
            error: error || 'Deployment failed',
            logs: rawLogsText,
          }}
        />
      )}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-ink">{title}</h2>
          {copied && <span className="text-xs text-live">Copied</span>}
        </div>
        <div className="space-y-5">
          <BuildTimeline steps={timeline} loading={loading} error={error && timeline.length === 0 ? error : undefined} />
          <LiveLogViewer
            lines={lines}
            loading={loading}
            error={error && timeline.length > 0 ? error : undefined}
            onCopy={() => void handleCopy()}
            onDownload={() => void handleDownload()}
            downloading={downloading}
          />
        </div>
      </Card>
    </div>
  );
}
