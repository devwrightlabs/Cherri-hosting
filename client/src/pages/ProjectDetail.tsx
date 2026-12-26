import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { AxiosError } from 'axios';
import AppShell from '../components/AppShell';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Skeleton from '../components/ui/Skeleton';
import ErrorState from '../components/ui/ErrorState';
import SecurityIsolationPanel from '../components/project/SecurityIsolationPanel';
import CustomHttpsDomains from '../components/dashboard/CustomHttpsDomains';
import PiPortalSetupPanel from '../components/project/PiPortalSetupPanel';
import PiStudioImportPanel from '../components/pi/PiStudioImportPanel';
import PiReadinessScorecard from '../components/pi/PiReadinessScorecard';
import PiPaymentProxyPanel from '../components/pi/PiPaymentProxyPanel';
import DeploymentHistory from '../components/deploy/DeploymentHistory';
import DeploymentLogsPanel from '../components/deploy/DeploymentLogsPanel';
import { Cloud, Database } from 'lucide-react';
import { useToast } from '../components/ui/Toast';
import { projectsApi, deploymentsApi, statusApi, extractApiError } from '../lib/api';
import { Project, Deployment, AnalyticsRange, AnalyticsSnapshot, DeploymentHistoryItem } from '../types';
import AnalyticsView from '../components/analytics/AnalyticsView';
import TeamPanel from '../components/project/TeamPanel';
import BackupsPanel from '../components/project/BackupsPanel';
import UsageSpendCapsPanel from '../components/billing/UsageSpendCapsPanel';
import EnvVarsPanel from '../components/project/EnvVarsPanel';
import DomainsDnsPanel from '../components/project/DomainsDnsPanel';
import { canAdmin, canDeploy } from '../lib/analyticsCharts';

type DetailTab = 'overview' | 'analytics' | 'team' | 'backups' | 'env' | 'dns';

/** Trigger a browser download for a Blob payload. */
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

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [project, setProject] = useState<Project | null>(null);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [history, setHistory] = useState<DeploymentHistoryItem[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(true);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  // Sanitized backend-provider outage flag (never reveals the provider).
  const [backendOutage, setBackendOutage] = useState(false);

  // Data & Portability + Danger Zone state.
  const [exportingSite, setExportingSite] = useState(false);
  const [exportingDb, setExportingDb] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [tab, setTab] = useState<DetailTab>('overview');
  const [range, setRange] = useState<AnalyticsRange>('24h');
  const [analytics, setAnalytics] = useState<AnalyticsSnapshot | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');

  async function loadProject(projectId: string): Promise<void> {
    const [projRes, deplRes, historyRes] = await Promise.all([
      projectsApi.get(projectId),
      deploymentsApi.listByProject(projectId),
      projectsApi.deploymentHistory(projectId),
    ]);
    setProject((projRes.data as { project: Project }).project);
    setDeployments((deplRes.data as { deployments: Deployment[] }).deployments);
    setHistory(historyRes.data.deployments);
    setHistoryError('');
  }

  useEffect(() => {
    if (!id) return;
    setHistoryLoading(true);
    loadProject(id)
      .catch(() => setError('We could not load this project.'))
      .finally(() => {
        setIsLoading(false);
        setHistoryLoading(false);
      });
  }, [id]);

  useEffect(() => {
    if (!id || tab !== 'analytics') return;
    setAnalyticsLoading(true);
    setAnalyticsError('');
    projectsApi
      .analytics(id, range)
      .then((res) => setAnalytics((res.data as { analytics: AnalyticsSnapshot }).analytics))
      .catch((err) => setAnalyticsError(extractApiError(err, 'Could not load analytics.')))
      .finally(() => setAnalyticsLoading(false));
  }, [id, tab, range]);

  // Poll the sanitized backend-provider health so we can reassure the user that
  // their IPFS site is unaffected during a backend outage. Best-effort: any
  // failure simply leaves the flag false (no false outage shown).
  useEffect(() => {
    let active = true;
    const load = () => {
      statusApi
        .get()
        .then((res) => {
          if (active) setBackendOutage(res.data.backendProvider.state === 'outage');
        })
        .catch(() => undefined);
    };
    load();
    const intervalId = setInterval(load, 60_000);
    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, []);

  // Parse a JSON error message out of an Axios blob-typed error response.
  async function readBlobError(err: unknown, fallback: string): Promise<string> {
    const ax = err as AxiosError;
    const data = ax.response?.data;
    if (data instanceof Blob) {
      try {
        const parsed = JSON.parse(await data.text());
        return parsed.error ?? fallback;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }

  async function handleExportSite(): Promise<void> {
    if (!id) return;
    setExportingSite(true);
    try {
      const res = await projectsApi.exportSiteArchive(id);
      const contentType = String(res.headers['content-type'] ?? '');
      const blob = res.data as Blob;
      if (contentType.includes('application/json')) {
        // Honest fallback: gateway could not build an archive; CID/links remain.
        const parsed = JSON.parse(await blob.text());
        toastError(
          parsed.archiveUnavailableReason ??
            'Archive unavailable — your files remain at the CID and gateway links.',
        );
        return;
      }
      downloadBlob(blob, `${project?.name ?? 'site'}.car`);
      success('Site archive downloaded — a .car file is a portable copy of your whole site');
    } catch (err) {
      toastError(await readBlobError(err, 'We could not export your site right now.'));
    } finally {
      setExportingSite(false);
    }
  }

  async function handleExportDb(): Promise<void> {
    if (!id) return;
    setExportingDb(true);
    try {
      const res = await projectsApi.exportDatabase(id);
      downloadBlob(res.data as Blob, `${project?.name ?? 'database'}.dump`);
      success('Database export downloaded');
    } catch (err) {
      toastError(
        await readBlobError(
          err,
          'Your database export is not available yet — it becomes available once your backend is live.',
        ),
      );
    } finally {
      setExportingDb(false);
    }
  }

  async function handleDelete(): Promise<void> {
    if (!id) return;
    setDeleting(true);
    try {
      const res = await projectsApi.delete(id);
      if (res.status === 202) {
        // Honest in-progress teardown — never a fake "deleted".
        toastError(
          (res.data as { message?: string })?.message ??
            'Your app is being deleted; some resources are still being torn down.',
        );
        return;
      }
      success('App deleted');
      navigate('/projects');
    } catch {
      toastError('We could not delete this app right now. Please try again.');
    } finally {
      setDeleting(false);
    }
  }

  if (isLoading) {
    return (
      <AppShell>
        <Skeleton className="h-6 w-40 mb-2" />
        <Skeleton className="h-4 w-56 mb-6" />
        <Card>
          <Skeleton className="h-4 w-24 mb-3" />
          <Skeleton className="h-3 w-full mb-2" />
          <Skeleton className="h-3 w-3/4" />
        </Card>
      </AppShell>
    );
  }

  if (error || !project) {
    return (
      <AppShell>
        <ErrorState
          title="Could not load this project"
          message={error || 'This project may have been removed.'}
          onRetry={() => window.location.reload()}
        />
      </AppShell>
    );
  }

  const activeDeployment =
    deployments.find((d) => d.id === project.activeDeploymentId) ??
    deployments.find((d) => d.isCurrent && d.status === 'ACTIVE') ??
    deployments.find((d) => d.status === 'ACTIVE');

  async function handleRollback(item: DeploymentHistoryItem): Promise<void> {
    if (!id) return;
    const previous = history;
    setRollingBackId(item.id);
    setHistory((rows) =>
      rows.map((row) => ({
        ...row,
        isActive: row.id === item.id,
      })),
    );
    try {
      await projectsApi.rollbackDeployment(id, item.id);
      await loadProject(id);
      success(`Restored ${item.versionLabel} as the live site`);
    } catch (err) {
      setHistory(previous);
      toastError(extractApiError(err, 'Could not restore that version.'));
    } finally {
      setRollingBackId(null);
    }
  }

  return (
    <AppShell>
      {/* Header */}
      <div>
        <div className="flex items-center gap-2 text-ink-mut text-xs mb-1">
          <Link to="/projects" className="hover:text-ink transition-colors">
            Projects
          </Link>
          <span>/</span>
          <span className="text-ink truncate">{project.name}</span>
        </div>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-ink font-display tracking-tight truncate">
              {project.name}
            </h1>
            {project.description && (
              <p className="text-ink-mut text-sm mt-0.5">{project.description}</p>
            )}
          </div>
          {canDeploy(project.role ?? 'ADMIN') && (
            <Button to={`/deploy?projectId=${project.id}`} size="sm" className="shrink-0">Deploy to Cloudflare</Button>
          )}
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Project sections">
        {(
          [
            ['overview', 'Overview'],
            ['analytics', 'Analytics'],
            ['team', 'Team'],
            ['backups', 'Backups'],
            ...(canAdmin(project.role ?? 'ADMIN')
              ? ([
                  ['env', 'Environment'],
                  ['dns', 'Domains & DNS'],
                ] as Array<[DetailTab, string]>)
              : []),
          ] as Array<[DetailTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-[44px] px-4 rounded-xl text-sm font-medium shrink-0 whitespace-nowrap ${
              tab === key
                ? 'bg-cherry-gradient text-surface-950'
                : 'bg-surface-800 text-ink-mut border border-surface-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'analytics' && id && (
        <AnalyticsView
          analytics={analytics}
          range={range}
          onRangeChange={setRange}
          isLoading={analyticsLoading}
          error={analyticsError}
          onRetry={() => {
            setTab('analytics');
            setAnalyticsLoading(true);
            projectsApi
              .analytics(id, range)
              .then((res) => setAnalytics((res.data as { analytics: AnalyticsSnapshot }).analytics))
              .catch((err) => setAnalyticsError(extractApiError(err, 'Could not load analytics.')))
              .finally(() => setAnalyticsLoading(false));
          }}
        />
      )}

      {tab === 'team' && id && <TeamPanel projectId={id} role={project.role ?? 'ADMIN'} />}

      {tab === 'backups' && id && (
        <BackupsPanel
          projectId={id}
          role={project.role ?? 'ADMIN'}
          onRestored={() => {
            if (!id) return;
            projectsApi.get(id).then((projRes) => {
              setProject((projRes.data as { project: Project }).project);
            }).catch(() => undefined);
          }}
        />
      )}

      {tab === 'env' && canAdmin(project.role ?? 'ADMIN') && (
        <EnvVarsPanel projectId={project.id} />
      )}
      {tab === 'dns' && canAdmin(project.role ?? 'ADMIN') && (
        <DomainsDnsPanel
          projectId={project.id}
          customDomain={project.customDomain}
          onDomainSaved={(domain) =>
            setProject((prev) => (prev ? { ...prev, customDomain: domain || undefined } : prev))
          }
        />
      )}

      {tab === 'overview' && (
      <>
      {canDeploy(project.role ?? 'ADMIN') && (
      <PiStudioImportPanel
        projectId={project.id}
        onDeployed={() => {
          deploymentsApi.listByProject(project.id).then((deplRes) => {
            setDeployments((deplRes.data as { deployments: Deployment[] }).deployments);
          }).catch(() => undefined);
        }}
      />
      )}
      <PiReadinessScorecard
        projectId={project.id}
        canManage={canAdmin(project.role ?? 'ADMIN')}
      />
      {canAdmin(project.role ?? 'ADMIN') && (
        <PiPaymentProxyPanel projectId={project.id} enabled={project.piProxyEnabled} />
      )}

      {/* Live deployment */}
      {activeDeployment && (
        <Card className="border-gold/30 shadow-gold-sm animate-fade-in">
          <div className="flex items-center gap-2.5 mb-4">
            <span className="w-2 h-2 rounded-full bg-live animate-pulse-slow shadow-[0_0_8px_rgba(16,185,129,0.6)]" />
            <span className="text-sm font-semibold text-ink">
              Live · v{activeDeployment.versionNumber ?? 1}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 mb-3">
            <span className="inline-flex items-center gap-1 rounded-full border border-cherry-500/30 bg-cherry-500/10 px-2 py-0.5 text-[12px] text-cherry-200">
              <Cloud size={12} aria-hidden="true" />
              Cloudflare Edge
            </span>
            {(activeDeployment.ipfsPinned || activeDeployment.hostingTarget === 'CLOUDFLARE_IPFS') && (
              <span className="inline-flex items-center gap-1 rounded-full border border-gold/30 bg-gold/10 px-2 py-0.5 text-[12px] text-gold">
                <Database size={12} aria-hidden="true" />
                IPFS
              </span>
            )}
          </div>
          {backendOutage && (
            <div
              role="status"
              className="mb-3 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300"
            >
              Site stays live on Cloudflare Edge while backend features are unavailable.
            </div>
          )}
          <div className="space-y-2 text-xs">
            <div className="flex items-start gap-2">
              <span className="text-ink-mut shrink-0 w-28">Preview</span>
              <a
                href={activeDeployment.previewUrl || activeDeployment.gateway}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-ink underline break-all"
              >
                {activeDeployment.previewUrl || activeDeployment.gateway}
              </a>
            </div>
            {activeDeployment.cid && (
              <div className="flex items-start gap-2">
                <span className="text-ink-mut shrink-0 w-28">IPFS CID</span>
                <span className="font-mono text-ink break-all">{activeDeployment.cid}</span>
              </div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={activeDeployment.previewUrl || activeDeployment.gateway}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button size="sm" variant="secondary">
                Open live preview
              </Button>
            </a>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void navigator.clipboard.writeText(
                  activeDeployment.previewUrl || activeDeployment.gateway,
                );
                success('URL copied');
              }}
            >
              Copy URL
            </Button>
            <Button to={`/projects/${project.id}/deployments/${activeDeployment.id}`} size="sm" variant="secondary">
                View logs
              </Button>
          </div>
        </Card>
      )}

      <CustomHttpsDomains projectId={project.id} canMutate={canAdmin(project.role ?? 'ADMIN')} />
      {canAdmin(project.role ?? 'ADMIN') && (
        <PiPortalSetupPanel projectId={project.id} />
      )}

      {activeDeployment && (
        <DeploymentLogsPanel
          deploymentId={activeDeployment.id}
          title="Live version logs"
        />
      )}

      {/* Deployment history */}
      <div>
        <h2 className="text-base font-semibold text-ink font-display mb-3 flex items-center gap-2">
          Deployment history
          <Badge variant="default">{history.length || deployments.length}</Badge>
        </h2>
        <DeploymentHistory
          projectId={project.id}
          items={history}
          loading={historyLoading}
          error={historyError}
          rollingBackId={rollingBackId}
          allowRollback={canDeploy(project.role ?? 'ADMIN')}
          allowDeploy={canDeploy(project.role ?? 'ADMIN')}
          liveSiteUrl={(() => { const active = deployments.find((d) => d.isCurrent || d.status === 'ACTIVE'); return active?.previewUrl ?? active?.gateway ?? null; })()}
          onRollback={handleRollback}
        />
      </div>

      <SecurityIsolationPanel
        projectId={project.id}
        canScan={canAdmin(project.role ?? 'ADMIN')}
      />
      <UsageSpendCapsPanel
        projectId={project.id}
        projectName={project.name}
        canManage={canAdmin(project.role ?? 'ADMIN')}
      />

      {/* Data & Portability */}
      <div>
        <h2 className="text-base font-semibold text-ink font-display mb-3">
          Data &amp; portability
        </h2>
        <Card>
          <p className="text-xs text-ink-mut leading-relaxed mb-4">
            Your data is always yours. Each deploy is stored as a Cloudflare Edge
            version you can preview or roll back. Enable the IPFS add-on if you also
            want a content-addressed copy. You can export a full copy of your site
            and your database any time.
          </p>

          {/* Last backup status */}
          <div className="mb-4 text-xs">
            <span className="text-ink-mut">Database backups: </span>
            {!project.backendService ? (
              <span className="text-ink-mut">
                available once your backend is live
              </span>
            ) : project.backendService.lastBackupStatus === 'STORED' &&
              project.backendService.lastBackupAt ? (
              <span className="text-ink">
                last backup{' '}
                {new Date(project.backendService.lastBackupAt).toLocaleString()}
              </span>
            ) : (
              <span className="text-ink-mut">
                {project.backendService.lastBackupFailureReason ??
                  'no backup recorded yet'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={exportingSite}
              onClick={() => void handleExportSite()}
            >
              {exportingSite ? 'Exporting…' : 'Export site'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={exportingDb}
              onClick={() => void handleExportDb()}
            >
              {exportingDb ? 'Exporting…' : 'Export database'}
            </Button>
          </div>
        </Card>
      </div>

      {/* Danger Zone */}
      {project.isOwner === true && (
      <div>
        <h2 className="text-base font-semibold text-ink font-display mb-3">
          Danger zone
        </h2>
        <Card className="border-cherry-500/30">
          <p className="text-sm font-medium text-ink mb-1">Delete this app</p>
          <p className="text-xs text-ink-mut leading-relaxed mb-4">
            This removes hosted versions, optional IPFS pins, and any backend and
            database for this app. This cannot be undone. Export your site and
            database first if you want to keep a copy.
          </p>

          {!confirmDelete ? (
            <Button
              size="sm"
              variant="danger"
              onClick={() => setConfirmDelete(true)}
            >
              Delete app
            </Button>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-ink">
                Type <span className="font-mono font-semibold">{project.name}</span> to
                confirm.
              </p>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder={project.name}
                className="w-full rounded-lg bg-surface-900 border border-line px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-cherry-500"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  disabled={deleting || deleteConfirmText !== project.name}
                  onClick={() => void handleDelete()}
                >
                  {deleting ? 'Deleting…' : 'Permanently delete'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={deleting}
                  onClick={() => {
                    setConfirmDelete(false);
                    setDeleteConfirmText('');
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
      )}
      </>
      )}
    </AppShell>
  );
}
