import { useState } from 'react';
import { Cloud, Database, ExternalLink, RotateCcw } from 'lucide-react';
import { Deployment } from '../../types';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import { deploymentStatusBadge, deploymentStatusLabel, ownerFacingReview } from '../../lib/statusLabels';
import { rollbackLabel } from '../../lib/hostingCopy';
import { deploymentsApi, extractApiError } from '../../lib/api';
import { useToast } from '../ui/Toast';

interface DeploymentCardProps {
  deployment: Deployment;
  onRolledBack?: (deployment: Deployment) => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export default function DeploymentCard({ deployment, onRolledBack }: DeploymentCardProps) {
  const variant = deploymentStatusBadge(deployment.status);
  const reviewCopy = ownerFacingReview(deployment);
  const preview = deployment.previewUrl || deployment.gateway;
  const version = deployment.versionNumber ?? 1;
  const { success, error: toastError } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [rollbackError, setRollbackError] = useState('');
  const [rollbackOk, setRollbackOk] = useState('');

  async function handleRollback(): Promise<void> {
    setRolling(true);
    setRollbackError('');
    try {
      const res = await deploymentsApi.rollback(deployment.id);
      const updated = (res.data as { deployment: Deployment; message?: string }).deployment;
      const message =
        (res.data as { message?: string }).message ?? `Rolled back to v${version}.`;
      setRollbackOk(message);
      success(message);
      onRolledBack?.(updated);
      setConfirming(false);
    } catch (err) {
      const msg = extractApiError(err, 'Could not roll back this version. Try again.');
      setRollbackError(msg);
      toastError(msg);
    } finally {
      setRolling(false);
    }
  }

  return (
    <article className="rounded-2xl bg-surface-900 border border-hairline shadow-card p-5 animate-fade-in hover:border-cherry-500/35 transition-colors">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="font-mono text-xs text-gold">v{version}</span>
          <Badge variant={variant} dot>
            {deploymentStatusLabel(deployment.status)}
          </Badge>
          {deployment.isCurrent && (
            <Badge variant="success">Current</Badge>
          )}
          <span className="inline-flex items-center gap-1 rounded-full border border-cherry-500/30 bg-cherry-500/10 px-2 py-0.5 text-[11px] text-cherry-200">
            <Cloud size={12} aria-hidden="true" />
            Cloudflare Edge
          </span>
          {(deployment.ipfsPinned || deployment.hostingTarget === 'CLOUDFLARE_IPFS') && (
            <span className="inline-flex items-center gap-1 rounded-full border border-gold/30 bg-gold/10 px-2 py-0.5 text-[11px] text-gold">
              <Database size={12} aria-hidden="true" />
              IPFS
            </span>
          )}
        </div>
        <span className="text-ink-mut text-xs font-mono shrink-0">
          {formatBytes(deployment.size)}
        </span>
      </div>

      {reviewCopy && (
        <p
          className={`text-sm leading-relaxed mb-3 ${
            deployment.status === 'REJECTED' ? 'text-red-300' : 'text-amber-200'
          }`}
        >
          {reviewCopy}
        </p>
      )}

      {preview && (
        <a
          href={preview}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm text-cherry-300 hover:text-cherry-200 transition-colors max-w-full min-h-[44px]"
        >
          <span className="truncate">{preview}</span>
          <ExternalLink size={14} className="shrink-0" aria-hidden="true" />
        </a>
      )}

      {deployment.ipfsAddonMessage && (
        <p className="mt-2 text-xs text-gold leading-relaxed">{deployment.ipfsAddonMessage}</p>
      )}

      {deployment.status === 'ACTIVE' && !deployment.isCurrent && onRolledBack && (
        <div className="mt-3">
          {!confirming ? (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<RotateCcw size={14} aria-hidden="true" />}
              onClick={() => setConfirming(true)}
            >
              {rollbackLabel(version)}
            </Button>
          ) : (
            <div className="rounded-xl border border-gold/30 bg-surface-800 p-3 space-y-2">
              <p className="text-xs text-ink leading-relaxed">
                Make v{version} the current live version? Later versions stay in history.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" isLoading={rolling} onClick={() => void handleRollback()}>
                  Confirm rollback
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={rolling}
                  onClick={() => setConfirming(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {rollbackError && (
        <p className="mt-2 text-xs text-red-400" role="alert">
          {rollbackError}
        </p>
      )}
      {rollbackOk && (
        <p className="mt-2 text-xs text-live" role="status">
          {rollbackOk}
        </p>
      )}
    </article>
  );
}
