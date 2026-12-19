import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AppShell from '../components/AppShell';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Skeleton from '../components/ui/Skeleton';
import DeploymentLogsPanel from '../components/deploy/DeploymentLogsPanel';
import { deploymentsApi } from '../lib/api';
import type { Deployment } from '../types';

export default function DeploymentLogs() {
  const { id, deploymentId } = useParams<{ id: string; deploymentId: string }>();
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!deploymentId) return;
    deploymentsApi
      .get(deploymentId)
      .then((res) => setDeployment((res.data as { deployment: Deployment }).deployment))
      .catch(() => setError('We could not load this version.'))
      .finally(() => setLoading(false));
  }, [deploymentId]);

  if (loading) {
    return (
      <AppShell>
        <Skeleton className="mb-3 h-6 w-40" />
        <Skeleton className="h-40 w-full" />
      </AppShell>
    );
  }

  if (error || !deployment || !deploymentId || !id) {
    return (
      <AppShell>
        <EmptyState
          title="Version not found"
          description={error || 'This deployment may have been removed.'}
          action={
            <Link to={id ? `/projects/${id}` : '/projects'}>
              <Button variant="secondary">Back to project</Button>
            </Link>
          }
        />
      </AppShell>
    );
  }

  const live = ['PENDING', 'UPLOADING', 'PINNING'].includes(deployment.status);

  return (
    <AppShell>
      <div>
        <div className="mb-1 flex items-center gap-2 text-xs text-ink-mut">
          <Link to="/projects" className="hover:text-ink">
            Projects
          </Link>
          <span>/</span>
          <Link to={`/projects/${id}`} className="hover:text-ink">
            Project
          </Link>
          <span>/</span>
          <span className="text-ink">v{deployment.version ?? '—'}</span>
        </div>
        <h1 className="font-display text-xl font-bold tracking-tight text-ink">
          Version logs
        </h1>
        <p className="mt-1 text-sm text-ink-mut">
          Timeline, durations, and the recorded publish log for this version.
        </p>
      </div>
      <DeploymentLogsPanel
        deploymentId={deploymentId}
        live={live}
        title={`v${deployment.version ?? ''} logs`}
      />
    </AppShell>
  );
}
