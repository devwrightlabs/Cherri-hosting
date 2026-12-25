import { useCallback, useEffect, useState } from 'react';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Skeleton from '../ui/Skeleton';
import {
  projectsApi,
  extractApiError,
  type PreDeployScanReport,
  type ProjectIsolationResponse,
} from '../../lib/api';
import {
  quotaPercent,
  scanBadgeVariant,
  scanStatusLabel,
  severityLabel,
} from '../../lib/securityScan';

interface SecurityIsolationPanelProps {
  projectId: string;
  canScan?: boolean;
}

function formatCap(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export default function SecurityIsolationPanel({
  projectId,
  canScan = true,
}: SecurityIsolationPanelProps) {
  const [isolation, setIsolation] = useState<ProjectIsolationResponse | null>(null);
  const [scans, setScans] = useState<PreDeployScanReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [isoRes, scanRes] = await Promise.all([
        projectsApi.isolation(projectId),
        projectsApi.scans(projectId),
      ]);
      setIsolation(isoRes.data);
      setScans(scanRes.data.scans);
      if (scanRes.data.scans[0]) setOpenId((prev) => prev ?? scanRes.data.scans[0].id);
    } catch (err) {
      setError(extractApiError(err, 'Could not load security and isolation status.'));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleScan(): Promise<void> {
    setScanning(true);
    setError('');
    try {
      await projectsApi.runScan(projectId);
      await load();
    } catch (err) {
      setError(
        extractApiError(
          err,
          'Upload a site bundle first so it can be scanned. Staged files expire after a short preview window.',
        ),
      );
    } finally {
      setScanning(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-4 w-40 mb-3" />
        <Skeleton className="h-3 w-full mb-2" />
        <Skeleton className="h-3 w-2/3" />
      </Card>
    );
  }

  const quota = isolation?.quota;
  const minutePct = quota ? quotaPercent(quota.usedThisMinute, quota.limits.requestsPerMinute) : 0;
  const dayPct = quota ? quotaPercent(quota.usedToday, quota.limits.dailyRequestCap) : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink font-display">Security &amp; isolation</h2>
          <p className="text-xs text-ink-mut mt-1 leading-relaxed">
            Each app gets its own D1 namespace, R2 prefix, and request quota. Uploads are scanned
            for Pi passphrase phishing, fake wallet logins, and malicious scripts before publish.
          </p>
        </div>
        {canScan && (
        <Button
          size="sm"
          variant="secondary"
          className="shrink-0 self-start"
          isLoading={scanning}
          onClick={() => void handleScan()}
        >
          Scan now
        </Button>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {error}
        </div>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Badge variant="success" dot>
            Isolated tenant
          </Badge>
          <Badge variant="info">D1 namespace</Badge>
          <Badge variant="info">R2 prefix</Badge>
        </div>
        {isolation && (
          <dl className="space-y-2 text-xs">
            <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
              <dt className="text-ink-mut sm:w-36 shrink-0">D1 namespace</dt>
              <dd className="font-mono text-ink break-all">{isolation.isolation.d1Namespace}</dd>
            </div>
            <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
              <dt className="text-ink-mut sm:w-36 shrink-0">R2 prefix</dt>
              <dd className="font-mono text-ink break-all">{isolation.isolation.r2Prefix}</dd>
            </div>
            <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
              <dt className="text-ink-mut sm:w-36 shrink-0">Worker key</dt>
              <dd className="font-mono text-ink break-all">{isolation.isolation.workerIsolationKey}</dd>
            </div>
          </dl>
        )}

        {quota && (
          <div className="mt-5 space-y-4">
            <div>
              <div className="flex items-baseline justify-between text-xs mb-1.5">
                <span className="text-ink-mut">Requests this minute</span>
                <span className="font-mono text-ink">
                  {quota.usedThisMinute} / {quota.limits.requestsPerMinute}
                </span>
              </div>
              <div className="h-2 rounded-full bg-surface-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${minutePct > 90 ? 'bg-red-500' : minutePct > 70 ? 'bg-amber-500' : 'bg-cherry-gradient'}`}
                  style={{ width: `${minutePct}%` }}
                />
              </div>
            </div>
            <div>
              <div className="flex items-baseline justify-between text-xs mb-1.5">
                <span className="text-ink-mut">Daily request cap</span>
                <span className="font-mono text-ink">
                  {quota.usedToday} / {quota.limits.dailyRequestCap}
                </span>
              </div>
              <div className="h-2 rounded-full bg-surface-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${dayPct > 90 ? 'bg-red-500' : dayPct > 70 ? 'bg-amber-500' : 'bg-live'}`}
                  style={{ width: `${dayPct}%` }}
                />
              </div>
            </div>
            <p className="text-[12px] text-ink-mut">
              Burst {quota.limits.burstLimit} / {Math.round(quota.limits.burstWindowMs / 1000)}s · payload cap{' '}
              {formatCap(quota.limits.payloadSizeCap)} · plan {quota.tier}
            </p>
          </div>
        )}
      </Card>

      <Card>
        <h3 className="text-sm font-semibold text-ink mb-3">Pre-deploy scan history</h3>
        {scans.length === 0 ? (
          <p className="text-xs text-ink-mut leading-relaxed">
            No scans yet. Upload a site bundle and Cherri will scan it before preview or publish.
            High and critical findings block the deploy; medium findings are flagged here for review.
          </p>
        ) : (
          <ul className="space-y-2">
            {scans.map((scan) => {
              const open = openId === scan.id;
              return (
                <li key={scan.id} className="rounded-xl border border-hairline bg-surface-800/60">
                  <button
                    type="button"
                    className="w-full flex items-center justify-between gap-3 px-3 py-3 text-left"
                    onClick={() => setOpenId(open ? null : scan.id)}
                    aria-expanded={open}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge variant={scanBadgeVariant(scan.status)} dot>
                          {scanStatusLabel(scan.status)}
                        </Badge>
                        <span className="text-[12px] text-ink-mut">{scan.trigger.toLowerCase()}</span>
                      </div>
                      <p className="text-[12px] text-ink-mut mt-1">
                        {new Date(scan.createdAt).toLocaleString()} · {scan.filesScanned} files ·{' '}
                        {scan.findings.length} finding{scan.findings.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <span className="text-ink-mut text-xs">{open ? 'Hide' : 'Details'}</span>
                  </button>
                  {open && (
                    <div className="px-3 pb-3 space-y-2">
                      {scan.findings.length === 0 ? (
                        <p className="text-xs text-ink-mut">No phishing, miner, or obfuscation findings.</p>
                      ) : (
                        scan.findings.map((finding, idx) => (
                          <div key={`${scan.id}-${finding.ruleId}-${idx}`} className="rounded-lg bg-surface-900 border border-hairline p-3">
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                              <Badge
                                variant={
                                  finding.severity === 'critical' || finding.severity === 'high'
                                    ? 'error'
                                    : finding.severity === 'medium'
                                      ? 'warning'
                                      : 'default'
                                }
                              >
                                {severityLabel(finding.severity)}
                              </Badge>
                              <span className="font-mono text-[12px] text-ink">{finding.ruleId}</span>
                              <span className="text-[12px] text-ink-mut truncate">{finding.file}</span>
                            </div>
                            <p className="text-xs text-ink leading-relaxed">{finding.message}</p>
                            <p className="text-[12px] font-mono text-ink-mut mt-1 break-all">{finding.snippet}</p>
                            <p className="text-xs text-ink-mut mt-2 leading-relaxed">{finding.remediation}</p>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
