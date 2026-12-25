import { useEffect, useState } from 'react';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { domainsApi, DomainBinding, DnslinkStatus, extractApiError, ProjectRouting } from '../../lib/api';

import { Project } from '../../types';
import { useToast } from '../ui/Toast';

interface DomainGatewayProps {
  projects: Project[];
}

function statusClass(status: DnslinkStatus): string {
  if (status === 'VERIFIED') return 'text-live';
  if (status === 'MISMATCH' || status === 'NOT_PUBLISHED' || status === 'NO_CID') return 'text-amber-400';
  return 'text-ink-mut';
}

function statusLabel(status: DnslinkStatus): string {
  switch (status) {
    case 'VERIFIED':
      return 'DNSLink matches';
    case 'MISMATCH':
      return 'DNSLink points elsewhere';
    case 'NOT_PUBLISHED':
      return 'DNSLink not published';
    case 'NOT_PUBLIC':
      return 'Not in public DNS';
    case 'INDETERMINATE':
      return 'Check incomplete';
    case 'NO_CID':
      return 'Nothing published yet';
    default:
      return 'Not checked';
  }
}

function CopyLine({ label, value, hint }: { label: string; value: string; hint?: string }) {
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
    <div>
      <p className="text-[12px] uppercase tracking-wider text-ink-mut mb-1">{label}</p>
      {hint && <p className="text-surface-500 text-[12px] leading-relaxed mb-1.5">{hint}</p>}
      <div className="flex items-stretch gap-2">
        <div className="flex-1 min-w-0 rounded-lg bg-surface-900 border border-hairline px-3 py-2 flex items-center">
          <span className="font-mono text-xs text-ink break-all">{value}</span>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void copy()}>
          Copy
        </Button>
      </div>
    </div>
  );
}

export default function DomainGateway({ projects }: DomainGatewayProps) {
  const { success } = useToast();
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [routing, setRouting] = useState<ProjectRouting | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [slug, setSlug] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState('');

  const [hostname, setHostname] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveNote, setSaveNote] = useState('');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState('');

  useEffect(() => {
    setSelectedProjectId((prev) =>
      prev && projects.some((p) => p.id === prev) ? prev : (projects[0]?.id ?? ''),
    );
  }, [projects]);

  const load = async (projectId: string) => {
    setLoading(true);
    setLoadError('');
    try {
      const { data } = await domainsApi.routing(projectId);
      setRouting(data);
      setSlug(data.subdomain?.slug ?? data.suggestedSlug ?? '');
    } catch (err) {
      setRouting(null);
      setLoadError(extractApiError(err, 'Could not load domain settings.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!selectedProjectId) {
      setRouting(null);
      return;
    }
    setClaimError('');
    setSaveError('');
    setSaveNote('');
    setRowError('');
    void load(selectedProjectId);
  }, [selectedProjectId]);

  const pinet = routing?.bindings.find((b) => b.kind === 'PINET') ?? null;
  const extras = routing?.bindings.filter((b) => b.kind !== 'PINET') ?? [];

  const claim = async () => {
    if (!selectedProjectId || !slug.trim()) return;
    setClaiming(true);
    setClaimError('');
    try {
      const { data } = await domainsApi.claimSubdomain(selectedProjectId, slug.trim().toLowerCase());
      success(`Reserved ${data.subdomain.hostname}. DNS was not changed.`);
      await load(selectedProjectId);
    } catch (err) {
      setClaimError(extractApiError(err, 'Could not reserve that subdomain.'));
    } finally {
      setClaiming(false);
    }
  };

  const release = async () => {
    if (!selectedProjectId) return;
    setClaiming(true);
    setClaimError('');
    try {
      await domainsApi.releaseSubdomain(selectedProjectId);
      success('Subdomain released.');
      await load(selectedProjectId);
    } catch (err) {
      setClaimError(extractApiError(err, 'Could not release that subdomain.'));
    } finally {
      setClaiming(false);
    }
  };

  const saveDomain = async () => {
    if (!selectedProjectId || !hostname.trim()) return;
    setSaving(true);
    setSaveError('');
    setSaveNote('');
    try {
      const { data } = await domainsApi.saveBinding(selectedProjectId, hostname.trim());
      setSaveNote(data.note);
      setHostname('');
      await load(selectedProjectId);
    } catch (err) {
      setSaveError(extractApiError(err, 'Could not save that domain.'));
    } finally {
      setSaving(false);
    }
  };

  const verify = async (binding: DomainBinding) => {
    setBusyId(binding.id);
    setRowError('');
    try {
      await domainsApi.verifyBinding(binding.id);
      await load(selectedProjectId);
    } catch (err) {
      setRowError(extractApiError(err, 'Could not verify that name.'));
    } finally {
      setBusyId(null);
    }
  };

  const publish = async (binding: DomainBinding) => {
    setBusyId(binding.id);
    setRowError('');
    try {
      const { data } = await domainsApi.publishBinding(binding.id);
      if (data.published) {
        success('DNSLink record written. Verify it once public DNS updates.');
      }
      await load(selectedProjectId);
    } catch (err) {
      setRowError(extractApiError(err, 'DNS was not changed.'));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (binding: DomainBinding) => {
    setBusyId(binding.id);
    setRowError('');
    try {
      await domainsApi.removeBinding(binding.id);
      await load(selectedProjectId);
    } catch (err) {
      setRowError(extractApiError(err, 'Could not remove that domain.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <div className="flex items-center gap-2 mb-1">
        <span className="text-lg" aria-hidden>🌐</span>
        <h2 className="text-sm font-semibold text-ink">Domains</h2>
      </div>
      <p className="text-ink-mut text-xs leading-relaxed mb-4">
        Every project can reserve one PiNet name (<span className="font-mono">your-name.pinet.com</span>).
        Saving a name records it here. DNS changes only when a publish succeeds, and a name counts as
        matching only after a live DNSLink check.
      </p>

      {projects.length === 0 ? (
        <p className="text-ink-mut text-xs">Create a project to reserve a subdomain.</p>
      ) : (
        <div className="space-y-4">
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="w-full min-h-[48px] bg-surface-800 border border-surface-600 rounded-xl px-4 text-ink text-sm focus:outline-none focus:border-cherry-500/50 focus:ring-2 focus:ring-cherry-500 focus:ring-offset-2 focus:ring-offset-surface-950 transition-colors"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>

          {loading && <p className="text-ink-mut text-xs">Loading domain settings…</p>}
          {loadError && <p className="text-red-400 text-xs">{loadError}</p>}

          {routing && (
            <>
              <section className="rounded-xl border border-hairline bg-surface-900/60 p-3 space-y-3">
                <div>
                  <p className="text-xs font-medium text-ink-mut uppercase tracking-wider">PiNet subdomain</p>
                  <p className="text-surface-400 text-xs leading-relaxed mt-1">
                    This address is reserved for the project. It is not live on PiNet until DNS publishes
                    the DNSLink record and a check confirms it.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase())}
                    onKeyDown={(e) => { if (e.key === 'Enter') void claim(); }}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="your-name"
                    className="flex-1 min-h-[48px] bg-surface-800 border border-surface-600 rounded-xl px-4 text-ink text-sm font-mono placeholder:text-ink-mut placeholder:font-sans focus:outline-none focus:border-cherry-500/50 focus:ring-2 focus:ring-cherry-500 focus:ring-offset-2 focus:ring-offset-surface-950"
                  />
                  <Button size="md" isLoading={claiming} disabled={!slug.trim()} onClick={() => void claim()}>
                    {routing.subdomain ? 'Update name' : 'Reserve'}
                  </Button>
                </div>
                {routing.subdomain && (
                  <>
                    <CopyLine label="PiNet address" value={routing.subdomain.url} />
                    <button
                      type="button"
                      onClick={() => void release()}
                      className="text-xs text-ink-mut hover:text-red-400 min-h-[44px]"
                    >
                      Release this name
                    </button>
                  </>
                )}
                {claimError && <p className="text-red-400 text-xs">{claimError}</p>}
                {pinet && <BindingStatus binding={pinet} />}
                {pinet && (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1 justify-center"
                      isLoading={busyId === pinet.id}
                      onClick={() => void verify(pinet)}
                    >
                      Verify PiNet DNSLink
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1 justify-center"
                      isLoading={busyId === pinet.id}
                      disabled={!routing.cid}
                      onClick={() => void publish(pinet)}
                    >
                      Publish DNSLink
                    </Button>
                  </div>
                )}
              </section>

              {(routing.gatewayUrl || routing.dnslink) && (
                <section className="space-y-3">
                  {routing.gatewayUrl && (
                    <CopyLine
                      label="Gateway address"
                      value={routing.gatewayUrl}
                      hint="The IPFS gateway URL for the current deployment. This link works without a custom domain."
                    />
                  )}
                  {routing.dnslink && (
                    <CopyLine
                      label="DNSLink TXT value"
                      value={routing.dnslink}
                      hint="TXT name: _dnslink. Value is this exact string."
                    />
                  )}
                </section>
              )}

              <p className="text-[12px] text-ink-mut leading-relaxed">{routing.dnsPublishDetail}</p>

              <section className="border-t border-hairline pt-4 space-y-3">
                <div>
                  <p className="text-xs font-medium text-ink-mut uppercase tracking-wider">.pi or custom domain</p>
                  <p className="text-surface-400 text-xs leading-relaxed mt-1">
                    Save a name you already control. Cherri cannot write <span className="font-mono">.pi</span> DNS —
                    copy the TXT value into Pi’s domain settings. Custom names inside the operator DNS zone can be
                    published from here. Saving does not connect the name.
                  </p>
                </div>
                <input
                  type="text"
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void saveDomain(); }}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="your-name.pi or example.com"
                  className="w-full min-h-[48px] bg-surface-800 border border-surface-600 rounded-xl px-4 text-ink text-sm font-mono placeholder:text-ink-mut placeholder:font-sans focus:outline-none focus:border-cherry-500/50 focus:ring-2 focus:ring-cherry-500 focus:ring-offset-2 focus:ring-offset-surface-950"
                />
                <Button
                  size="sm"
                  className="w-full justify-center"
                  disabled={!hostname.trim()}
                  isLoading={saving}
                  onClick={() => void saveDomain()}
                >
                  Save domain
                </Button>
                {saveNote && <p className="text-ink-mut text-xs">{saveNote}</p>}
                {saveError && <p className="text-red-400 text-xs">{saveError}</p>}

                {extras.length > 0 && (
                  <ul className="space-y-3">
                    {extras.map((binding) => (
                      <li key={binding.id} className="rounded-xl border border-hairline p-3 space-y-2">
                        <div className="min-w-0">
                          <p className="font-mono text-xs text-ink break-all">{binding.hostname}</p>
                          <p className="text-[12px] uppercase tracking-wider text-ink-mut mt-1">
                            {binding.kind === 'PI' ? '.pi domain' : 'Custom domain'}
                            {binding.dnsPublished ? ' · DNS record written' : ' · DNS not written by Cherri'}
                          </p>
                        </div>
                        <BindingStatus binding={binding} />
                        {binding.dnslink && (
                          <CopyLine label="TXT value" value={binding.dnslink} hint={`TXT name: ${binding.recordName}`} />
                        )}
                        <div className="flex flex-col sm:flex-row gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="flex-1 justify-center"
                            isLoading={busyId === binding.id}
                            onClick={() => void verify(binding)}
                          >
                            Verify DNSLink
                          </Button>
                          {binding.kind === 'CUSTOM' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="flex-1 justify-center"
                              isLoading={busyId === binding.id}
                              disabled={!routing.cid}
                              onClick={() => void publish(binding)}
                            >
                              Publish DNSLink
                            </Button>
                          )}
                          <button
                            type="button"
                            onClick={() => void remove(binding)}
                            className="text-xs text-ink-mut hover:text-red-400 min-h-[44px] px-2"
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {rowError && <p className="text-red-400 text-xs">{rowError}</p>}
              </section>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

function BindingStatus({ binding }: { binding: DomainBinding }) {
  return (
    <p className={`text-xs leading-relaxed ${statusClass(binding.verificationStatus)}`}>
      <span className="font-medium">{statusLabel(binding.verificationStatus)}.</span>{' '}
      {binding.verificationDetail ?? 'Run a check to see whether public DNS has the DNSLink record.'}
    </p>
  );
}
