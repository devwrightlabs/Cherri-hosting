/**
 * Dollar-anchored pricing catalog (WOODSTICK 3 Phase 5).
 *
 * This is the single customer-facing price list. Homepage, /pricing, docs,
 * and checkout all read these plan names, US-dollar anchors, and storage
 * limits. The Pi amount charged FLOATS off a live Pi/USD rate at quote time
 * (see ./piPricing + services/piPriceService) — never a fixed Pi sticker price.
 *
 * The whole-dollar price of every PAID plan has digits that sum to 8 — a
 * deliberate brand property ("the 8"); the digits-sum-8 unit test guards it.
 *
 * Legacy fixed Pi amounts in ./constants.ts are grandfather-only. They resolve
 * in-flight payments that have no quoteId. They are not displayed and are not
 * the price of a new purchase.
 */

export type PaidPlanKey = 'BUILDER' | 'PRO' | 'TIER4';
export type PlanKey = 'FREE' | PaidPlanKey;
export type EntitlementTier = 'FREE' | 'TIER1' | 'TIER2' | 'TIER3';

export interface PlanDef {
  key: PlanKey;
  /** Customer-facing plan name (Starter / Builder / Pro / Business). */
  label: string;
  /** Monthly price anchor in whole US dollars. */
  usd: number;
  /** Same monthly price in integer US cents (the quote/charge unit). */
  usdCents: number;
  /** Storage allowance shown on the homepage and /pricing. */
  storageLabel: string;
  /**
   * Entitlement tier stored on the user after a successful payment.
   * The $350 plan is keyed `TIER4` for historical reasons but grants TIER3
   * (50 GB, "Business") — Cherri's current top sold tier — not legacy 100 GB.
   */
  entitlementTier: EntitlementTier;
  /** One-line pitch under the price. */
  headline: string;
  /**
   * Shipped capabilities only. Do not list unreleased features here — the
   * pricing pages render this list as-is, with no "Soon" chips.
   */
  highlights: readonly string[];
  /** The highlighted plan on the homepage and /pricing. */
  popular?: boolean;
}

export const PLAN_CATALOG: Record<PlanKey, PlanDef> = {
  FREE: {
    key: 'FREE',
    label: 'Starter',
    usd: 0,
    usdCents: 0,
    storageLabel: '500 MB',
    entitlementTier: 'FREE',
    headline: 'Publish a static site on Cloudflare Edge. No charge.',
    highlights: ['500 MB storage', 'Cloudflare Edge previews', 'Pi sign-in', 'In-app support'],
  },
  BUILDER: {
    key: 'BUILDER',
    label: 'Builder',
    usd: 35,
    usdCents: 3500,
    storageLabel: '2 GB',
    entitlementTier: 'TIER1',
    headline: 'More storage for a site you keep online.',
    highlights: ['2 GB storage', 'Cloudflare Edge previews', 'Pi sign-in', 'In-app support'],
  },
  PRO: {
    key: 'PRO',
    label: 'Pro',
    usd: 143,
    usdCents: 14300,
    storageLabel: '10 GB',
    entitlementTier: 'TIER2',
    headline: 'Room for larger sites and bigger uploads.',
    highlights: ['10 GB storage', 'Cloudflare Edge previews', 'Pi sign-in', 'In-app support'],
    popular: true,
  },
  TIER4: {
    key: 'TIER4',
    label: 'Business',
    usd: 350,
    usdCents: 35000,
    storageLabel: '50 GB',
    entitlementTier: 'TIER3',
    headline: 'The largest storage allowance we sell.',
    highlights: ['50 GB storage', 'Cloudflare Edge previews', 'Pi sign-in', 'In-app support'],
  },
};

/** Display order on the homepage and /pricing. */
export const PUBLIC_PLAN_ORDER: readonly PlanKey[] = ['FREE', 'BUILDER', 'PRO', 'TIER4'];

export const PAID_PLAN_KEYS: readonly PaidPlanKey[] = ['BUILDER', 'PRO', 'TIER4'];

/**
 * Entitlement each PAID catalog plan grants. The dollar catalog is the source
 * of truth for PRICE; the granted entitlement stays on the existing TIERn
 * scale so enforcement is unchanged. Resolved from the plan definition above
 * so the mapping cannot drift from the names and prices we display.
 */
export const PLAN_ENTITLEMENT_TIER: Record<PaidPlanKey, 'TIER1' | 'TIER2' | 'TIER3'> = {
  BUILDER: PLAN_CATALOG.BUILDER.entitlementTier as 'TIER1',
  PRO: PLAN_CATALOG.PRO.entitlementTier as 'TIER2',
  TIER4: PLAN_CATALOG.TIER4.entitlementTier as 'TIER3',
};

/**
 * Shown wherever a price appears. Pi is not a second sticker price — the
 * checkout quote, built from these dollar anchors and a live rate, is the
 * amount charged.
 */
export const PI_BILLING_NOTE =
  'Prices are pegged to a US-dollar value and paid in Pi at the live exchange rate when you check out. The Pi amount in the payment prompt is the amount charged.';

/** Default dollar->Pi conversion buffer (~4%) covering exchange slippage. */
export const BILLING_BUFFER_BPS = 400;

/** Sum of the base-10 digits of a non-negative integer. */
export function digitsSum(n: number): number {
  let rest = Math.abs(Math.trunc(n));
  let sum = 0;
  while (rest > 0) {
    sum += rest % 10;
    rest = Math.floor(rest / 10);
  }
  return sum;
}

export function isPaidPlanKey(key: string): key is PaidPlanKey {
  return (PAID_PLAN_KEYS as readonly string[]).includes(key);
}

/** Return a plan by key, or null if the key isn't in the catalog. */
export function getPlan(key: string): PlanDef | null {
  return Object.prototype.hasOwnProperty.call(PLAN_CATALOG, key)
    ? PLAN_CATALOG[key as PlanKey]
    : null;
}

/** Customer-facing monthly price. Free stays the word "Free"; paid plans are `$N`. */
export function formatMonthlyUsd(usd: number): string {
  return usd === 0 ? 'Free' : `$${usd}`;
}
