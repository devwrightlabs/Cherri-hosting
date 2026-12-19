import { useState } from 'react';
import { Link } from 'react-router-dom';
import { History, RotateCcw, ScrollText } from 'lucide-react';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import EmptyState from '../ui/EmptyState';
import { formatBytes, formatDuration } from '../../lib/format';
import { deploymentStatusLabel } from '../../lib/statusLabels';
import type { DeploymentHistoryItem } from '../../types';

interface DeploymentHistoryProps {
  projectId: string;
  items: DeploymentHistoryItem[];
  loading?: boolean;
  error?: string;
  rollingBackId?: string | null;
  allowRollback?: boolean;
  allowDeploy?: boolean;
  onRollback: (item: DeploymentHistoryItem) => Promise<void> | void;
}

export default function DeploymentHistory({
  projectId,
  items,
  loading = false,
  error,
  rollingBackId = null,
  allowRollback = true,
  allowDeploy = true,
  onRollback,
}: DeploymentHistoryProps) {
  const [confirmId, setConfirmId] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-24 rounded-2xl bg-surface-800 animate-pulse" />
        <div className="h-24 rounded-2xl bg-surface-800 animate-pulse" />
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

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<History size={24} />}
        title="No versions yet"
        description="Publish this project once and every version will land here, ready to inspect or restore."
        action={
          allowDeploy ? (
            <Link to={`/deploy?projectId=${projectId}`}>
              <Button>Deploy now</Button>
            </Link>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const canRollback =
          allowRollback &&
          !item.isActive &&
          (item.status === 'SUPERSEDED' || item.status === 'ACTIVE');
        const confirming = confirmId === item.id;
        return (
          <Card key={item.id} className={item.isActive ? 'border-gold/30' : ''}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-sm font-semibold text-ink">
                    {item.versionLabel}
                  </span>
                  {item.isActive && (
                    <Badge variant="success" dot>
                      Live
                    </Badge>
                  )}
                  <Badge variant={item.status === 'FAILED' ? 'error' : 'default'}>
                    {deploymentStatusLabel(item.status)}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-ink-mut">
                  {item.sourceNote || 'Published version'} · {item.hostingTarget} ·{' '}
                  {formatBytes(Number(item.size))} · {formatDuration(item.durationMs)}
                </p>
                <p className="mt-1 text-[11px] text-ink-mut">
                  {new Date(item.createdAt).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <Link to={`/projects/${projectId}/deployments/${item.id}`}>
                <Button size="sm" variant="secondary" leftIcon={<ScrollText size={16} />}>
                  View logs
                </Button>
              </Link>
              {canRollback && !confirming && (
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<RotateCcw size={16} />}
                  onClick={() => setConfirmId(item.id)}
                >
                  Roll back to {item.versionLabel}
                </Button>
              )}
            </div>

            {confirming && (
              <div className="mt-3 rounded-xl border border-cherry-500/30 bg-surface-800 p-3">
                <p className="text-sm text-ink">
                  Restore {item.versionLabel} as the live site? The current version stays in
                  history and can be restored later.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    isLoading={rollingBackId === item.id}
                    onClick={() => {
                      void Promise.resolve(onRollback(item)).finally(() => setConfirmId(null));
                    }}
                  >
                    Confirm rollback
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={rollingBackId === item.id}
                    onClick={() => setConfirmId(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
