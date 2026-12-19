import { useCallback, useEffect, useState } from 'react';
import { Archive, Download, RotateCcw } from 'lucide-react';
import Card from '../ui/Card';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import { useToast } from '../ui/Toast';
import { extractApiError, projectsApi } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { canDeploy } from '../../lib/analyticsCharts';
import type { ProjectBackupRow } from '../../types';

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function BackupsPanel({
  projectId,
  role,
  onRestored,
}: {
  projectId: string;
  role?: string | null;
  onRestored?: () => void;
}) {
  const { success, error: toastError } = useToast();
  const deployer = canDeploy(role);
  const [backups, setBackups] = useState<ProjectBackupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(() => {
    setError('');
    setLoading(true);
    projectsApi
      .backups(projectId)
      .then((res) => setBackups((res.data as { backups: ProjectBackupRow[] }).backups))
      .catch((err) => setError(extractApiError(err, 'Could not load snapshots.')))
      .finally(() => setLoading(false));
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(): Promise<void> {
    setCreating(true);
    try {
      const res = await projectsApi.createBackup(projectId);
      const backup = (res.data as { backup: ProjectBackupRow }).backup;
      if (backup.status !== 'STORED') {
        toastError(backup.failureReason ?? 'The snapshot could not be stored.');
      } else {
        success('Snapshot stored');
      }
      load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not create a snapshot.'));
    } finally {
      setCreating(false);
    }
  }

  async function handleDownload(backup: ProjectBackupRow): Promise<void> {
    setBusyId(backup.id);
    try {
      const res = await projectsApi.downloadBackup(projectId, backup.id);
      downloadBlob(res.data as Blob, `cherri-snapshot-${backup.id.slice(0, 8)}.json`);
      success('Snapshot downloaded');
    } catch (err) {
      toastError(extractApiError(err, 'Could not download that snapshot.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRestore(backupId: string): Promise<void> {
    setBusyId(backupId);
    try {
      await projectsApi.restoreBackup(projectId, backupId);
      success('Project restored from snapshot');
      setConfirmId(null);
      load();
      onRestored?.();
    } catch (err) {
      toastError(extractApiError(err, 'Could not restore that snapshot.'));
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12" />
        <Skeleton className="h-20" />
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={<Archive size={24} />}
        title="Snapshots did not load"
        description={error}
        action={
          <Button variant="secondary" onClick={load}>
            Retry
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      {deployer && (
        <Button
          className="w-full"
          leftIcon={<Archive size={16} />}
          isLoading={creating}
          onClick={() => void handleCreate()}
        >
          Create snapshot now
        </Button>
      )}

      {backups.length === 0 ? (
        <EmptyState
          icon={<Archive size={24} />}
          title="No snapshots yet"
          description="Create a snapshot of the live deployment and project settings, or wait for the daily automatic snapshot."
        />
      ) : (
        backups.map((b) => (
          <Card key={b.id}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink truncate">{b.label}</p>
                <p className="text-xs text-ink-mut mt-1">
                  {new Date(b.createdAt).toLocaleString()} · {b.trigger === 'AUTO' ? 'Auto' : 'Manual'}
                </p>
              </div>
              <Badge
                variant={b.status === 'STORED' || b.status === 'RESTORED' ? 'success' : b.status === 'FAILED' ? 'error' : 'warning'}
              >
                {b.status === 'STORED' ? 'Stored' : b.status === 'RESTORED' ? 'Restored' : b.status === 'FAILED' ? 'Failed' : 'Pending'}
              </Badge>
            </div>
            <div className="mt-3 text-xs text-ink-mut space-y-1">
              <p>Size {formatBytes(Number(b.sizeBytes))}</p>
              <p className="font-mono break-all">Checksum {b.checksum ?? '—'}</p>
              {b.failureReason && <p className="text-red-400">{b.failureReason}</p>}
            </div>
            {deployer && (b.status === 'STORED' || b.status === 'RESTORED') && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<Download size={14} />}
                  disabled={busyId === b.id}
                  onClick={() => void handleDownload(b)}
                >
                  Download
                </Button>
                {confirmId === b.id ? (
                  <>
                    <Button
                      size="sm"
                      variant="danger"
                      isLoading={busyId === b.id}
                      onClick={() => void handleRestore(b.id)}
                    >
                      Confirm restore
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmId(null)}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<RotateCcw size={14} />}
                    onClick={() => setConfirmId(b.id)}
                  >
                    Restore
                  </Button>
                )}
              </div>
            )}
          </Card>
        ))
      )}
    </div>
  );
}
