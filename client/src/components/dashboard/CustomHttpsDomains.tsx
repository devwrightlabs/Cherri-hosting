import { useCallback, useEffect, useState } from 'react';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Input from '../ui/Input';
import Skeleton from '../ui/Skeleton';
import ErrorState from '../ui/ErrorState';
import { useToast } from '../ui/Toast';
import {
  CustomHostname,
  extractApiError,
  projectsApi,
} from '../../lib/api';
import { validateHostnameInput } from '../../lib/customHostname';

interface CustomHttpsDomainsProps {
  projectId: string;
  canMutate?: boolean;
}

function CopyField({ label, value }: { label: string; value: string }) {
  const { success, error } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      success(`${label} copied`);
    } catch {
      error('Could not copy — select the text and copy it manually.');
    }
  };
  return (
    <div className="min-w-0">
      <p className="text-[10px] uppercase tracking-wider text-ink-mut mb-1">{label}</p>
      <div className="flex items-stretch gap-2">
        <div className="flex-1 min-w-0 rounded-lg bg-surface-950 border border-hairline px-3 py-2 flex items-center min-h-[44px]">
          <span className="font-mono text-xs text-ink break-all">{value}</span>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void copy()} className="shrink-0">
          Copy
        </Button>
      </div>
    </div>
  );
}

function stepVariant(state: 'pending' | 'complete' | 'error'): 'success' | 'warning' | 'error' {
  if (state === 'complete') return 'success';
  if (state === 'error') return 'error';
  return 'warning';
}

function stepText(step: CustomHostname['steps'][number]): string {
  if (step.key === 'tls' && step.state === 'complete') return 'Active HTTPS';
  if (step.state === 'complete') return 'Ready';
  if (step.state === 'error') return 'Needs attention';
  return 'Pending';
}

export default function CustomHttpsDomains({ projectId, canMutate = true }: CustomHttpsDomainsProps) {
  const { success, error: toastError } = useToast();
  const [hostnames, setHostnames] = useState<CustomHostname[]>([]);
  const [configured, setConfigured] = useState(true);
  const [configMessage, setConfigMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [hostnameInput, setHostnameInput] = useState('');
  const [inlineError, setInlineError] = useState('');
  const [adding, setAdding] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState('');

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) {
      setLoading(true);
      setLoadError('');
    }
    try {
      const { data } = await projectsApi.listCustomHostnames(projectId);
      setHostnames(data.hostnames);
      setConfigured(data.configured);
      setConfigMessage(data.configuration.message);
      setLoadError('');
    } catch (err) {
      const message = extractApiError(err, 'Could not load custom domains right now.');
      if (!opts?.silent) {
        setLoadError(message);
        toastError(message);
      }
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [projectId, toastError]);

  useEffect(() => {
    void load();
  }, [load]);

  const pending = hostnames.some((h) => !h.httpsActive);
  useEffect(() => {
    if (!pending) return;
    const id = window.setInterval(() => {
      void load({ silent: true });
    }, 20_000);
    return () => window.clearInterval(id);
  }, [pending, load]);

  async function handleAdd(): Promise<void> {
    const problem = validateHostnameInput(hostnameInput);
    if (problem) {
      setInlineError(problem);
      return;
    }
    setInlineError('');
    setAdding(true);
    try {
      const { data } = await projectsApi.addCustomHostname(projectId, hostnameInput.trim());
      setHostnames((prev) => [data.hostname, ...prev.filter((h) => h.id !== data.hostname.id)]);
      setHostnameInput('');
      success('Domain added. Copy the DNS records below and add them at your DNS host.');
    } catch (err) {
      const message = extractApiError(err, 'Could not add that domain right now.');
      setInlineError(message);
    } finally {
      setAdding(false);
    }
  }

  async function handleRefresh(hostnameId: string): Promise<void> {
    setRefreshingId(hostnameId);
    try {
      const { data } = await projectsApi.refreshCustomHostname(projectId, hostnameId);
      setHostnames((prev) => prev.map((h) => (h.id === hostnameId ? data.hostname : h)));
      success(data.hostname.httpsActive ? 'HTTPS is active on this domain.' : 'Status refreshed.');
    } catch (err) {
      toastError(extractApiError(err, 'Could not refresh SSL status right now.'));
    } finally {
      setRefreshingId(null);
    }
  }

  async function handleRemove(hostname: CustomHostname): Promise<void> {
    setRemovingId(hostname.id);
    try {
      await projectsApi.removeCustomHostname(projectId, hostname.id);
      setHostnames((prev) => prev.filter((h) => h.id !== hostname.id));
      setConfirmRemoveId(null);
      setConfirmText('');
      success('Custom domain removed.');
    } catch (err) {
      toastError(extractApiError(err, 'Could not remove that domain right now.'));
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div>
      <h2 className="text-base font-semibold text-ink font-display mb-3">Custom HTTPS Domains</h2>
      <Card>
        <p className="text-xs text-ink-mut leading-relaxed mb-4">
          Use a domain you already own, such as <span className="font-mono text-ink">app.yourdomain.com</span>.
          After you add it, copy the CNAME and TXT records into your DNS host. HTTPS turns on once
          those records are visible and the certificate is issued.
        </p>

        {!configured && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-xs text-amber-200 leading-relaxed"
          >
            {configMessage ??
              'Custom HTTPS domains are not configured on this server yet. You can still view this section; attaching a domain will wait until setup is finished.'}
          </div>
        )}

        {canMutate && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void handleAdd();
          }}
        >
          <Input
            label="Domain name"
            name="custom-hostname"
            value={hostnameInput}
            onChange={(e) => {
              setHostnameInput(e.target.value);
              if (inlineError) setInlineError('');
            }}
            onBlur={() => {
              if (hostnameInput.trim()) setInlineError(validateHostnameInput(hostnameInput) ?? '');
            }}
            placeholder="app.yourdomain.com"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            errorText={inlineError || undefined}
            helperText={inlineError ? undefined : 'Enter the hostname only — no https:// and no path.'}
          />
          <Button type="submit" className="w-full sm:w-auto" isLoading={adding} disabled={!configured}>
            Add domain
          </Button>
        </form>
        )}

        {loading ? (
          <div className="mt-4 space-y-3" aria-busy="true" aria-label="Loading domains">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : loadError ? (
          <div className="mt-4">
            <ErrorState
              title="Could not load custom domains"
              message={loadError}
              onRetry={() => void load()}
            />
          </div>
        ) : hostnames.length === 0 ? (
          <p className="text-xs text-ink-mut mt-4">No custom domain attached yet.</p>
        ) : (
          <div className="mt-5 space-y-4">
            {hostnames.map((hostname) => (
              <div
                key={hostname.id}
                className="rounded-xl border border-hairline bg-surface-800 p-4 space-y-4"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-mono text-sm text-ink break-all">{hostname.hostname}</p>
                    {hostname.httpsActive ? (
                      <a
                        href={`https://${hostname.hostname}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-live underline mt-1 inline-block"
                      >
                        Open https://{hostname.hostname}
                      </a>
                    ) : (
                      <p className="text-xs text-ink-mut mt-1">Waiting for DNS and the HTTPS certificate.</p>
                    )}
                  </div>
                  <Badge variant={hostname.httpsActive ? 'success' : 'warning'} dot>
                    {hostname.httpsActive ? 'Active HTTPS' : 'Pending'}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {hostname.steps.map((step) => (
                    <div
                      key={step.key}
                      className="flex items-center justify-between gap-3 min-h-[44px] rounded-lg bg-surface-900 px-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-ink">{step.label}</p>
                        <p className="text-[11px] text-ink-mut truncate">{step.detail}</p>
                      </div>
                      <Badge variant={stepVariant(step.state)}>{stepText(step)}</Badge>
                    </div>
                  ))}
                </div>

                {hostname.dnsRecords.length > 0 && (
                  <div className="space-y-3">
                    <p className="text-xs font-medium text-ink">DNS records to add</p>
                    <div className="overflow-x-auto -mx-1 px-1">
                      <table className="w-full text-left text-xs min-w-[280px]">
                        <thead>
                          <tr className="text-ink-mut">
                            <th className="font-medium pb-2 pr-3">Type</th>
                            <th className="font-medium pb-2 pr-3">Name</th>
                            <th className="font-medium pb-2">Value</th>
                          </tr>
                        </thead>
                        <tbody>
                          {hostname.dnsRecords.map((record) => (
                            <tr key={`${record.type}-${record.name}-${record.value}`} className="align-top border-t border-hairline">
                              <td className="py-2 pr-3 font-mono text-ink">{record.type}</td>
                              <td className="py-2 pr-3 font-mono text-ink break-all">{record.name}</td>
                              <td className="py-2 font-mono text-ink break-all">{record.value}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {hostname.dnsRecords.map((record) => (
                      <div key={`copy-${record.type}-${record.name}-${record.value}`} className="space-y-2">
                        <CopyField label="Name" value={record.name} />
                        <CopyField label="Value" value={record.value} />
                      </div>
                    ))}
                  </div>
                )}

                {hostname.troubleshooting.length > 0 && (
                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-3">
                    <p className="text-xs font-medium text-ink mb-2">If this is not working yet</p>
                    <ul className="space-y-1.5">
                      {hostname.troubleshooting.map((tip) => (
                        <li key={tip} className="text-xs text-ink-mut leading-relaxed">
                          {tip}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {canMutate && (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    variant="secondary"
                    className="w-full sm:w-auto"
                    isLoading={refreshingId === hostname.id}
                    onClick={() => void handleRefresh(hostname.id)}
                  >
                    Refresh SSL status
                  </Button>
                  {confirmRemoveId !== hostname.id ? (
                    <Button
                      variant="ghost"
                      className="w-full sm:w-auto"
                      onClick={() => {
                        setConfirmRemoveId(hostname.id);
                        setConfirmText('');
                      }}
                    >
                      Remove domain
                    </Button>
                  ) : null}
                </div>
                )}

                {canMutate && confirmRemoveId === hostname.id && (
                  <div className="space-y-3 rounded-lg border border-cherry-500/30 p-3">
                    <p className="text-xs text-ink leading-relaxed">
                      Type <span className="font-mono font-semibold">{hostname.hostname}</span> to
                      remove this domain. Visitors using it will stop reaching this site.
                    </p>
                    <input
                      type="text"
                      value={confirmText}
                      onChange={(e) => setConfirmText(e.target.value)}
                      placeholder={hostname.hostname}
                      autoCapitalize="none"
                      className="w-full min-h-[48px] rounded-xl bg-surface-950 border border-surface-600 px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-cherry-500"
                    />
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Button
                        variant="danger"
                        className="w-full sm:w-auto"
                        disabled={confirmText.trim().toLowerCase() !== hostname.hostname}
                        isLoading={removingId === hostname.id}
                        onClick={() => void handleRemove(hostname)}
                      >
                        Remove domain
                      </Button>
                      <Button
                        variant="ghost"
                        className="w-full sm:w-auto"
                        disabled={removingId === hostname.id}
                        onClick={() => {
                          setConfirmRemoveId(null);
                          setConfirmText('');
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
