import { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { matchTierHash, tierAnchorId } from '../lib/pricingTierHash';
import AppShell from '../components/AppShell';
import LogoMark from '../components/ui/LogoMark';
import { ariaCurrentProps } from '../lib/navCurrent';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import PageHeader from '../components/ui/PageHeader';
import Skeleton from '../components/ui/Skeleton';
import ErrorState from '../components/ui/ErrorState';
import PaymentConfirmSheet from '../components/billing/PaymentConfirmSheet';
import { useToast } from '../components/ui/Toast';
import { subscriptionsApi, billingApi, extractApiError } from '../lib/api';
import { getEnv, type PiEnv } from '../lib/piEnv';
import { useAuth } from '../providers/AuthProvider';
import { Subscription } from '../types';
import { ANNUAL_MULTIPLIER, TIER_LABELS, TIER_STORAGE_LABELS } from '../lib/constants';
import { PLAN_TIERS, PRICING_FAQ, estimateRateLabel, formatPiPrice, resolvePlanPi, type PlanTier } from '../lib/pricingCatalog';
import PiPlanEstimator from '../components/pricing/PiPlanEstimator';
import { usePublicPricing } from '../hooks/usePublicPricing';
import { openExternal } from '../lib/openExternal';
import { clearPlanIntent, normalizePlanParam, signInWithPlanLink } from '../lib/planIntent';

interface SubscriptionData {
  subscription: Subscription | null;
  user: { tier: string; storageUsed: number; storageLimit: number } | null;
}

type TierDef = PlanTier;

/**
 * Rank used to decide whether a tier is an upgrade from the current plan.
 * Drives which cards get a payment CTA (only strictly-higher tiers).
 */
const TIER_RANK: Record<string, number> = {
  FREE: 0,
  PREMIUM: 1,
  TIER1: 1,
  TIER2: 2,
  TIER3: 3,
  TIER4: 4,
};

const TIERS = PLAN_TIERS;
const FAQ = PRICING_FAQ;

export default function Pricing() {
  const { pathname, hash } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // ?plan=builder (resume after sign-in) highlights the same way #tier-* links do.
  const queryPlan = normalizePlanParam(searchParams.get('plan'));
  const highlightedTier = matchTierHash(hash, TIERS) ?? queryPlan;
  const resumeRequested = searchParams.get('resume') === '1';
  const resumedRef = useRef(false);
  const { user, isAuthenticated, refreshUser, signOut, signOutError, isSigningOut } = useAuth();
  const { success, error: toastError } = useToast();
  const [subData, setSubData] = useState<SubscriptionData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [payingTier, setPayingTier] = useState<string | null>(null);
  const [billingPeriod, setBillingPeriod] = useState<'monthly' | 'annual'>('monthly');
  const [checkout, setCheckout] = useState<{
    tierKey: string;
    catalogKey: string;
    tierLabel: string;
    months: number;
    quoteId: string;
    amount: number;
    env: PiEnv;
    isEstimate: boolean;
    estimateNote?: string;
  } | null>(null);

  const {
    livePi,
    state: pricingState,
    isEstimate,
    source,
    reload: reloadPricing,
  } = usePublicPricing();

  useEffect(() => {
    if (!isAuthenticated) return;
    setIsLoading(true);
    subscriptionsApi
      .current()
      .then((res) => setSubData(res.data as SubscriptionData))
      .catch((err) => {
        toastError(extractApiError(err, 'Could not load your plan. Please refresh.'));
      })
      .finally(() => setIsLoading(false));
  }, [isAuthenticated, toastError]);

  const currentTier = subData?.user?.tier ?? user?.tier ?? 'FREE';

  // Deep link from the landing plan cards: scroll the matched tier into view.
  useEffect(() => {
    if (!highlightedTier || pricingState !== 'ready') return;
    const el = document.getElementById(tierAnchorId(highlightedTier));
    if (!el) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const t = window.setTimeout(() => {
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    }, 60);
    return () => window.clearTimeout(t);
  }, [highlightedTier, pricingState]);

  // Resume a paid plan chosen before sign-in: once signed in and the plan +
  // prices are loaded, open that tier's existing confirmation sheet exactly
  // once. The sheet only quotes; payment starts only if the user confirms.
  useEffect(() => {
    if (!resumeRequested || resumedRef.current) return;
    if (!isAuthenticated || isLoading || pricingState !== 'ready') return;
    resumedRef.current = true;
    clearPlanIntent();
    const next = new URLSearchParams(searchParams);
    next.delete('resume');
    setSearchParams(next, { replace: true });
    if (!queryPlan) return;
    const tier = TIERS.find((t) => t.key === queryPlan);
    if (!tier?.catalogKey) return;
    const rank = TIER_RANK[tier.key] ?? 0;
    if (rank <= (TIER_RANK[currentTier] ?? 0)) return;
    const months = billingPeriod === 'annual' ? 12 : 1;
    void handleUpgrade(tier.key, tier.catalogKey, tier.name, months);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeRequested, isAuthenticated, isLoading, pricingState, queryPlan, currentTier]);

  const handleUpgrade = async (
    tierKey: string,
    catalogKey: string,
    tierLabel: string,
    months: number,
  ) => {
    setPayingTier(tierKey);
    const env = getEnv();

    // Fetch a FRESH server quote at tap time — this is the price actually
    // charged, and the server validates the payment against it. If a live Pi
    // price can't be obtained we bail cleanly with a retry hint, never a hang.
    let quoteId: string;
    let quotedPi: number;
    let quoteIsEstimate = isEstimate;
    let quoteSource = source;
    try {
      const res = await billingApi.quote(catalogKey, env);
      quoteId = res.data.quote.id;
      quotedPi = Number(res.data.quote.quotedPiAmount); // Prisma Decimal → string
      quoteIsEstimate = Boolean(res.data.quote.isEstimate) || isEstimate;
      quoteSource = res.data.quote.source || source;
      if (!Number.isFinite(quotedPi) || quotedPi <= 0) {
        throw new Error('Invalid quote amount');
      }
    } catch {
      toastError('Pi pricing is briefly unavailable. You were not charged. Try again.');
      setPayingTier(null);
      return;
    }

    const multiplier = months === 12 ? ANNUAL_MULTIPLIER : 1;
    const amount = Math.round(quotedPi * multiplier * 1e7) / 1e7;
    setCheckout({
      tierKey,
      catalogKey,
      tierLabel,
      months,
      quoteId,
      amount,
      env,
      isEstimate: quoteIsEstimate,
      estimateNote: quoteIsEstimate
        ? `${estimateRateLabel(quoteSource)} — live Pi feed is not connected. Confirm the Pi amount before you send.`
        : undefined,
    });
    setPayingTier(null);
  };

  const confirmCheckout = async () => {
    if (!checkout) return;
    const { tierKey, catalogKey, tierLabel, months, quoteId, amount, env } = checkout;
    setPayingTier(tierKey);
    const periodLabel = months === 12 ? '1 year' : '1 month';

    try {
      const pipeg = await billingApi.checkout(quoteId, env);
      if (pipeg.data.provider === 'pipeg' && pipeg.data.checkoutUrl) {
        openExternal(pipeg.data.checkoutUrl);
        setPayingTier(null);
        return;
      }
    } catch {
      // PiPeg is optional. Fall through to the Pi Wallet checkout.
    }

    if (!window.Pi) {
      toastError('Open this app in Pi Browser to pay with Pi.');
      setPayingTier(null);
      return;
    }

    await window.Pi.authenticate(['username', 'payments'], () => undefined);
    window.Pi.createPayment(
      {
        amount,
        memo: `Cherri Hosting ${tierLabel} — ${periodLabel}`,
        metadata: { quoteId, catalogKey, plan: catalogKey, tier: tierKey, months, env },
      },
      {
        onReadyForServerApproval: async (paymentId) => {
          try {
            await subscriptionsApi.approvePayment(paymentId, env);
          } catch {
            toastError('We could not approve the payment. Please try again.');
            setPayingTier(null);
          }
        },
        onReadyForServerCompletion: async (paymentId, txid) => {
          try {
            await subscriptionsApi.completePayment(paymentId, txid, amount, env);
            const res = await subscriptionsApi.current();
            setSubData(res.data as SubscriptionData);
            await refreshUser?.();
            success(`Plan activated: ${tierLabel}`);
            setCheckout(null);
          } catch {
            toastError('Payment recorded but activation failed. Please open a support ticket from Account → Support.');
          } finally {
            setPayingTier(null);
          }
        },
        onCancel: () => {
          setPayingTier(null);
          setCheckout(null);
        },
        onError: (err) => {
          toastError(err.message ?? 'Payment failed');
          setPayingTier(null);
        },
      },
    );
  };

  const body = (
    <>
      {/* Account summary (signed in) */}
      {isAuthenticated && (
        <Card>
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-11 h-11 rounded-full bg-surface-800 border border-hairline text-ink-mut">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" />
              </svg>
            </span>
            <div className="min-w-0">
              <p className="text-ink font-semibold truncate">
                {user?.username ?? 'Your account'}
              </p>
              <div className="mt-0.5">
                <span className="inline-flex items-center gap-1 rounded-full border border-live/30 bg-live/10 px-2 py-0.5 text-xs font-medium text-live">
                  {TIER_LABELS[currentTier] ?? currentTier} · your plan
                </span>
              </div>
            </div>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => void signOut()}
              disabled={Boolean(isSigningOut)}
              aria-busy={Boolean(isSigningOut)}
            >
              {isSigningOut ? 'Signing out…' : 'Sign out'}
            </Button>
          </div>
          {signOutError && (
            <p className="mt-3 text-sm text-red-400" role="alert" data-signout-error>
              {signOutError}
            </p>
          )}
        </Card>
      )}

      <PageHeader
        title={isAuthenticated ? 'Plans' : 'Simple, Pi-powered pricing'}
        subtitle="Pay with Pi. No credit cards. Cancel anytime."
        className="animate-fade-in"
      />

      {isAuthenticated && isLoading && (
        <div className="space-y-3">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      )}

      {/* Billing period toggle — neutral styling so gold stays reserved for Pro */}
      <div className="space-y-3 animate-fade-in" style={{ animationDelay: '50ms' }}>
        <div className="flex items-center justify-center">
          <div className="inline-flex rounded-full border border-hairline bg-surface-900 p-1 shadow-sm">
            {(['monthly', 'annual'] as const).map((period) => (
              <button
                key={period}
                type="button"
                onClick={() => setBillingPeriod(period)}
                aria-pressed={billingPeriod === period}
                className={`min-h-[44px] rounded-full px-6 py-2 text-sm font-semibold transition-all duration-200 ${
                  billingPeriod === period
                    ? 'bg-surface-800 text-ink shadow-[0_1px_2px_rgba(0,0,0,0.4)]'
                    : 'text-ink-mut hover:text-ink hover:bg-surface-800/50'
                }`}
              >
                {period === 'monthly' ? 'Monthly' : 'Annual'}
              </button>
            ))}
          </div>
        </div>
        {billingPeriod === 'annual' && (
          <p className="text-center text-sm font-semibold text-live animate-fade-in">Two months free, billed yearly</p>
        )}
        {/* Live PegPay attribution + freshness pill (strictly Pi-only, zero dollar signs) */}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0FB5AE]/35 bg-[#0FB5AE]/10 px-3 py-1 text-xs font-medium text-[#0FB5AE]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#0FB5AE]" aria-hidden="true" />
            {pricingState === 'ready' ? estimateRateLabel(source) : 'Syncing PegPay rate'}
          </span>
          <span className="inline-flex items-center rounded-full border border-hairline bg-surface-900 px-3 py-1 text-xs text-ink-mut">
            Powered by PegPay · Non-custodial
          </span>
        </div>
        <p className="text-center text-xs text-ink-mut max-w-sm mx-auto leading-relaxed">
          All plans are quoted in Pi at the live PegPay rate and confirmed directly in your Pi Wallet.
        </p>
      </div>

      {pricingState === 'loading' && (
        <div className="space-y-3">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      )}

      {pricingState === 'error' && (
        <ErrorState
          title="Could not load plan prices"
          message="The PegPay pricing feed did not respond. Your account is safe — tap retry."
          onRetry={reloadPricing}
        />
      )}

      {/* Interactive Pi Plan Estimator */}
      <PiPlanEstimator
        billingPeriod={billingPeriod}
        livePi={livePi}
        isEstimate={isEstimate}
        onSelectTier={(tier) => {
          const el = document.getElementById(tierAnchorId(tier.key));
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }}
      />

      {/* Tier cards — single column, four tiers */}
      {pricingState === 'ready' && TIERS.length === 0 && (
        <div className="rounded-2xl border border-hairline bg-surface-900 px-4 py-6 text-center">
          <p className="text-ink font-semibold">No plans to show</p>
          <p className="mt-2 text-sm text-ink-mut">Refresh to load the current catalog.</p>
        </div>
      )}
      <div className="space-y-5 mt-4 animate-fade-in" style={{ animationDelay: '100ms' }}>
        {TIERS.map((tier) => {
          const isCurrentTier = currentTier === tier.key;
          const isPaidAndActive = isCurrentTier && tier.key !== 'FREE';
          const canUpgrade =
            (TIER_RANK[tier.key] ?? 0) > (TIER_RANK[currentTier] ?? 0);
          const isHighlighted = highlightedTier === tier.key;
          const highlightClass = isHighlighted
            ? ' ring-2 ring-[#0FB5AE] ring-offset-2 ring-offset-[#0F1117] shadow-[0_0_24px_-6px_rgba(15,181,174,0.55)]'
            : '';
          const selectedPill = isHighlighted ? (
            <span
              data-tier-selected={tierAnchorId(tier.key)}
              className="absolute -top-2.5 left-4 z-10 inline-flex items-center gap-1 rounded-full border border-[#0FB5AE]/50 bg-[#0F1117] px-2.5 py-0.5 text-[12px] font-semibold text-[#0FB5AE]"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#0FB5AE]" />
              Selected from overview
            </span>
          ) : null;

          const inner = (
            <TierCardContent
              tier={tier}
              billingPeriod={billingPeriod}
              livePi={livePi}
              pricingState={pricingState}
              isEstimate={isEstimate}
              isCurrentTier={isCurrentTier}
              isPaidAndActive={isPaidAndActive}
              isAuthenticated={isAuthenticated}
              canUpgrade={canUpgrade}
              payingTier={payingTier}
              onUpgrade={handleUpgrade}
            />
          );

          // Pro is the highlighted tier — the one sanctioned gold zone on this
          // screen (gold border + Most popular badge + gold CTA).
          if (tier.popular) {
            return (
              <div
                key={tier.key}
                id={tierAnchorId(tier.key)}
                data-tier-anchor={tierAnchorId(tier.key)}
                aria-current={isHighlighted ? 'true' : undefined}
                className={`relative scroll-mt-24 rounded-2xl bg-gold-gradient p-px shadow-gold transition-shadow${highlightClass}`}
              >
                {selectedPill}
                <span className="absolute -top-2 right-4 z-10 inline-flex items-center gap-1 rounded-full bg-gold px-2.5 py-0.5 text-[12px] font-bold uppercase tracking-wide text-surface-950">
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.56 5.82 22 7 14.14l-5-4.87 7.1-1.01z" />
                  </svg>
                  Most popular
                </span>
                <div className="bg-surface-900 rounded-[15px] p-5 flex flex-col gap-4">{inner}</div>
              </div>
            );
          }

          return (
            <div
              key={tier.key}
              id={tierAnchorId(tier.key)}
              data-tier-anchor={tierAnchorId(tier.key)}
              aria-current={isHighlighted ? 'true' : undefined}
              className={`relative scroll-mt-24 rounded-2xl transition-shadow${highlightClass}`}
            >
            {selectedPill}
            <Card
              className={`flex flex-col gap-4 ${isCurrentTier ? 'border-live/40' : ''}`}
            >
              {inner}
            </Card>
            </div>
          );
        })}
      </div>

      {/* Current plan banner */}
      {isAuthenticated && !isLoading && currentTier !== 'FREE' && (
        <Card className="border-live/30 text-center py-5">
          <p className="text-ink font-semibold">
            You're on {TIER_LABELS[currentTier] ?? currentTier}{' '}
            <span className="text-ink-mut font-normal">
              ({TIER_STORAGE_LABELS[currentTier] ?? ''} storage)
            </span>
          </p>
          {subData?.subscription && (
            <p className="text-ink-mut text-sm mt-1">
              Active until {new Date(subData.subscription.periodEnd).toLocaleDateString()}
            </p>
          )}
        </Card>
      )}

      {/* FAQ */}
      <div className="space-y-3 pt-2">
        <h2 className="text-base font-semibold text-ink font-display">FAQ</h2>
        {FAQ.map(({ q, a }) => (
          <Card key={q}>
            <p className="font-medium text-ink mb-1">{q}</p>
            <p className="text-ink-mut text-sm">{a}</p>
          </Card>
        ))}
      </div>

      {checkout && (
        <PaymentConfirmSheet
          details={{
            planName: checkout.tierLabel,
            periodLabel: checkout.months === 12 ? '1 year' : '1 month',
            planPi: checkout.amount,
            feePi: 0,
            totalPi: checkout.amount,
            estimateNote: checkout.estimateNote,
          }}
          busy={payingTier !== null}
          onCancel={() => setCheckout(null)}
          onConfirm={() => void confirmCheckout()}
        />
      )}
    </>
  );

  // Signed in → render inside the mobile shell as the Account tab.
  if (isAuthenticated) {
    return <AppShell title="Account">{body}</AppShell>;
  }

  // Public pricing page (pre-auth) → standalone mobile layout, no tab bar.
  return (
    <div className="min-h-[100dvh] bg-surface-950 overflow-x-hidden">
      <header className="safe-top bg-surface-950/90 backdrop-blur-md border-b border-hairline">
        <div className="h-14 px-4 flex items-center justify-between max-w-[430px] mx-auto w-full">
          <Link to="/" {...ariaCurrentProps(pathname, '/')} className="inline-flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display font-bold text-ink text-[15px] tracking-tight">
              Cherri Hosting
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <Link to="/pricing" {...ariaCurrentProps(pathname, '/pricing')} className="inline-flex min-h-[44px] items-center text-ink text-sm font-medium">
              Pricing
            </Link>
            <Link to="/support" {...ariaCurrentProps(pathname, '/support')} className="inline-flex min-h-[44px] items-center text-ink-mut hover:text-ink text-sm transition-colors">
              Support
            </Link>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[430px] px-4 pt-6 pb-8 space-y-6">
        {body}
      </main>
      <footer className="safe-bottom border-t border-hairline px-4 py-6 text-center text-ink-mut text-xs">
        <p>Powered by PegPay · Cloudflare Edge · Pi Network</p>
        <p className="mt-3 flex flex-wrap items-center justify-center gap-4">
          <Link to="/support" {...ariaCurrentProps(pathname, '/support')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">Support</Link>
          <Link to="/terms" {...ariaCurrentProps(pathname, '/terms')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">Terms</Link>
          <Link to="/privacy" {...ariaCurrentProps(pathname, '/privacy')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">Privacy</Link>
          <Link to="/refunds" {...ariaCurrentProps(pathname, '/refunds')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">Refunds</Link>
        </p>
      </footer>
    </div>
  );
}

// ─── Sub-component ────────────────────────────────────────────────────────────

interface TierCardContentProps {
  tier: TierDef;
  billingPeriod: 'monthly' | 'annual';
  livePi: Record<string, number> | null;
  pricingState: 'loading' | 'ready' | 'error';
  isEstimate: boolean;
  isCurrentTier: boolean;
  isPaidAndActive: boolean;
  isAuthenticated: boolean;
  canUpgrade: boolean;
  payingTier: string | null;
  onUpgrade: (key: string, catalogKey: string, label: string, months: number) => void;
}

function TierCardContent({
  tier,
  billingPeriod,
  livePi,
  pricingState,
  isEstimate,
  isCurrentTier,
  isPaidAndActive,
  isAuthenticated,
  canUpgrade,
  payingTier,
  onUpgrade,
}: TierCardContentProps) {
  const isAnnual = billingPeriod === 'annual';
  const isPaid = tier.usd > 0;
  const multiplier = isAnnual ? ANNUAL_MULTIPLIER : 1;
  const months = isAnnual ? 12 : 1;
  const periodSuffix = isAnnual ? '/yr' : '/mo';

  // Live Pi quote for this plan via PegPay (strictly Pi-only display, zero dollar signs).
  const monthlyPi = tier.catalogKey ? livePi?.[tier.catalogKey] : undefined;
  const piReady = pricingState === 'ready' && typeof monthlyPi === 'number';
  const piHeadline = resolvePlanPi(tier, livePi, multiplier);
  const monthlyDisplayPi = resolvePlanPi(tier, livePi, 1);

  return (
    <>
      <div>
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-mut">
          {tier.eyebrow}
        </p>
        <h2 className="text-lg font-bold text-ink font-display mt-0.5">{tier.name}</h2>

        {/* Price block — strictly Pi-only display, Powered by PegPay. */}
        <div className="mt-2">
          {!isPaid ? (
            <div className="flex items-baseline gap-2">
              <span className="text-4xl font-bold text-ink font-mono tracking-tight">0 Pi</span>
              <span className="text-sm font-medium text-[#0FB5AE]">Free Forever</span>
            </div>
          ) : (
            <div className="flex items-baseline gap-1.5">
              <span className="text-4xl font-bold text-ink font-mono tracking-tight">
                {formatPiPrice(piHeadline)}
              </span>
              <span className="text-xl font-mono text-ink">Pi</span>
              <span className="text-ink-mut text-sm ml-0.5">{periodSuffix}</span>
            </div>
          )}

          {isPaid && (
            <p className="text-ink-mut text-xs mt-1">
              Powered by PegPay · paid in Pi
              {isEstimate || !piReady ? ' · estimated' : ''}
            </p>
          )}
          {isPaid && isAnnual && (
            <p className="text-ink-mut text-xs mt-0.5">
              <span className="font-mono">{formatPiPrice(monthlyDisplayPi)} Pi</span>/mo equivalent · 2 months free
            </p>
          )}
        </div>

        <p className="text-ink-mut text-sm mt-2 leading-snug">{tier.headline}</p>
      </div>

      <div className="flex-1">
        <ul className="space-y-2.5">
          {tier.features.filter((f) => !f.soon).map((f) => (
            <li key={f.label} className="flex items-center gap-2 text-sm">
              <span className="shrink-0 text-live">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              </span>
              <span className="text-ink">{f.label}</span>
            </li>
          ))}
        </ul>
        {tier.features.some((f) => f.soon) && (
          <p className="mt-3 text-xs leading-relaxed text-ink-mut" data-plan-roadmap={tier.key}>
            <Link
              to="/support"
              className="inline-flex min-h-[44px] min-w-[44px] items-center font-semibold uppercase tracking-[0.12em] underline"
            >
              Roadmap
            </Link>
            {' · '}
            {tier.features.filter((f) => f.soon).map((f) => f.label).join(' · ')}
          </p>
        )}
      </div>

      {/* PegPay fee line — the same 0% message on every plan */}
      <div className="flex items-center gap-2 rounded-xl border border-hairline bg-surface-800/60 px-3.5 py-2.5" data-plan-fee={tier.key}>
        <span className="shrink-0 text-live">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <line x1="19" y1="5" x2="5" y2="19" />
            <circle cx="6.5" cy="6.5" r="2.5" />
            <circle cx="17.5" cy="17.5" r="2.5" />
          </svg>
        </span>
        <span className="text-xs text-ink">{tier.feeLine}</span>
      </div>

      {isAuthenticated ? (
        isCurrentTier ? (
          <Badge variant={tier.key === 'FREE' ? 'default' : 'success'} className="self-start">
            {isPaidAndActive ? 'Active plan' : 'Current plan'}
          </Badge>
        ) : canUpgrade && tier.catalogKey ? (
          <Button
            variant={tier.popular ? 'primary' : 'secondary'}
            className="w-full justify-center"
            onClick={() => onUpgrade(tier.key, tier.catalogKey!, tier.name, months)}
            isLoading={payingTier === tier.key}
            disabled={payingTier !== null && payingTier !== tier.key}
          >
            {tier.cta}
          </Button>
        ) : null
      ) : (
        <Button to={isPaid ? signInWithPlanLink(tier) : '/'}
            variant={tier.popular ? 'primary' : 'secondary'}
            className="w-full justify-center"
          >
            {!isPaid ? tier.cta : 'Sign in to upgrade'}
          </Button>
      )}
    </>
  );
}
