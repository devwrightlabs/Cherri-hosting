import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useEffect } from 'react';
import { usePiAuth } from '../hooks/usePiAuth';
import { usePublicPricing } from '../hooks/usePublicPricing';
import { consumeAuthRedirect } from '../lib/authRedirect';
import PiBrowserSignInNotice from '../components/pi/PiBrowserSignInNotice';
import {
  clearPlanIntent,
  normalizePlanParam,
  peekPlanIntent,
  planResumePath,
  rememberPlanIntent,
} from '../lib/planIntent';
import LogoMark from '../components/ui/LogoMark';
import Button from '../components/ui/Button';
import Skeleton from '../components/ui/Skeleton';
import ErrorState from '../components/ui/ErrorState';
import { PLAN_TIERS, estimateRateLabel, formatPiPrice, resolvePlanPi, type PlanTier } from '../lib/pricingCatalog';
import { ariaCurrentProps } from '../lib/navCurrent';
import { tierDeepLink } from '../lib/pricingTierHash';

const valueRows = [
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="11" width="18" height="11" rx="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
    title: 'Cloudflare Edge',
    description: 'Every deploy publishes to Cloudflare Edge with an instant preview and rollback.',
  },
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M9 8h6M10 8v8M14 8v8" />
      </svg>
    ),
    title: 'Pi-native payments',
    description: 'Pay with Pi from your wallet. No credit cards, no server setup, no lock-in.',
  },
  {
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5 10 17l9-10" />
      </svg>
    ),
    title: 'One-tap deploy',
    description: 'Drop a folder or ZIP. Cherri uploads it and gives you a live preview URL.',
  },
];

const features = [
  { title: 'Deploy to Cloudflare', description: 'Drag a folder or ZIP. Cherri publishes it to Cloudflare Edge.' },
  { title: 'Instant previews', description: 'Every successful deploy gets a live preview URL and version history.' },
  { title: 'Pi payments', description: 'Pay with Pi cryptocurrency — no credit cards, no server setup.' },
  { title: 'Pi auth', description: 'Sign in with your Pi Network identity, one account across the ecosystem.' },
  { title: 'Live dashboard', description: 'Track deployments, storage and plan from a mobile-native dashboard.' },
  { title: 'Optional IPFS pin', description: 'Turn on the IPFS add-on only if you also want a content-addressed copy.' },
];

export default function Landing() {
  const { isAuthenticated, isLoading, error, notice, needsPiBrowser, signIn } = usePiAuth();
  const { livePi, state, isEstimate, source, reload } = usePublicPricing();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Carry a paid plan chosen on /pricing ("Sign in to upgrade" -> /?plan=builder).
  // Unknown or free values are ignored. Stored so it survives the Pi sign-in.
  useEffect(() => {
    const chosen = normalizePlanParam(searchParams.get('plan'));
    if (chosen) rememberPlanIntent(chosen);
  }, [searchParams]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const chosen = normalizePlanParam(searchParams.get('plan')) ?? peekPlanIntent();
    const resume = chosen ? planResumePath(chosen) : null;
    if (resume) {
      // Return to /pricing with the tier highlighted; Pricing opens that tier's
      // existing confirmation sheet (never charges by itself).
      clearPlanIntent();
      navigate(resume, { replace: true });
      return;
    }
    const next = consumeAuthRedirect(searchParams.get('redirect'));
    if (next && next !== '/') navigate(next, { replace: true });
  }, [isAuthenticated, navigate, searchParams]);

  const { pathname } = useLocation();

  return (
    <div className="min-h-[100dvh] bg-dark-gradient overflow-x-hidden">
      {/* Nav */}
      <header className="safe-top sticky top-0 z-50 bg-surface-950/85 backdrop-blur-md border-b border-hairline">
        <div className="mx-auto flex h-14 w-full max-w-[430px] items-center justify-between px-4">
          <Link to="/" {...ariaCurrentProps(pathname, '/')} className="inline-flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display font-bold text-ink text-[15px] tracking-tight">
              Cherri Hosting
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <Link to="/pricing" {...ariaCurrentProps(pathname, '/pricing')} className="inline-flex min-h-[44px] items-center text-ink-mut hover:text-ink text-sm transition-colors">
              Pricing
            </Link>
            <Link to="/support" {...ariaCurrentProps(pathname, '/support')} className="inline-flex min-h-[44px] items-center text-ink-mut hover:text-ink text-sm transition-colors">
              Support
            </Link>
            {isAuthenticated && (
              <Button to="/dashboard" size="sm">Dashboard</Button>
            )}
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[430px] min-w-0 px-4">
        {/* Hero */}
        <section className="pt-12 pb-10 text-center animate-fade-in">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-gold/10 border border-gold/20 text-gold text-xs mb-6">
            <span className="w-1.5 h-1.5 rounded-full bg-live animate-pulse-slow" />
            Cloudflare Edge hosting for Pi apps
          </div>

          <h1 className="text-4xl sm:text-5xl font-bold text-ink font-display leading-tight tracking-tight">
            Deploy to{' '}
            <span className="gold-text">Cloudflare Edge</span>
          </h1>

          <p className="text-ink-mut text-base mt-5 max-w-md mx-auto leading-relaxed">
            Upload your static site and get a live preview in seconds. Pay with Pi.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
            {isAuthenticated ? (
              <Button to="/deploy" size="lg" className="w-full justify-center whitespace-nowrap sm:w-auto sm:flex-1">
                  Deploy to Cloudflare
                </Button>
            ) : (
              <Button
                size="lg"
                className="w-full justify-center whitespace-nowrap sm:w-auto sm:flex-1"
                onClick={signIn}
                isLoading={isLoading}
              >
                Sign in with Pi
              </Button>
            )}
            <Link to="/pricing" className="inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap px-2 text-sm text-ink-mut underline">
              View pricing
            </Link>
          </div>

          {!isAuthenticated && (
            <PiBrowserSignInNotice notice={notice} needsPiBrowser={needsPiBrowser} error={error} />
          )}

          <p className="mt-6 text-ink-mut text-xs">
            Built for Pi Browser · Cloudflare Edge · Pi Network
          </p>
        </section>

        {/* Value rows */}
        <section className="py-8 space-y-3">
          {valueRows.map((row) => (
            <div
              key={row.title}
              className="flex items-start gap-3 rounded-2xl bg-surface-900 border border-hairline p-4"
            >
              <span className="flex items-center justify-center w-10 h-10 rounded-xl bg-surface-800 border border-hairline text-gold shrink-0">
                {row.icon}
              </span>
              <div>
                <h2 className="font-semibold text-ink text-sm">{row.title}</h2>
                <p className="text-ink-mut text-sm mt-0.5">{row.description}</p>
              </div>
            </div>
          ))}
        </section>

        {/* Features */}
        <section className="py-8">
          <h2 className="text-xl font-bold text-ink font-display text-center mb-6">
            Everything you need to ship
          </h2>
          <div className="space-y-3">
            {features.map((f) => (
              <div
                key={f.title}
                className="rounded-2xl bg-surface-900 border border-hairline p-4"
              >
                <h3 className="font-semibold text-ink text-sm mb-1">{f.title}</h3>
                <p className="text-ink-mut text-sm leading-relaxed">{f.description}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Pricing preview */}
        <section className="py-8">
          <h2 className="text-xl font-bold text-ink font-display text-center mb-1">
            Simple pricing
          </h2>
          <p className="text-ink-mut text-sm text-center mb-2">
            Four Pi-native hosting plans, quoted live via PegPay. Cancel anytime.
          </p>
          <p className="text-ink-mut text-xs text-center mb-6">
            Powered by PegPay · {state === 'ready' ? estimateRateLabel(source) : 'Loading Pi rate'}
          </p>

          {state === 'loading' && (
            <div className="space-y-4">
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          )}

          {state === 'error' && (
            <ErrorState
              title="Could not load plan prices"
              message="The PegPay pricing feed did not respond. Your data is safe — try again."
              onRetry={reload}
            />
          )}

          {state === 'ready' && PLAN_TIERS.length === 0 && (
            <div className="rounded-2xl border border-hairline bg-surface-900 px-4 py-6 text-center">
              <p className="text-ink font-semibold">No plans to show</p>
              <p className="mt-2 text-sm text-ink-mut">Open the pricing page for the current catalog.</p>
              <Link to="/pricing" className="mt-4 inline-flex min-h-[44px] items-center text-sm text-gold underline">
                View pricing
              </Link>
            </div>
          )}

          {state === 'ready' && PLAN_TIERS.length > 0 && (
            <div className="space-y-4">
              {PLAN_TIERS.map((tier) =>
                tier.popular ? (
                  <div key={tier.key} className="bg-gold-gradient p-px rounded-2xl shadow-gold-sm">
                    <div className="bg-surface-900 rounded-[15px] p-5">
                      <TierContent
                        tier={tier}
                        monthlyPi={tier.catalogKey ? livePi?.[tier.catalogKey] : undefined}
                        isEstimate={isEstimate}
                        isAuthenticated={isAuthenticated}
                      />
                    </div>
                  </div>
                ) : (
                  <div key={tier.key} className="rounded-2xl bg-surface-900 border border-hairline p-5">
                    <TierContent
                      tier={tier}
                      monthlyPi={tier.catalogKey ? livePi?.[tier.catalogKey] : undefined}
                      isEstimate={isEstimate}
                      isAuthenticated={isAuthenticated}
                    />
                  </div>
                ),
              )}
            </div>
          )}

          <Link to="/pricing" className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center text-gold text-sm hover:underline">
            See all plans →
          </Link>
        </section>
      </main>

      {/* Footer */}
      <footer className="safe-bottom border-t border-hairline px-4 py-6 text-center text-ink-mut text-xs">
        <p>© {new Date().getFullYear()} Cherri Hosting · Cloudflare Edge · Pi Network</p>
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

function TierContent({
  tier,
  monthlyPi,
  isEstimate,
  isAuthenticated,
}: {
  tier: PlanTier;
  monthlyPi?: number;
  isEstimate: boolean;
  isAuthenticated: boolean;
}) {
  const isPaid = tier.usd > 0;
  const piReady = typeof monthlyPi === 'number' && Number.isFinite(monthlyPi);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-mut">
          {tier.eyebrow}
        </p>
        <h3 className="text-lg font-bold text-ink font-display mt-0.5">{tier.name}</h3>
        <div className="mt-1">
          {!isPaid ? (
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold text-ink font-mono">0 Pi</span>
              <span className="text-sm text-[#0FB5AE] font-medium">Free Forever</span>
            </div>
          ) : (
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-bold text-ink font-mono">
                {formatPiPrice(piReady ? (monthlyPi as number) : resolvePlanPi(tier, null, 1))}
              </span>
              <span className="text-ink font-mono">Pi</span>
              <span className="text-ink-mut text-sm">/ mo</span>
            </div>
          )}
          {isPaid && (
            <p className="text-ink-mut text-xs mt-1">
              Powered by PegPay · paid in Pi{isEstimate || !piReady ? ' · estimated' : ''}
            </p>
          )}
        </div>
      </div>
      <div>
        <ul className="space-y-2">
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
      {isAuthenticated ? (
        <Button to="/dashboard" variant={tier.popular ? 'primary' : 'secondary'} className="w-full justify-center">
            Go to dashboard
          </Button>
      ) : (
        <Button
          to={tierDeepLink(tier.key)}
          variant={tier.popular ? 'primary' : 'secondary'}
          className="w-full justify-center"
        >
          Explore plans
        </Button>
      )}
    </div>
  );
}
