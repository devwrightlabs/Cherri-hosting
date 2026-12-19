import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  LayoutTemplate,
  Link2,
  Monitor,
  Rocket,
  ShoppingBag,
  Smartphone,
  User,
  X,
} from 'lucide-react';
import AppShell from '../components/AppShell';
import PageHeader from '../components/ui/PageHeader';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import Badge from '../components/ui/Badge';
import Skeleton from '../components/ui/Skeleton';
import EmptyState from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { extractApiError } from '../lib/api';
import { API_BASE } from '../lib/api';
import {
  filterTemplates,
  TEMPLATE_CATEGORIES,
  templatesApi,
  type TemplateCategory,
  type TemplateDeployResult,
  type TemplateMeta,
} from '../api/templatesApi';

const AUP_VERSION = '1.0.0';

const CATEGORY_ICON: Record<TemplateCategory, typeof ShoppingBag> = {
  commerce: ShoppingBag,
  personal: User,
  launch: Rocket,
  docs: BookOpen,
};

function TemplateIcon({ template }: { template: TemplateMeta }) {
  const Icon = template.slug === 'link-in-bio' ? Link2 : CATEGORY_ICON[template.category];
  return <Icon size={18} strokeWidth={1.8} />;
}

export default function Templates() {
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  const [category, setCategory] = useState<'all' | TemplateCategory>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [preview, setPreview] = useState<TemplateMeta | null>(null);
  const [viewport, setViewport] = useState<'mobile' | 'desktop'>('mobile');
  const [deployTarget, setDeployTarget] = useState<TemplateMeta | null>(null);
  const [projectName, setProjectName] = useState('');
  const [pinToIpfs, setPinToIpfs] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployError, setDeployError] = useState('');
  const [deployed, setDeployed] = useState<TemplateDeployResult | null>(null);

  const load = useCallback(() => {
    setIsLoading(true);
    setLoadError('');
    templatesApi
      .list()
      .then((res) => setTemplates(res.data.templates))
      .catch((err) => {
        const msg = extractApiError(err, 'Could not load templates. Try again.');
        setLoadError(msg);
        toastError(msg);
      })
      .finally(() => setIsLoading(false));
  }, [toastError]);

  useEffect(() => {
    load();
  }, [load]);

  const visible = useMemo(() => filterTemplates(templates, category), [templates, category]);

  const openDeploy = (template: TemplateMeta) => {
    setDeployTarget(template);
    setProjectName(template.name);
    setPinToIpfs(false);
    setAgreed(false);
    setDeployError('');
    setDeployed(null);
  };

  const handleDeploy = async () => {
    if (!deployTarget) return;
    const name = projectName.trim();
    if (!name) {
      setDeployError('Enter a project name.');
      return;
    }
    if (pinToIpfs && !agreed) {
      setDeployError('Agree to the Acceptable Use Policy before pinning to IPFS.');
      return;
    }
    setDeploying(true);
    setDeployError('');
    try {
      const res = await templatesApi.deploy(deployTarget.id, {
        name,
        pinToIpfs,
        attestation: pinToIpfs ? { agreed: true, termsVersion: AUP_VERSION } : undefined,
      });
      setDeployed(res.data);
      success(`${deployTarget.name} is staged`);
    } catch (err) {
      setDeployError(extractApiError(err, 'Could not deploy this template. Try again.'));
    } finally {
      setDeploying(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        eyebrow="Starter sites"
        title="Templates"
        subtitle="Preview a starter site, name the project, and stage the real files in one step."
      />

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
        {TEMPLATE_CATEGORIES.map((pill) => {
          const active = category === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setCategory(pill.id)}
              className={`shrink-0 min-h-[44px] px-4 rounded-full border text-sm font-medium transition-colors ${
                active
                  ? 'bg-cherry-400 text-surface-950 border-cherry-400'
                  : 'bg-surface-900 text-ink-mut border-hairline hover:text-ink'
              }`}
            >
              {pill.label}
            </button>
          );
        })}
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="rounded-2xl border border-hairline bg-surface-900 overflow-hidden">
              <Skeleton className="h-40 w-full rounded-none" />
              <div className="p-5 space-y-3">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3 w-full" />
              </div>
            </div>
          ))}
        </div>
      ) : loadError ? (
        <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400 flex items-center justify-between gap-3">
          <span>{loadError}</span>
          <button className="shrink-0 min-h-[44px] px-2 text-xs font-medium underline" onClick={load}>
            Retry
          </button>
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate size={26} strokeWidth={1.8} />}
          title="No templates in this category"
          description="Pick another filter to see the starter sites."
          action={
            <Button className="w-full justify-center" onClick={() => setCategory('all')}>
              Show all templates
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {visible.map((template) => (
            <article
              key={template.id}
              className="rounded-2xl border border-hairline bg-surface-900 shadow-card overflow-hidden"
            >
              <div
                className="h-44 border-b border-hairline overflow-hidden"
                style={{ background: template.previewConfig.background }}
              >
                <iframe
                  title={`${template.name} thumbnail`}
                  srcDoc={template.previewHtml}
                  sandbox="allow-scripts"
                  className="w-[200%] h-[200%] origin-top-left scale-50 pointer-events-none"
                />
              </div>
              <div className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-cherry-400 mb-1">
                      <TemplateIcon template={template} />
                      <span className="text-[11px] uppercase tracking-wider font-semibold">
                        {template.category}
                      </span>
                    </div>
                    <h2 className="text-xl font-bold text-ink font-display tracking-tight">
                      {template.name}
                    </h2>
                    <p className="text-sm text-ink-mut mt-1 leading-relaxed">{template.description}</p>
                  </div>
                  <Badge className="whitespace-nowrap shrink-0">{template.fileCount} files</Badge>
                </div>
                <div className="flex flex-wrap gap-2">
                  {template.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-hairline bg-surface-800 px-2.5 py-1 text-[11px] text-ink-mut"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    className="w-full justify-center"
                    onClick={() => {
                      setPreview(template);
                      setViewport('mobile');
                    }}
                  >
                    Preview template
                  </Button>
                  <Button className="w-full justify-center" onClick={() => openDeploy(template)}>
                    Deploy {template.name}
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6">
          <div className="bg-surface-900 border border-hairline w-full sm:max-w-4xl rounded-t-2xl sm:rounded-2xl shadow-sheet max-h-[100dvh] flex flex-col">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-hairline">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink truncate">{preview.name}</p>
                <p className="text-xs text-ink-mut">Live preview of the starter files</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={`min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center ${
                    viewport === 'mobile' ? 'border-cherry-400 text-cherry-400' : 'border-hairline text-ink-mut'
                  }`}
                  aria-label="Mobile preview 375 pixels"
                  onClick={() => setViewport('mobile')}
                >
                  <Smartphone size={18} />
                </button>
                <button
                  type="button"
                  className={`min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center ${
                    viewport === 'desktop' ? 'border-cherry-400 text-cherry-400' : 'border-hairline text-ink-mut'
                  }`}
                  aria-label="Desktop preview"
                  onClick={() => setViewport('desktop')}
                >
                  <Monitor size={18} />
                </button>
                <button
                  type="button"
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-hairline text-ink-mut inline-flex items-center justify-center"
                  aria-label="Close preview"
                  onClick={() => setPreview(null)}
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-surface-950 p-4 flex justify-center">
              <iframe
                title={`${preview.name} live preview`}
                srcDoc={preview.previewHtml}
                sandbox="allow-scripts allow-forms"
                className="bg-white rounded-xl border border-hairline"
                style={{
                  width: viewport === 'mobile' ? 375 : '100%',
                  maxWidth: viewport === 'mobile' ? 375 : preview.previewConfig.desktopWidth,
                  height: 640,
                }}
              />
            </div>
            <div className="p-4 border-t border-hairline">
              <Button
                className="w-full justify-center"
                onClick={() => {
                  openDeploy(preview);
                  setPreview(null);
                }}
              >
                Deploy {preview.name}
              </Button>
            </div>
          </div>
        </div>
      )}

      {deployTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center">
          <div className="bg-surface-900 border border-hairline w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-6 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] shadow-sheet">
            {deployed ? (
              <div className="space-y-4">
                <h2 className="text-2xl font-bold text-ink font-display tracking-tight">
                  {deployTarget.name} is staged
                </h2>
                <p className="text-sm text-ink-mut leading-relaxed">
                  Project <span className="text-ink">{deployed.project.name}</span> now holds the
                  template files. Preview them, then publish from the project when you are ready.
                </p>
                {deployed.hosting.ipfs.reason && (
                  <p className="text-xs text-ink-mut leading-relaxed">{deployed.hosting.ipfs.reason}</p>
                )}
                {deployed.deployment && (
                  <p className="text-xs text-live">IPFS pin started. Watch the project for the live link.</p>
                )}
                <a
                  className="block text-sm text-cherry-400 underline min-h-[44px]"
                  href={`${API_BASE}${deployed.stage.previewPath}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open staged preview
                </a>
                <Button
                  className="w-full justify-center"
                  onClick={() => navigate(`/projects/${deployed.project.id}`)}
                >
                  Open project
                </Button>
                <Button
                  variant="secondary"
                  className="w-full justify-center"
                  onClick={() => setDeployTarget(null)}
                >
                  Back to templates
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-2xl font-bold text-ink font-display tracking-tight">
                      Deploy {deployTarget.name}
                    </h2>
                    <p className="text-sm text-ink-mut mt-1">
                      Creates a project and stages the template files.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-ink-mut"
                    aria-label="Close deploy"
                    onClick={() => setDeployTarget(null)}
                  >
                    <X size={18} />
                  </button>
                </div>
                <Input
                  label="Project name"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  maxLength={80}
                />
                <label className="flex items-start gap-3 min-h-[44px] cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1.5 w-5 h-5"
                    checked={pinToIpfs}
                    onChange={(e) => setPinToIpfs(e.target.checked)}
                  />
                  <span className="text-sm text-ink">
                    Also pin to IPFS
                    <span className="block text-xs text-ink-mut mt-1">
                      Optional. Staging succeeds even when Pinata is not configured.
                    </span>
                  </span>
                </label>
                {pinToIpfs && (
                  <label className="flex items-start gap-3 min-h-[44px] cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-1.5 w-5 h-5"
                      checked={agreed}
                      onChange={(e) => setAgreed(e.target.checked)}
                    />
                    <span className="text-sm text-ink">
                      I agree to the Acceptable Use Policy
                      <Link to="/support" className="block text-xs text-cherry-400 mt-1">
                        Read the policy notes
                      </Link>
                    </span>
                  </label>
                )}
                {deployError && <p className="text-sm text-red-400">{deployError}</p>}
                <Button
                  className="w-full justify-center"
                  isLoading={deploying}
                  onClick={() => void handleDeploy()}
                >
                  Deploy {deployTarget.name}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
