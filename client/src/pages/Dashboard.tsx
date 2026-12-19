import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Cloud, FolderKanban, Rocket } from 'lucide-react';
import AppShell from '../components/AppShell';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import TierBadge from '../components/ui/TierBadge';
import EmptyState from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import StorageBar from '../components/dashboard/StorageBar';
import DeploymentCard from '../components/dashboard/DeploymentCard';
import { deploymentStatusLabel } from '../lib/statusLabels';
import QuickDeploy from '../components/dashboard/QuickDeploy';
import DomainGateway from '../components/dashboard/DomainGateway';
import WatchdogWidget from '../components/dashboard/WatchdogWidget';
import PiReadinessScorecard from '../components/pi/PiReadinessScorecard';
import Skeleton from '../components/ui/Skeleton';
import SystemStatusBanner from '../components/SystemStatusBanner';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../providers/AuthProvider';
import { projectsApi, invitesApi, extractApiError } from '../lib/api';
import { Deployment, Project } from '../types';
import { roleLabel } from '../lib/analyticsCharts';

interface PendingInvite {
  id: string;
  token: string;
  role: string;
  projectId: string;
  projectName: string;
  expiresAt: string;
}

function relativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

function statusDotColor(status?: string): string {
  if (status === 'ACTIVE') return 'bg-live';
  if (status === 'FAILED') return 'bg-red-400';
  if (!status) return 'bg-surface-600';
  return 'bg-amber-400';
}

export default function Dashboard() {
  const { user } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState('');
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(true);
  const [invitesError, setInvitesError] = useState('');
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [acceptedInvite, setAcceptedInvite] = useState('');
  const { error: toastError, success } = useToast();

  const loadProjects = useCallback(() => {
    setProjectsError('');
    projectsApi
      .list()
      .then((res) => setProjects((res.data as { projects: Project[] }).projects))
      .catch((err) => {
        const msg = extractApiError(err, 'Could not load your projects. Please refresh.');
        setProjectsError(msg);
        toastError(msg);
      })
      .finally(() => setIsLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadInvites = useCallback(() => {
    setInvitesError('');
    setInvitesLoading(true);
    invitesApi
      .pending()
      .then((res) => setPendingInvites((res.data as { invites: PendingInvite[] }).invites ?? []))
      .catch((err) => {
        setInvitesError(extractApiError(err, 'Could not load pending invites.'));
      })
      .finally(() => setInvitesLoading(false));
  }, []);

  useEffect(() => {
    loadProjects();
    loadInvites();
  }, [loadProjects, loadInvites]);

  async function handleAcceptInvite(invite: PendingInvite): Promise<void> {
    setAcceptingId(invite.id);
    try {
      await invitesApi.accept(invite.token);
      setAcceptedInvite(invite.projectName);
      success(`Joined ${invite.projectName}`);
      setPendingInvites((prev) => prev.filter((row) => row.id !== invite.id));
      loadProjects();
    } catch (err) {
      toastError(extractApiError(err, 'Could not accept this invite.'));
    } finally {
      setAcceptingId(null);
    }
  }

  const allDeployments: Deployment[] = projects
    .flatMap((p) => p.deployments ?? [])
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const latest =
    allDeployments.find((d) => d.isCurrent && d.status === 'ACTIVE') ??
    allDeployments[0];
  const latestProject = latest
    ? projects.find((p) => p.id === latest.projectId) ??
      projects.find((p) => p.deployments?.some((d) => d.id === latest.id))
    : undefined;

  const overSeventy =
    user && user.storageLimit > 0 && user.storageUsed / user.storageLimit > 0.7;

  return (
    <AppShell>
      <SystemStatusBanner />

      {projectsError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <p>{projectsError} Your projects are still saved.</p>
          <button
            className="mt-2 inline-flex min-h-[44px] items-center text-sm font-medium underline"
            onClick={loadProjects}
          >
            Try again
          </button>
        </div>
      )}

      <PageHeader
        title={`Welcome${user?.username ? `, ${user.username}` : ''}`}
        subtitle="Deploy static sites to Cloudflare Edge, then open the live preview."
      />

      <section className="mx-auto w-full max-w-screen-sm overflow-x-hidden">
        {invitesLoading ? (
          <Card>
            <Skeleton className="h-4 w-32 mb-3" />
            <Skeleton className="h-11 w-full" />
          </Card>
        ) : invitesError ? (
          <Card>
            <p className="text-sm font-semibold text-ink">Pending invites did not load</p>
            <p className="text-xs text-ink-mut mt-1">{invitesError} Your invites are still saved.</p>
            <button
              type="button"
              className="mt-2 inline-flex min-h-[44px] items-center text-sm font-medium underline"
              onClick={loadInvites}
            >
              Try again
            </button>
          </Card>
        ) : pendingInvites.length === 0 && !acceptedInvite ? null : (
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-ink">Pending invites</h2>
            {acceptedInvite && pendingInvites.length === 0 && (
              <Card>
                <p className="text-sm text-ink">Joined {acceptedInvite}</p>
              </Card>
            )}
            {pendingInvites.map((invite) => (
              <Card key={invite.id}>
                <p className="text-sm font-semibold text-ink truncate">{invite.projectName}</p>
                <p className="text-xs text-ink-mut mt-0.5">{roleLabel(invite.role)} invite</p>
                <Button
                  className="w-full mt-3"
                  isLoading={acceptingId === invite.id}
                  onClick={() => void handleAcceptInvite(invite)}
                >
                  Accept invite
                </Button>
              </Card>
            ))}
          </div>
        )}
      </section>

      <Link to="/analytics" className="block">
        <Card className="flex items-center justify-between min-h-[44px]">
          <div>
            <p className="text-sm font-semibold text-ink">Analytics</p>
            <p className="text-xs text-ink-mut mt-0.5">Requests, uptime, and bandwidth</p>
          </div>
          <span className="text-ink-mut text-sm">Open</span>
        </Card>
      </Link>

      {/* Focal strip — latest deploy */}
      <section className="rounded-[22px] border border-cherry-500/30 bg-gradient-to-br from-surface-900 via-surface-900 to-surface-800 p-5 shadow-gold-sm animate-fade-up">
        {isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : latest ? (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider font-semibold text-gold">
                  Resume / latest deploy
                </p>
                <h2 className="text-xl font-bold text-ink font-display mt-1 truncate">
                  {latestProject?.name ?? 'Latest project'}
                </h2>
                <p className="text-xs text-ink-mut mt-1">
                  v{latest.versionNumber ?? 1} · {relativeTime(latest.createdAt)} ·{' '}
                  {deploymentStatusLabel(latest.status)}
                </p>
              </div>
              <span className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-cherry-500/30 bg-cherry-500/10 px-2.5 py-1 text-[11px] text-cherry-200">
                <Cloud size={12} aria-hidden="true" />
                Cloudflare Edge
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              {(latest.previewUrl || latest.gateway) && latest.status === 'ACTIVE' && (
                <a
                  href={latest.previewUrl || latest.gateway}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1"
                >
                  <Button className="w-full justify-center">Open live preview</Button>
                </a>
              )}
              <Link to={latestProject ? `/deploy?projectId=${latestProject.id}` : '/deploy'} className="flex-1">
                <Button variant="secondary" className="w-full justify-center" leftIcon={<Rocket size={16} />}>
                  Deploy to Cloudflare
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-gold">
              Resume / latest deploy
            </p>
            <h2 className="text-xl font-bold text-ink font-display">No deploys yet</h2>
            <p className="text-sm text-ink-mut leading-relaxed">
              Create a project, then deploy a folder or ZIP to Cloudflare Edge.
            </p>
            <Link to="/deploy">
              <Button className="w-full justify-center">Deploy to Cloudflare</Button>
            </Link>
          </div>
        )}
      </section>

      {/* Hosting + storage overview */}
      {user && (
        <section className="rounded-2xl border border-hairline bg-surface-900 p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-ink">Hosting and storage</h2>
            <TierBadge tier={user.tier ?? 'FREE'} />
          </div>
          <div className="flex items-center gap-2 text-xs text-ink-mut mb-4">
            <Cloud size={14} className="text-cherry-300" aria-hidden="true" />
            Default engine: Cloudflare Edge
          </div>
          <StorageBar used={user.storageUsed} limit={user.storageLimit} />
          {user.tier === 'FREE' && (
            <div className="mt-5 flex items-center justify-between gap-3">
              {overSeventy ? (
                <p className="text-xs text-amber-400">You&apos;re close to your free limit.</p>
              ) : (
                <p className="text-xs text-ink-mut">More storage on paid plans.</p>
              )}
              <Link to="/account" className="shrink-0">
                <Button size="sm">Upgrade</Button>
              </Link>
            </div>
          )}
        </section>
      )}

      <Link to="/starters" className="block">
        <Card className="border-gold/30 hover:border-gold/50">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-wider font-semibold text-gold">Full-Stack Pi Starters</p>
              <h2 className="text-lg font-bold text-ink font-display mt-1">Create a Pi app from a starter</h2>
              <p className="text-ink-mut text-sm mt-1">Storefront, booking, community, or merchant checkout.</p>
            </div>
            <span className="shrink-0 min-h-[44px] inline-flex items-center text-sm font-semibold text-gold">Open</span>
          </div>
        </Card>
      </Link>

      <section>
        <Link to="/templates" className="block">
          <Card className="hover:border-cherry-500/40 transition-colors">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-ink font-display leading-tight">Templates</h2>
                <p className="text-ink-mut text-sm mt-0.5">
                  Preview a starter site and deploy it to Cloudflare Edge.
                </p>
              </div>
              <span className="text-cherry-400 text-sm font-semibold">Open</span>
            </div>
          </Card>
        </Link>
      </section>

      {/* Quick deploy — the hero / primary action */}
      <section>
        <Card className="border-cherry-500/25 shadow-gold-sm">
          <div className="flex items-start gap-3 mb-5">
            <span className="shrink-0 flex items-center justify-center w-11 h-11 rounded-2xl bg-cherry-gradient text-surface-950 shadow-gold-sm">
              <Rocket size={20} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-ink font-display leading-tight">Quick deploy</h2>
              <p className="text-ink-mut text-sm mt-0.5">
                Drop a <span className="font-mono text-ink">.zip</span> or a folder to publish to Cloudflare Edge.
              </p>
            </div>
          </div>
          {isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            <QuickDeploy projects={projects} onDeploySuccess={() => loadProjects()} />
          )}
        </Card>
      </section>

      <DomainGateway projects={projects} />
      {projects[0] && <PiReadinessScorecard projectId={projects[0].id} compact />}
      <WatchdogWidget />

      <section className="animate-fade-in" style={{ animationDelay: '150ms' }}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-ink font-display tracking-tight">Projects</h2>
          {projects.length > 0 && (
            <Link to="/projects" className="text-ink-mut text-sm hover:text-ink transition-colors px-2 py-1 min-h-[44px] inline-flex items-center">
              View all
            </Link>
          )}
        </div>

        {isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="rounded-2xl border border-hairline bg-surface-900 p-4">
                <Skeleton className="h-5 w-32 mb-2.5" />
                <Skeleton className="h-3 w-40" />
              </div>
            ))}
          </div>
        ) : projects.length === 0 ? (
          <EmptyState
            icon={<FolderKanban size={26} aria-hidden="true" />}
            title="No projects yet"
            description="Start from a starter template, or create a project and drop your files into the deploy zone."
            action={
              <div className="w-full space-y-2">
                <Link to="/templates" className="block w-full">
                  <Button className="w-full justify-center">Browse templates</Button>
                </Link>
                <Link to="/projects" className="block w-full">
                  <Button variant="secondary" className="w-full justify-center">Create project</Button>
                </Link>
              </div>
            }
          />
        ) : (
          <ul className="divide-y divide-hairline rounded-2xl border border-hairline bg-surface-900 overflow-hidden">
            {projects.slice(0, 6).map((project) => {
              const latestDeploy = project.deployments?.[0];
              const count = project._count?.deployments ?? project.deployments?.length ?? 0;
              return (
                <li key={project.id}>
                  <Link
                    to={`/projects/${project.id}`}
                    className="flex items-center gap-3 px-4 py-3.5 min-h-[56px] hover:bg-surface-800 transition-colors"
                  >
                    <span className={`shrink-0 w-2 h-2 rounded-full ${statusDotColor(latestDeploy?.status)}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-semibold text-ink truncate">{project.name}</h3>
                        {latestDeploy && (
                          <Badge
                            variant={
                              latestDeploy.status === 'ACTIVE'
                                ? 'success'
                                : latestDeploy.status === 'FAILED'
                                  ? 'error'
                                  : 'warning'
                            }
                          >
                            {deploymentStatusLabel(latestDeploy.status)}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-1 text-xs text-ink-mut">
                        <span className="font-mono">{count} deploy{count !== 1 ? 's' : ''}</span>
                        {latestDeploy && (
                          <>
                            <span className="text-surface-600">·</span>
                            <span>{relativeTime(latestDeploy.createdAt)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {allDeployments.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-ink font-display mb-4 flex items-center gap-2.5">
            Deployment history
            <Badge variant="default">{allDeployments.length}</Badge>
          </h2>
          <div className="space-y-3">
            {allDeployments.slice(0, 10).map((d) => (
              <DeploymentCard key={d.id} deployment={d} />
            ))}
          </div>
        </section>
      )}
    </AppShell>
  );
}
