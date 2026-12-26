/**
 * Shared marketing catalog for the homepage and /pricing.
 * Dollar anchors match the server PLAN_CATALOG for PegPay live Pi quoting.
 * User-facing UI always renders Pi-only pricing (zero dollar signs on screen).
 */

export interface PlanFeature {
  label: string;
  /** Not yet shipped — listed in a compact muted "Roadmap" note under the live features. */
  soon?: boolean;
}

export interface PlanTier {
  key: string;
  name: string;
  eyebrow: string;
  catalogKey?: string;
  usd: number;
  headline: string;
  features: PlanFeature[];
  /** PegPay fee message. Every plan uses the same 0% line so no card implies a Cherri payment cut. */
  feeLine: string;
  cta: string;
  popular?: boolean;
}

export const FALLBACK_PI_USD_RATE = 0.5;

export const PLAN_TIERS: PlanTier[] = [
  {
    key: 'FREE',
    name: 'Starter',
    eyebrow: 'Go live',
    usd: 0,
    headline: 'A real site on Cloudflare Edge — free, in seconds.',
    features: [
      { label: '1 project' },
      { label: 'Unlimited deployments' },
      { label: '500 MB storage' },
      { label: 'Cloudflare Edge previews' },
      { label: 'Community support' },
    ],
    feeLine: 'PegPay checkout — 0% fee, paid in Pi',
    cta: 'Sign in with Pi',
  },
  {
    key: 'TIER1',
    name: 'Builder',
    eyebrow: 'Make it yours',
    catalogKey: 'BUILDER',
    usd: 35,
    headline: 'Your own Pi domain, and your site stays online — guaranteed.',
    features: [
      { label: '3 projects' },
      { label: 'Unlimited deployments' },
      { label: '2 GB storage' },
      { label: '1 Pi domain', soon: true },
      { label: 'Optional IPFS pin' },
      { label: 'Priority support' },
    ],
    feeLine: 'PegPay checkout — 0% fee, paid in Pi',
    cta: 'Upgrade with Pi',
  },
  {
    key: 'TIER2',
    name: 'Pro',
    eyebrow: 'Make it permanent',
    catalogKey: 'PRO',
    usd: 143,
    headline: "Permanent storage, real analytics, faster — your work can't disappear.",
    features: [
      { label: 'Unlimited projects' },
      { label: '10 GB storage' },
      { label: '5 Pi domains', soon: true },
      { label: 'Filecoin permanence', soon: true },
      { label: 'Full analytics dashboard', soon: true },
      { label: 'Priority support' },
    ],
    feeLine: 'PegPay checkout — 0% fee, paid in Pi',
    cta: 'Upgrade with Pi',
    popular: true,
  },
  {
    key: 'TIER3',
    name: 'Business',
    eyebrow: 'Make money & scale',
    catalogKey: 'TIER4',
    usd: 350,
    headline: 'Team tools, API access, and a featured spot in the marketplace.',
    features: [
      { label: 'Unlimited projects' },
      { label: '50 GB storage' },
      { label: 'Unlimited Pi domains', soon: true },
      { label: 'Team members + RBAC roles', soon: true },
      { label: 'API access + CLI', soon: true },
      { label: 'Featured marketplace listing', soon: true },
    ],
    feeLine: 'PegPay checkout — 0% fee, paid in Pi',
    cta: 'Upgrade with Pi',
  },
];

export const PRICING_FAQ = [
  {
    q: 'What is Pi Network?',
    a: 'Pi Network is a digital currency project that lets you mine Pi on your phone. Visit minepi.com to learn more.',
  },
  {
    q: 'How are Pi prices calculated?',
    a: 'Every plan is quoted live in Pi through PegPay so your hosting value stays predictable as Pi moves. Payments are strictly non-custodial and confirmed directly in your Pi Wallet.',
  },
  {
    q: 'How does hosting work?',
    a: 'Cherri publishes your site to Cloudflare Edge with an instant preview and version history. Turn on the IPFS add-on only if you also want a content-addressed copy.',
  },
  {
    q: 'Can I use a custom domain?',
    a: "Pi Network's domain auction is closed and isn't accepting new registrations. If you already won a .pi domain before it closed, any paid tier lets you map it to your deployment. Everyone else gets a permanent Cherri-hosted link that works on its own — paste it straight into the Pi Developer Portal, no domain required.",
  },
  {
    q: 'What if I exceed my storage?',
    a: 'New deployments pause until you upgrade or free up space. Sites already published on Cloudflare Edge stay live. If you turned on the optional IPFS add-on, that content-addressed copy stays pinned too.',
  },
  {
    q: 'Can I upload entire project folders?',
    a: 'Yes. The deploy panel accepts full folder drag-and-drop or a ZIP archive. The directory structure is preserved on Cloudflare Edge. The optional IPFS add-on keeps the same folder layout.',
  },
];

export function estimateRateLabel(source: string | null | undefined): string {
  if (source === 'pegpay-service-binding' || source === 'pegpay-http') return 'Live PegPay rate';
  if (source === 'fallback-cache') return 'Estimated fallback rate';
  if (source === 'preview') return 'Estimated preview rate';
  if (source === 'cached') return 'Estimated cached rate';
  return 'Estimated fallback rate';
}

export function formatPiPrice(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '0';
  const rounded = Math.round(amount * 100) / 100;
  return rounded.toLocaleString(undefined, {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function resolvePlanPi(
  tier: PlanTier,
  livePi: Record<string, number> | null | undefined,
  multiplier = 1,
): number {
  if (tier.usd <= 0) return 0;
  const quoted = tier.catalogKey ? livePi?.[tier.catalogKey] : undefined;
  const base = typeof quoted === 'number' && Number.isFinite(quoted) && quoted > 0
    ? quoted
    : tier.usd / FALLBACK_PI_USD_RATE;
  return Math.round(base * multiplier * 100) / 100;
}
