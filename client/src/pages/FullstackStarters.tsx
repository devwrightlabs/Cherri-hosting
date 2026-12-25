import { withPreviewStorageShim } from '../lib/previewSandbox';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppShell from '../components/AppShell';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import PageHeader from '../components/ui/PageHeader';
import Skeleton from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import { extractApiError, fullstackTemplatesApi, type FullstackFileManifestEntry, type FullstackTemplateCard } from '../lib/api';
import { previewUrl } from '../api/deployApi';

type PreviewMode = 'mobile' | 'desktop' | 'schema';

export default function FullstackStarters() {
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [templates, setTemplates] = useState<FullstackTemplateCard[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [mode, setMode] = useState<PreviewMode>('mobile');
  const [previewHtml, setPreviewHtml] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [projectName, setProjectName] = useState('');
  const [scaffold, setScaffold] = useState<{
    projectId: string;
    projectName: string;
    previewPath: string;
    files: FullstackFileManifestEntry[];
    nextSteps: string[];
  } | null>(null);
  const [copiedPath, setCopiedPath] = useState('');

  const current = useMemo(
    () => templates.find((t) => t.slug === selected) ?? templates[0],
    [templates, selected],
  );

  useEffect(() => {
    fullstackTemplatesApi
      .list()
      .then((res) => {
        setTemplates(res.data.templates);
        if (res.data.templates[0]) {
          setSelected(res.data.templates[0].slug);
          setProjectName(res.data.templates[0].name);
        }
      })
      .catch((err) => {
        setLoadError(extractApiError(err, 'Could not load full-stack starters.'));
      })
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    if (!current) return;
    setProjectName(current.name);
    setPreviewLoading(true);
    fullstackTemplatesApi
      .preview(current.slug)
      .then((res) => setPreviewHtml(res.data))
      .catch((err) => {
        setPreviewHtml('');
        toastError(extractApiError(err, 'Could not load the live preview.'));
      })
      .finally(() => setPreviewLoading(false));
  }, [current, toastError]);

  const createApp = async () => {
    if (!current) return;
    setCreating(true);
    try {
      const res = await fullstackTemplatesApi.scaffold(current.slug, {
        name: projectName.trim() || current.name,
      });
      setScaffold({
        projectId: res.data.project.id,
        projectName: res.data.project.name,
        previewPath: res.data.stage.previewPath,
        files: res.data.template?.files ?? current.files,
        nextSteps: res.data.nextSteps ?? [],
      });
      success('Starter project created');
    } catch (err) {
      toastError(extractApiError(err, 'Could not create the full-stack app.'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <AppShell title="Starters">
      <PageHeader
        eyebrow="Full-Stack Pi Starters"
        title="Start from a working Pi app"
        subtitle="Each starter ships a Worker, D1 schema, Pi sign-in, and Pi checkout."
      />

      {loadError && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-sm text-red-400">
          {loadError}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : (
        <div className="space-y-3">
          {templates.map((template) => {
            const active = current?.slug === template.slug;
            return (
              <button
                key={template.slug}
                type="button"
                onClick={() => setSelected(template.slug)}
                className={`w-full text-left min-h-[44px] rounded-2xl border p-4 transition-colors ${
                  active
                    ? 'border-gold/50 bg-surface-900 shadow-gold-sm'
                    : 'border-hairline bg-surface-900 hover:border-cherry-500/40'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display font-bold text-ink">{template.name}</h2>
                    <p className="text-sm text-ink-mut mt-1">{template.summary}</p>
                  </div>
                  {active && <Badge variant="premium">Selected</Badge>}
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  {template.badges.map((badge) => (
                    <Badge key={badge}>{badge}</Badge>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {current && (
        <Card>
          <div className="flex gap-2 mb-4">
            {([
              ['mobile', 'Mobile'],
              ['desktop', 'Desktop'],
              ['schema', 'Schema'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold ${
                  mode === id ? 'bg-cherry-gradient text-surface-950' : 'bg-surface-800 text-ink-mut'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'schema' ? (
            <div>
              <p className="text-xs uppercase tracking-wider text-ink-mut mb-2">D1 schema</p>
              <pre className="text-xs font-mono text-ink bg-surface-950 border border-hairline rounded-xl p-3 overflow-x-auto whitespace-pre-wrap">
                {current.schemaPreview}
              </pre>
              <p className="text-xs uppercase tracking-wider text-ink-mut mt-4 mb-2">Files</p>
              <ul className="space-y-1">
                {current.files.map((file) => (
                  <li key={file.path} className="flex justify-between gap-3 text-sm">
                    <span className="font-mono text-ink truncate">{file.path}</span>
                    <span className="text-ink-mut shrink-0">{file.bytes} B</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex justify-center">
              <div
                className="overflow-hidden rounded-[24px] border border-hairline bg-black"
                style={{ width: mode === 'mobile' ? 375 : '100%', maxWidth: '100%' }}
              >
                {previewLoading ? (
                  <div className="h-[560px] flex items-center justify-center text-ink-mut text-sm">
                    Loading preview
                  </div>
                ) : (
                  <iframe
                    title={`${current.name} preview`}
                    srcDoc={withPreviewStorageShim(previewHtml)}
                    className="w-full bg-white"
                    style={{ height: 560, border: 0 }}
                    sandbox="allow-scripts"
                  />
                )}
              </div>
            </div>
          )}
        </Card>
      )}

      {current && (
        <Card className="border-gold/30">
          <label className="block text-sm text-ink-mut mb-2" htmlFor="starter-name">
            Project name
          </label>
          <input
            id="starter-name"
            value={projectName}
            maxLength={80}
            onChange={(e) => setProjectName(e.target.value)}
            className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-hairline px-3 text-ink mb-4"
          />
          <Button className="w-full" onClick={createApp} isLoading={creating}>
            Create starter project
          </Button>
          <p className="text-xs text-ink-mut mt-3">
            Creates a project and stages the Worker, D1 schema, and Pi wiring. Cloudflare deploy stays on your machine.
          </p>
          <Link to="/projects" className="inline-flex items-center min-h-[44px] text-sm text-gold mt-2">
            Open projects
          </Link>
        </Card>
      )}

      {scaffold && (
        <Card className="border-live/30">
          <h2 className="font-display text-lg font-bold text-ink">Starter project ready</h2>
          <p className="text-sm text-ink-mut mt-1">
            {scaffold.projectName} is staged. Preview the files, then finish the Worker and D1 setup.
          </p>
          <a
            className="mt-3 inline-flex min-h-[44px] items-center text-sm text-gold underline"
            href={previewUrl(scaffold.previewPath)}
            target="_blank"
            rel="noreferrer"
          >
            Open staged preview
          </a>
          <p className="text-xs uppercase tracking-wider text-ink-mut mt-4 mb-2">Starter files</p>
          <ul className="space-y-2">
            {scaffold.files.map((file) => {
              const href = previewUrl(`${scaffold.previewPath}${file.path}`);
              return (
                <li key={file.path} className="rounded-xl border border-hairline bg-surface-800 px-3 py-2">
                  <p className="font-mono text-sm text-ink truncate">{file.path}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="min-h-[44px] px-3 rounded-xl border border-hairline text-sm text-ink"
                      onClick={() => {
                        void navigator.clipboard.writeText(file.path).then(() => setCopiedPath(file.path));
                      }}
                    >
                      {copiedPath === file.path ? 'Copied path' : 'Copy path'}
                    </button>
                    <a
                      className="inline-flex min-h-[44px] items-center px-3 rounded-xl border border-hairline text-sm text-ink"
                      href={href}
                      download={file.path.split('/').pop()}
                    >
                      Download
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="text-xs uppercase tracking-wider text-ink-mut mt-4 mb-2">Next steps</p>
          <ol className="list-decimal pl-5 space-y-1 text-sm text-ink">
            {scaffold.nextSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <Button className="w-full mt-4" onClick={() => navigate(`/projects/${scaffold.projectId}`)}>
            Open project
          </Button>
        </Card>
      )}
    </AppShell>
  );
}
