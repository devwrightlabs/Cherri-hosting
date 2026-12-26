import { useMemo, useState } from 'react';
import { Sliders, Sparkles } from 'lucide-react';
import { PLAN_TIERS, formatPiPrice, resolvePlanPi, type PlanTier } from '../../lib/pricingCatalog';
import Button from '../ui/Button';

interface PiPlanEstimatorProps {
  billingPeriod: 'monthly' | 'annual';
  livePi: Record<string, number> | null;
  isEstimate: boolean;
  onSelectTier?: (tier: PlanTier) => void;
}

const SITE_OPTIONS = [
  { label: '1 site', value: 1 },
  { label: '2–3 sites', value: 3 },
  { label: '4–10 sites', value: 8 },
  { label: '10+ sites', value: 15 },
];

const STORAGE_OPTIONS = [
  { label: '500 MB', gb: 0.5 },
  { label: '2 GB', gb: 2 },
  { label: '10 GB', gb: 10 },
  { label: '50 GB', gb: 50 },
];

export default function PiPlanEstimator({
  billingPeriod,
  livePi,
  isEstimate,
  onSelectTier,
}: PiPlanEstimatorProps) {
  const [sites, setSites] = useState<number>(3);
  const [storageGb, setStorageGb] = useState<number>(2);
  const [needsPiDomain, setNeedsPiDomain] = useState<boolean>(false);

  const recommendation = useMemo(() => {
    let tierKey = 'FREE';
    let reason = '1 project and 500 MB on Cloudflare Edge fits Starter for 0 Pi.';
    if (storageGb > 10 || sites >= 15) {
      tierKey = 'TIER3';
      reason = 'High-capacity 50 GB edge storage, lowest 0.5% Pi fee, and team scale.';
    } else if (storageGb > 2 || sites > 3) {
      tierKey = 'TIER2';
      reason = 'Unlimited projects, 10 GB storage, and 1.5% Pi payment fee.';
    } else if (storageGb > 0.5 || sites > 1 || needsPiDomain) {
      tierKey = 'TIER1';
      reason = needsPiDomain
        ? 'Supports custom .pi domain mapping, 3 projects, and 2 GB storage.'
        : 'Covers up to 3 projects, 2 GB storage, and priority support.';
    }
    const tier = PLAN_TIERS.find((t) => t.key === tierKey) ?? PLAN_TIERS[0];
    const multiplier = billingPeriod === 'annual' ? 10 : 1;
    const piAmount = resolvePlanPi(tier, livePi, multiplier);
    return { tier, reason, piAmount };
  }, [sites, storageGb, needsPiDomain, billingPeriod, livePi]);

  const periodSuffix = billingPeriod === 'annual' ? '/ yr' : '/ mo';

  return (
    <section
      aria-label="Interactive Pi Plan Estimator"
      className="rounded-2xl border border-[#0FB5AE]/35 bg-[#121621] p-4 shadow-[0_12px_32px_rgba(0,0,0,0.35)] space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0FB5AE]/15 text-[#0FB5AE]">
            <Sliders size={18} aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-display text-sm font-bold text-ink">Pi Plan Estimator</h2>
            <p className="text-xs text-ink-mut">Dial in your hosting needs for a live PegPay quote</p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#0FB5AE]/30 bg-[#0FB5AE]/10 px-2.5 py-1 text-[12px] font-medium text-[#0FB5AE]">
          <Sparkles size={12} aria-hidden="true" />
          Live
        </span>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-ink-mut">Projects on Edge</p>
        <div className="grid grid-cols-2 gap-2">
          {SITE_OPTIONS.map((opt) => {
            const active = sites === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => setSites(opt.value)}
                className={[
                  'min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition-colors',
                  active
                    ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-ink'
                    : 'border-hairline bg-surface-900 text-ink-mut hover:text-ink',
                ].join(' ')}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-ink-mut">Edge Storage</p>
        <div className="grid grid-cols-4 gap-2">
          {STORAGE_OPTIONS.map((opt) => {
            const active = storageGb === opt.gb;
            return (
              <button
                key={opt.gb}
                type="button"
                aria-pressed={active}
                onClick={() => setStorageGb(opt.gb)}
                className={[
                  'min-h-[44px] rounded-xl border px-2 py-2 text-xs font-semibold transition-colors',
                  active
                    ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-ink'
                    : 'border-hairline bg-surface-900 text-ink-mut hover:text-ink',
                ].join(' ')}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-surface-900 px-3.5 py-2">
        <div>
          <p className="text-sm font-medium text-ink">Custom .pi domain</p>
          <p className="text-xs text-ink-mut">Map an existing .pi domain to your site</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={needsPiDomain}
          onClick={() => setNeedsPiDomain((v) => !v)}
          className={[
            'min-h-[44px] min-w-[64px] rounded-xl border px-3 text-xs font-semibold transition-colors',
            needsPiDomain
              ? 'border-[#0FB5AE] bg-[#0FB5AE] text-[#0F1117]'
              : 'border-hairline bg-surface-800 text-ink-mut',
          ].join(' ')}
        >
          {needsPiDomain ? 'Yes' : 'No'}
        </button>
      </div>

      <div className="rounded-xl border border-[#0FB5AE]/30 bg-surface-950/80 p-3.5 space-y-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <p className="text-xs uppercase tracking-wider text-[#0FB5AE] font-semibold">Recommended tier</p>
            <p className="font-display text-lg font-bold text-ink">{recommendation.tier.name}</p>
          </div>
          <div className="text-right">
            {recommendation.tier.usd === 0 ? (
              <p className="font-mono text-xl font-bold text-ink">0 Pi</p>
            ) : (
              <p className="font-mono text-xl font-bold text-ink">
                {formatPiPrice(recommendation.piAmount)} Pi{' '}
                <span className="text-xs font-normal text-ink-mut">{periodSuffix}</span>
              </p>
            )}
            <p className="text-[12px] text-ink-mut">
              Powered by PegPay{isEstimate ? ' · est.' : ''}
            </p>
          </div>
        </div>
        <p className="text-xs leading-relaxed text-ink-mut">{recommendation.reason}</p>
        {onSelectTier && (
          <Button
            variant="secondary"
            className="w-full justify-center"
            onClick={() => onSelectTier(recommendation.tier)}
          >
            Jump to {recommendation.tier.name} plan
          </Button>
        )}
      </div>
    </section>
  );
}
