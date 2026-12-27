import { PLAN_TIERS } from './pricingCatalog';

/**
 * Plan intent — carries the paid tier a signed-out visitor picked on /pricing
 * ("Sign in to upgrade") through the homepage "Sign in with Pi" step, then
 * resumes on /pricing with that tier highlighted and its existing checkout
 * confirmation sheet opened. Opening the sheet never charges: payment only
 * starts when the user taps the confirm CTA inside the sheet.
 */

const PLAN_INTENT_KEY = 'cherri_plan_intent';

export interface PlanIntentTier {
  key: string;
  name: string;
  catalogKey?: string;
  usd: number;
}

function slugify(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Validate a raw ?plan= value (or stored intent) against the known PAID tiers.
 * Accepts the display-name slug ('builder', 'pro', 'business'), the tier key
 * ('tier1'), and the PegPay catalog key ('builder', 'pro', 'tier4').
 * Returns the canonical tier key, or null for unknown / free / malformed input.
 */
export function normalizePlanParam(
  raw: string | null | undefined,
  tiers: readonly PlanIntentTier[] = PLAN_TIERS,
): string | null {
  if (typeof raw !== 'string') return null;
  let value = raw;
  try {
    value = decodeURIComponent(value);
  } catch {
    /* keep raw */
  }
  const slug = slugify(value).slice(0, 32);
  if (!slug) return null;
  for (const tier of tiers) {
    if (!(tier.usd > 0) || !tier.catalogKey) continue;
    if (slugify(tier.name) === slug) return tier.key;
    if (slugify(tier.key) === slug) return tier.key;
    if (slugify(tier.catalogKey) === slug) return tier.key;
  }
  return null;
}

/** URL slug for a tier key, e.g. 'TIER1' -> 'builder'. Null if not a paid tier. */
export function planSlugForKey(
  key: string | null | undefined,
  tiers: readonly PlanIntentTier[] = PLAN_TIERS,
): string | null {
  if (!key) return null;
  const tier = tiers.find((t) => t.key === key);
  if (!tier || !(tier.usd > 0) || !tier.catalogKey) return null;
  return slugify(tier.name);
}

/** Signed-out paid-plan CTA target on /pricing: homepage sign-in carrying the plan. */
export function signInWithPlanLink(tier: PlanIntentTier): string {
  const slug = tier.usd > 0 && tier.catalogKey ? slugify(tier.name) : null;
  return slug ? '/?plan=' + encodeURIComponent(slug) : '/';
}

/** Where to land after sign-in so /pricing highlights the tier and opens its checkout sheet. */
export function planResumePath(key: string): string | null {
  const slug = planSlugForKey(key);
  return slug ? '/pricing?plan=' + encodeURIComponent(slug) + '&resume=1' : null;
}

export function rememberPlanIntent(key: string): void {
  if (!planSlugForKey(key)) return;
  try {
    sessionStorage.setItem(PLAN_INTENT_KEY, key);
  } catch {
    /* Private mode can block sessionStorage; the ?plan= query still carries it. */
  }
}

export function peekPlanIntent(): string | null {
  try {
    return normalizePlanParam(sessionStorage.getItem(PLAN_INTENT_KEY));
  } catch {
    return null;
  }
}

export function clearPlanIntent(): void {
  try {
    sessionStorage.removeItem(PLAN_INTENT_KEY);
  } catch {
    /* ignore */
  }
}
