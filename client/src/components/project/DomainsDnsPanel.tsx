import { useCallback, useEffect, useState } from 'react';
import { Copy, Globe, RefreshCw } from 'lucide-react';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Input from '../ui/Input';
import Skeleton from '../ui/Skeleton';
import { useToast } from '../ui/Toast';
import {
  extractApiError,
  projectDomainsApi,
  projectsApi,
  type DomainStatusResult,
} from '../../lib/api';

interface DomainsDnsPanelProps {
  projectId: string;
  customDomain?: string;
  onDomainSaved: (domain: string) => void;
}

function statusVariant(status: DomainStatusResult['status']): 'success' | 'warning' | 'error' | 'default' {
  if (status === 'verified') return 'success';
  if (status === 'pending') return 'warning';
  if (status === 'misconfigured') return 'error';
  return 'default';
}

function statusLabel(status: DomainStatusResult['status']): string {
  if (status === 'verified') return 'Verified';
  if (status === 'pending') return 'Pending';
  if (status === 'misconfigured') return 'Misconfigured';
  return 'No domain';
}

function kindLabel(kind: DomainStatusResult['kind']): string {
  if (kind === 'pi') return '.pi';
  if (kind === 'pinet') return '*.pinet.com';
  if (kind === 'custom') return 'Custom domain';
  return 'Domain';
}

function matchLabel(match: DomainStatusResult['observedRecords'][number]['match']): string {
  if (match === 'match') return 'Match';
  if (match === 'missing') return 'Missing';
  if (match === 'mismatch') return 'Mismatch';
  return 'Not checked';
}

export default function DomainsDnsPanel({ projectId, customDomain, onDomainSaved }: DomainsDnsPanelProps) {
  const { success, error: toastError } = useToast();
  const [status, setStatus] = useState<DomainStatusResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [domainInput, setDomainInput] = useState(customDomain ?? '');
  const [savingDomain, setSavingDomain] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await projectDomainsApi.status(projectId);
      setStatus(res.data);
    } catch (err) {
      setLoadError(extractApiError(err, 'Could not load DNS status.'));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCheck() {
    setChecking(true);
    try {
      const res = await projectDomainsApi.check(projectId);
      setStatus(res.data);
      if (res.data.checkIncomplete) {
        toastError(res.data.incompleteReason ?? 'DNS check did not finish.');
      } else {
        success(`DNS check finished: ${statusLabel(res.data.status)}`);
      }
    } catch (err) {
      toastError(extractApiError(err, 'Could not re-check DNS right now.'));
    } finally {
      setChecking(false);
    }
  }

  async function handleSaveDomain() {
    setSavingDomain(true);
    try {
      const trimmed = domainInput.trim();
      await projectsApi.update(projectId, { customDomain: trimmed });
      onDomainSaved(trimmed);
      success(trimmed ? 'Domain saved' : 'Domain cleared');
      await load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not save this domain.'));
    } finally {
      setSavingDomain(false);
    }
  }

  async function copyValue(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      success(`${label} copied`);
    } catch {
      toastError('Could not copy — select the text and copy it manually.');
    }
  }

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-5 w-40 mb-4" />
        <Skeleton className="h-4 w-full mb-2" />
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card>
        <p className="text-sm text-red-400 mb-4">{loadError}</p>
        <Button variant="secondary" onClick={() => void load()}>
          Retry
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-ink font-display">Domains & DNS</h2>
        <p className="text-xs text-ink-mut mt-1 leading-relaxed">
          Check CNAME, A, and TXT records for a .pi name, a *.pinet.com host, or a custom domain.
        </p>
      </div>

      <Card>
        <Input
          label="Domain"
          value={domainInput}
          onChange={(e) => setDomainInput(e.target.value)}
          placeholder="mysite.pi, shop.pinet.com, or www.example.com"
        />
        <div className="mt-3">
          <Button size="sm" variant="secondary" isLoading={savingDomain} onClick={() => void handleSaveDomain()}>
            Save domain
          </Button>
        </div>
      </Card>

      {status && (
        <>
          <Card>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <Globe size={18} className="text-gold" />
              <span className="font-mono text-sm text-ink break-all">
                {status.hostname ?? 'No hostname'}
              </span>
              <Badge variant={statusVariant(status.status)} dot>
                {statusLabel(status.status)}
              </Badge>
              {status.kind && <Badge>{kindLabel(status.kind)}</Badge>}
            </div>
            <p className="text-xs text-ink-mut">
              Last checked:{' '}
              {status.lastCheckedAt ? new Date(status.lastCheckedAt).toLocaleString() : 'Not checked yet'}
            </p>
            <p className="text-xs text-ink-mut mt-1">HTTPS: {status.tls.detail}</p>
            {status.checkIncomplete && status.incompleteReason && (
              <p className="text-xs text-amber-400 mt-2">{status.incompleteReason}</p>
            )}
            <div className="mt-4">
              <Button
                leftIcon={<RefreshCw size={16} />}
                isLoading={checking}
                onClick={() => void handleCheck()}
              >
                Re-check DNS
              </Button>
            </div>
          </Card>

          <Card padding="none">
            <div className="px-5 pt-5 pb-3">
              <h3 className="text-sm font-semibold text-ink">Required DNS records</h3>
              <p className="text-xs text-ink-mut mt-1">
                Gateway target: <span className="font-mono">{status.gatewayHost}</span>
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-ink-mut border-y border-hairline">
                  <tr>
                    <th className="px-5 py-3 font-medium">Type</th>
                    <th className="px-3 py-3 font-medium">Host</th>
                    <th className="px-3 py-3 font-medium">Value</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium"> </th>
                  </tr>
                </thead>
                <tbody>
                  {status.requiredRecords.map((rec) => {
                    const observed = status.observedRecords.find(
                      (o) => o.host === rec.host && (o.type === rec.type || rec.type === 'CNAME'),
                    );
                    return (
                      <tr key={`${rec.type}-${rec.host}`} className="border-b border-hairline align-top">
                        <td className="px-5 py-3 font-mono text-ink">{rec.type}</td>
                        <td className="px-3 py-3 font-mono text-ink break-all">{rec.host}</td>
                        <td className="px-3 py-3 font-mono text-ink break-all">{rec.value}</td>
                        <td className="px-3 py-3">
                          <Badge
                            variant={
                              observed?.match === 'match'
                                ? 'success'
                                : observed?.match === 'mismatch'
                                  ? 'error'
                                  : 'warning'
                            }
                          >
                            {matchLabel(observed?.match ?? 'unchecked')}
                          </Badge>
                        </td>
                        <td className="px-5 py-3">
                          <button
                            type="button"
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-ink-mut hover:text-ink"
                            onClick={() => void copyValue(rec.type, rec.value)}
                            aria-label={`Copy ${rec.type} value`}
                          >
                            <Copy size={16} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {status.troubleshooting.length > 0 && (
            <Card>
              <h3 className="text-sm font-semibold text-ink mb-2">What to do next</h3>
              <ol className="list-decimal pl-5 space-y-2 text-xs text-ink-mut leading-relaxed">
                {status.troubleshooting.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
