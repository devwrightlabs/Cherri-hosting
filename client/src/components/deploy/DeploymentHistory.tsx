import { useEffect, useState } from 'react';
import { ExternalLink, History, RotateCcw, ScrollText, ShieldCheck } from 'lucide-react';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import EmptyState from '../ui/EmptyState';
import { formatBytes, formatDuration } from '../../lib/format';
import { deploymentStatusLabel } from '../../lib/statusLabels';
import {
  canRollbackHistoryItem,
  formatRollbackConfirmPrompt,
  getRollbackBannerState,
} from '../../lib/rollbackState';
import type { DeploymentHistoryItem } from '../../types';

interface DeploymentHistoryProps {
  projectId: string;
  items: DeploymentHistoryItem[];
  loading?: boolean;
  error?: string;
  rollingBackId?: string | null;
  allowRollback?: boolean;
  allowDeploy?: boolean;
  liveSiteUrl?: string | null;
  onRollback: (item: DeploymentHistoryItem) => Promise<void> | void;
  onRetry?: () => void;
}

export default function DeploymentHistory({
  projectId,
  items,
  loading = false,
  error,
  rollingBackId = null,
  allowRollback = true,
  allowDeploy = true,
  liveSiteUrl = null,
  onRollback,
  onRetry,
}: DeploymentHistoryProps) {
  const [sheetItem, setSheetItem] = useState<DeploymentHistoryItem | null>(null);
  const [rollbackError, setRollbackError] = useState<string>('');

  useEffect(() => {
    if (!sheetItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sheetItem]);

  // Loading state: 4 shimmer rows x 64px
  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading deployment history">
        <div className="h-16 rounded-2xl bg-surface-800 animate-pulse" />
        <div className="h-16 rounded-2xl bg-surface-800 animate-pulse" />
        <div className="h-16 rounded-2xl bg-surface-800 animate-pulse" />
        <div className="h-16 rounded-2xl bg-surface-800 animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <Card className="border-red-500/30 bg-red-500/10 space-y-3" role="alert">
        <p className="text-sm font-medium text-red-200">{error}</p>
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

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<History size={24} />}
        title="No previous deploys"
        description="Publish this project once and every version will land here, ready to inspect or restore in one tap."
        action={
          allowDeploy ? (
            <Button to={`/deploy?projectId=${projectId}`}>Deploy now</Button>
          ) : undefined
        }
      />
    );
  }

  const banner = getRollbackBannerState(items);

  async function handleConfirmRollback(): Promise<void> {
    if (!sheetItem) return;
    const target = sheetItem;
    setRollbackError('');
    try {
      await onRollback(target);
      setSheetItem(null);
    } catch {
      setRollbackError('Rollback didn\'t complete. Your live site was not changed.');
    }
  }

  return (
    <div className="space-y-3">
      {/* Proactive nudge when latest deploy failed while prior deploy is still Live */}
      {banner.latestFailed && banner.message && (
        <div
          className="rounded-2xl border border-[#0FB5AE]/35 bg-[#0FB5AE]/10 p-3.5 space-y-2.5"
          role="status"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-[#0FB5AE]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink">{banner.message}</p>
              {banner.liveItem && (
                <p className="mt-0.5 text-xs text-ink-mut">
                  {banner.liveItem.versionLabel} is still serving visitors while you fix the failed deploy.
                </p>
              )}
            </div>
          </div>
          {liveSiteUrl && (
            <a
              href={liveSiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#0FB5AE]/40 bg-surface-900/70 px-3 text-xs font-semibold text-[#0FB5AE] hover:bg-[#0FB5AE]/15 transition-colors"
            >
              <span>View live site</span>
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
        </div>
      )}

      {/* Rollback error banner */}
      {rollbackError && (
        <div
          className="rounded-2xl border border-red-500/35 bg-red-500/10 p-3.5 space-y-2.5"
          role="alert"
        >
          <p className="text-xs font-medium text-red-200">{rollbackError}</p>
          {sheetItem && (
            <Button
              variant="secondary"
              className="w-full min-h-[44px] justify-center"
              onClick={() => void handleConfirmRollback()}
            >
              Retry
            </Button>
          )}
        </div>
      )}

      {items.map((item) => {
        const canRollback = canRollbackHistoryItem(item, allowRollback);
        const isRollingBack = rollingBackId === item.id;

        return (
          <Card key={item.id} className={item.isActive ? 'border-[#0FB5AE]/40' : ''}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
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
                <p className="mt-1 text-xs text-ink-mut break-words">
                  {item.sourceNote || 'Published version'} · {item.hostingTarget} ·{' '}
                  {formatBytes(Number(item.size))} · {formatDuration(item.durationMs)}
                </p>
                <p className="mt-1 text-xs text-ink-mut">
                  {new Date(item.createdAt).toLocaleString()}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  to={`/projects/${projectId}/deployments/${item.id}`}
                  className="min-h-[44px]"
                >
                  <ScrollText size={14} aria-hidden="true" />
                  Logs
                </Button>
                {canRollback && (
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={isRollingBack}
                    disabled={rollingBackId !== null}
                    onClick={() => {
                      setRollbackError('');
                      setSheetItem(item);
                    }}
                    className="min-h-[44px] border-[#0FB5AE]/40 text-[#0FB5AE] hover:bg-[#0FB5AE]/10"
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Roll back to this
                  </Button>
                )}
              </div>
            </div>
          </Card>
        );
      })}

      {/* CH-3 · Confirmation bottom sheet */}
      {sheetItem && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rollback-sheet-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !rollingBackId) setSheetItem(null);
          }}
        >
          <div className="w-full max-w-[430px] rounded-3xl border border-hairline bg-surface-900 p-5 shadow-card space-y-4">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#0FB5AE]">
                Confirm rollback
              </p>
              <h3 id="rollback-sheet-title" className="font-display text-lg font-bold text-ink">
                {formatRollbackConfirmPrompt(sheetItem)}
              </h3>
              <p className="text-xs leading-relaxed text-ink-mut">
                {sheetItem.versionLabel} will become the active live version immediately. Your newer deploy stays in history so you can switch back anytime.
              </p>
            </div>

            {rollbackError && (
              <p className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200" role="alert">
                {rollbackError}
              </p>
            )}

            <div className="flex flex-col gap-2">
              <Button
                className="w-full min-h-[48px] justify-center bg-[#0FB5AE] text-[#0F1117] hover:bg-[#0FB5AE]/90"
                isLoading={rollingBackId === sheetItem.id}
                onClick={() => void handleConfirmRollback()}
              >
                Roll back
              </Button>
              <Button
                variant="secondary"
                className="w-full min-h-[44px] justify-center"
                disabled={rollingBackId === sheetItem.id}
                onClick={() => {
                  setRollbackError('');
                  setSheetItem(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
