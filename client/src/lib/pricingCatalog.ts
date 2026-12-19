/**
 * Shared marketing catalog for the homepage and /pricing.
 * Dollar anchors match the server PLAN_CATALOG. Feature availability and Soon
 * badges must stay identical on both screens.
 */

export interface PlanFeature {
  label: string;
  /** Not yet shipped — rendered muted with a "Soon" chip. */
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
  feeLine: string;
  feeGreen?: boolean;
  cta: string;
  popular?: boolean;
}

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
    feeLine: 'Accept Pi payments — 5% fee',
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
    feeLine: 'Accept Pi payments — 3% fee, more in your pocket',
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
    feeLine: 'Accept Pi payments — 1.5% fee + paywall tools',
    cta: 'Upgrade with Pi',
    popular: true,
  },
  {
    key: 'TIER3',
    name: 'Business',
    eyebrow: 'Make money & scale',
    catalogKey: 'TIER4',
    usd: 350,
    headline: 'Team, API, lowest Pi fees, and a featured spot in the marketplace.',
    features: [
      { label: 'Unlimited projects' },
      { label: '50 GB storage' },
      { label: 'Unlimited Pi domains', soon: true },
      { label: 'Team members + RBAC roles', soon: true },
      { label: 'API access + CLI', soon: true },
      { label: 'Featured marketplace listing', soon: true },
    ],
    feeLine: 'Accept Pi payments — best rate, 0.5%',
    feeGreen: true,
    cta: 'Upgrade with Pi',
  },
];

export const PRICING_FAQ = [
  {
    q: 'What is Pi Network?',
    a: 'Pi Network is a digital currency project that lets you mine Pi on your phone. Visit minepi.com to learn more.',
  },
  {
    q: 'Why are prices shown in dollars but paid in Pi?',
    a: "Each plan is pegged to a fixed US-dollar value for stability, and charged in Pi at the live exchange rate when you pay. As Pi's value rises, the same plan costs fewer Pi.",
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
  if (source === 'preview') return 'Estimated preview rate';
  if (source === 'cached') return 'Estimated cached rate';
  return 'Estimated fallback rate';
}
