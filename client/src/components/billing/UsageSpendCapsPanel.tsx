import { useEffect, useMemo, useState } from 'react';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Input from '../ui/Input';
import Skeleton from '../ui/Skeleton';
import PaymentConfirmSheet from './PaymentConfirmSheet';
import { useToast } from '../ui/Toast';
import {
  billingApi,
  extractApiError,
  projectsApi,
  type CreditPack,
  type ProjectUsage,
} from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { getEnv } from '../../lib/piEnv';
import { formatMicroPi, meterPercent, meterTone } from '../../lib/usageMeters';

function Meter({
  label,
  usedLabel,
  capLabel,
  percent,
}: {
  label: string;
  usedLabel: string;
  capLabel: string;
  percent: number;
}) {
  const tone = meterTone(percent);
  const fill =
    tone === 'cap' ? 'bg-red-500' : tone === 'warn' ? 'bg-amber-500' : 'bg-cherry-500';
  const badge =
    tone === 'cap' ? (
      <Badge variant="error">Cap reached</Badge>
    ) : tone === 'warn' ? (
      <Badge variant="warning">80% used</Badge>
    ) : (
      <Badge variant="success">On track</Badge>
    );

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-ink">{label}</p>
        {badge}
      </div>
      <div className="h-2.5 rounded-full bg-surface-800 overflow-hidden" role="progressbar" aria-valuenow={Math.min(percent, 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`h-full rounded-full transition-all duration-500 ${fill}`} style={{ width: `${Math.min(percent, 100)}%` }} />
      </div>
      <div className="flex items-center justify-between text-xs text-ink-mut">
        <span>
          {usedLabel} <span className="text-ink-mut">of {capLabel}</span>
        </span>
        <span className="font-mono text-ink">{percent}%</span>
      </div>
    </div>
  );
}

function bytesLabel(value: string): string {
  const n = Number(value);
  return Number.isFinite(n) ? formatBytes(n) : '0 B';
}

export default function UsageSpendCapsPanel({
  projectId,
  projectName,
  canManage = true,
}: {
  projectId: string;
  projectName?: string;
  canManage?: boolean;
}) {
  const { success, error: toastError } = useToast();
  const [usage, setUsage] = useState<ProjectUsage | null>(null);
  const [packs, setPacks] = useState<CreditPack[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [payingKey, setPayingKey] = useState<string | null>(null);
  const [pendingPack, setPendingPack] = useState<CreditPack | null>(null);

  const [hardCapEnabled, setHardCapEnabled] = useState(true);
  const [action, setAction] = useState<'THROTTLE' | 'PAUSE'>('PAUSE');
  const [maxBandwidthGb, setMaxBandwidthGb] = useState('');
  const [maxCompute, setMaxCompute] = useState('');
  const [maxStorageMb, setMaxStorageMb] = useState('');

  async function reload() {
    const [usageRes, packsRes] = await Promise.all([
      projectsApi.usage(projectId),
      billingApi.creditPacks(),
    ]);
    const next = usageRes.data.usage;
    setUsage(next);
    setPacks(packsRes.data.packs);
    setHardCapEnabled(next.hardCap.enabled);
    setAction(next.hardCap.capReachedAction === 'THROTTLE' ? 'THROTTLE' : 'PAUSE');
    setMaxBandwidthGb(String(Math.round(Number(next.hardCap.maxBandwidthBytes) / (1024 ** 3))));
    setMaxCompute(next.hardCap.maxComputeRequests);
    setMaxStorageMb(String(Math.round(Number(next.hardCap.maxStorageBytes) / (1024 ** 2))));
  }

  useEffect(() => {
    setLoading(true);
    reload()
      .catch((err) => toastError(extractApiError(err, 'Could not load usage and spend caps.')))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const featured = useMemo(
    () => packs.find((p) => p.featured) ?? packs.find((p) => p.key === 'TOPUP_190') ?? null,
    [packs],
  );

  async function saveCap() {
    setSaving(true);
    try {
      const gb = 1024 ** 3;
      const bandwidth = Math.max(0, Math.floor(Number(maxBandwidthGb) || 0));
      const storageMb = Math.max(0, Math.floor(Number(maxStorageMb) || 0));
      const compute = Math.max(0, Math.floor(Number(maxCompute) || 0));
      const res = await projectsApi.updateSpendCap(projectId, {
        hardCapEnabled,
        capReachedAction: action,
        maxBandwidthBytes: String(bandwidth * gb),
        maxComputeRequests: String(compute),
        maxStorageBytes: String(storageMb * 1024 * 1024),
      });
      setUsage(res.data.usage);
      success('Spend cap saved');
    } catch (err) {
      toastError(extractApiError(err, 'Could not save the spend cap.'));
    } finally {
      setSaving(false);
    }
  }

  async function buyPack(pack: CreditPack) {
    if (!window.Pi?.createPayment) {
      toastError('Pi payments are available in Pi Browser.');
      return;
    }
    setPayingKey(pack.key);
    try {
      const env = getEnv();
      const created = await projectsApi.createCreditTopUp(projectId, {
        packKey: pack.key,
        idempotencyKey: `${projectId}:${pack.key}:${Date.now()}`,
        env,
      });
      const intent = created.data.intent;
      if (!window.Pi || typeof window.Pi.createPayment !== 'function') {
        toastError('Pi payments are available in Pi Browser.');
        setPayingKey(null);
        return;
      }
      window.Pi.createPayment(
        {
          amount: intent.pricePi,
          memo: `Cherri ${pack.label}`,
          metadata: { topUpIntentId: intent.id, packKey: pack.key, env },
        },
        {
          onReadyForServerApproval: async (paymentId) => {
            try {
              await billingApi.approveCreditPayment(paymentId, env);
            } catch (err) {
              toastError(extractApiError(err, 'We could not approve the payment.'));
              setPayingKey(null);
            }
          },
          onReadyForServerCompletion: async (paymentId, txid) => {
            try {
              await billingApi.completeCreditPayment(paymentId, txid, env);
              await reload();
              success(`${pack.pricePi} Pi credits added`);
            } catch (err) {
              toastError(extractApiError(err, 'Payment recorded but credits were not applied. Open a support ticket.'));
            } finally {
              setPayingKey(null);
            }
          },
          onCancel: () => setPayingKey(null),
          onError: (err) => {
            toastError(err.message ?? 'Payment failed');
            setPayingKey(null);
          },
        },
      );
    } catch (err) {
      const fallback =
        err instanceof Error && err.message
          ? err.message
          : 'Could not start the credit top-up.';
      toastError(extractApiError(err, fallback));
      setPayingKey(null);
    }
  }

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-5 w-40 mb-4" />
        <Skeleton className="h-3 w-full mb-2" />
        <Skeleton className="h-3 w-3/4" />
      </Card>
    );
  }

  if (!usage) {
    return (
      <Card>
        <p className="text-sm text-ink-mut">Usage is unavailable for this project right now.</p>
        <Button className="mt-4 w-full justify-center" onClick={() => void reload()}>
          Try again
        </Button>
      </Card>
    );
  }

  const bwPct = meterPercent(usage.bandwidthBytes, usage.hardCap.maxBandwidthBytes);
  const computePct = meterPercent(usage.computeRequests, usage.hardCap.maxComputeRequests);
  const storagePct = meterPercent(usage.storageBytes, usage.hardCap.maxStorageBytes);

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-ink font-display">Usage this period</h2>
            {projectName && <p className="text-xs text-ink-mut mt-1">{projectName}</p>}
          </div>
          <Badge variant={usage.hardCap.allowed ? 'success' : 'error'}>
            {usage.hardCap.allowed ? 'Within cap' : 'Cap reached'}
          </Badge>
        </div>
        <div className="space-y-5">
          <Meter
            label="Bandwidth"
            usedLabel={bytesLabel(usage.bandwidthBytes)}
            capLabel={bytesLabel(usage.hardCap.maxBandwidthBytes)}
            percent={bwPct}
          />
          <Meter
            label="Compute requests"
            usedLabel={Number(usage.computeRequests).toLocaleString()}
            capLabel={Number(usage.hardCap.maxComputeRequests).toLocaleString()}
            percent={computePct}
          />
          <Meter
            label="Storage"
            usedLabel={bytesLabel(usage.storageBytes)}
            capLabel={bytesLabel(usage.hardCap.maxStorageBytes)}
            percent={storagePct}
          />
        </div>
        <p className="text-xs text-ink-mut mt-4">
          Remaining Pi credits:{' '}
          <span className="font-mono text-ink">{formatMicroPi(usage.creditBalanceMicroPi)} Pi</span>
        </p>
        {usage.hardCap.reason && (
          <p className="text-xs text-amber-300 mt-2 leading-relaxed">{usage.hardCap.reason}</p>
        )}
      </Card>

      {canManage && (
      <Card>
        <h2 className="text-base font-semibold text-ink font-display mb-2">Hard spend cap</h2>
        <p className="text-sm text-ink-mut leading-relaxed mb-4">
          Never get a surprise bill — traffic pauses or throttles at your cap unless you add credits.
        </p>
        <label className="flex items-center justify-between gap-3 min-h-[44px] mb-4">
          <span className="text-sm text-ink">Enable hard spend cap</span>
          <input
            type="checkbox"
            className="h-5 w-5 accent-cherry-500"
            checked={hardCapEnabled}
            onChange={(e) => setHardCapEnabled(e.target.checked)}
          />
        </label>
        <div className="grid grid-cols-1 gap-3">
          <Input
            label="Bandwidth cap (GB)"
            inputMode="numeric"
            value={maxBandwidthGb}
            onChange={(e) => setMaxBandwidthGb(e.target.value)}
          />
          <Input
            label="Compute request cap"
            inputMode="numeric"
            value={maxCompute}
            onChange={(e) => setMaxCompute(e.target.value)}
          />
          <Input
            label="Storage cap (MB)"
            inputMode="numeric"
            value={maxStorageMb}
            onChange={(e) => setMaxStorageMb(e.target.value)}
          />
        </div>
        <div className="mt-4">
          <p className="text-xs font-medium text-ink-mut mb-2">When the cap is reached</p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant={action === 'PAUSE' ? 'primary' : 'secondary'}
              className="w-full justify-center"
              onClick={() => setAction('PAUSE')}
            >
              Pause
            </Button>
            <Button
              type="button"
              variant={action === 'THROTTLE' ? 'primary' : 'secondary'}
              className="w-full justify-center"
              onClick={() => setAction('THROTTLE')}
            >
              Throttle
            </Button>
          </div>
        </div>
        <Button
          variant="secondary"
          className="w-full justify-center mt-4"
          isLoading={saving}
          onClick={() => void saveCap()}
        >
          Save spend cap
        </Button>
      </Card>
      )}

      {canManage && featured && (
        <Card className="border-cherry-500/30">
          <div className="flex items-start justify-between gap-3 mb-2">
            <h2 className="text-base font-semibold text-ink font-display">{featured.label}</h2>
            <Badge variant="premium">{featured.pricePi} Pi</Badge>
          </div>
          <p className="text-sm text-ink-mut leading-relaxed mb-3">{featured.summary}</p>
          <ul className="text-sm text-ink space-y-1.5 mb-4">
            <li>Bandwidth credit: {bytesLabel(featured.grants.bandwidthBytes)}</li>
            <li>Compute credit: {Number(featured.grants.computeRequests).toLocaleString()} requests</li>
            <li>Storage credit: {bytesLabel(featured.grants.storageBytes)}</li>
          </ul>
          <Button
            variant="secondary"
            className="w-full justify-center"
            isLoading={payingKey === featured.key}
            onClick={() => setPendingPack(featured)}
          >
            Add {featured.pricePi} Pi credits
          </Button>
        </Card>
      )}

      {canManage && packs.filter((p) => p.key !== featured?.key).length > 0 && (
        <div className="space-y-3">
          {packs
            .filter((p) => p.key !== featured?.key)
            .map((pack) => (
              <Card key={pack.key}>
                <div className="flex items-start justify-between gap-3 mb-2">
                  <h3 className="text-sm font-semibold text-ink">{pack.label}</h3>
                  <span className="font-mono text-sm text-ink">{pack.pricePi} Pi</span>
                </div>
                <p className="text-xs text-ink-mut leading-relaxed mb-3">{pack.summary}</p>
                <Button
                  variant="secondary"
                  className="w-full justify-center"
                  isLoading={payingKey === pack.key}
                  onClick={() => setPendingPack(pack)}
                >
                  Add {pack.pricePi} Pi credits
                </Button>
              </Card>
            ))}
        </div>
      )}

      {pendingPack && (
        <PaymentConfirmSheet
          details={{
            planName: pendingPack.label,
            periodLabel: 'Credit top-up',
            planPi: pendingPack.pricePi,
            feePi: 0,
            totalPi: pendingPack.pricePi,
          }}
          busy={payingKey === pendingPack.key}
          onCancel={() => setPendingPack(null)}
          onConfirm={() => {
            const pack = pendingPack;
            setPendingPack(null);
            void buyPack(pack);
          }}
        />
      )}
    </div>
  );
}
