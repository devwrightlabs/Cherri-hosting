/**
 * /pricing#tier-<id> deep-link helpers (CTO queued upgrade).
 *
 * Landing plan cards link signed-out visitors to /pricing#tier-<slug>.
 * Pricing gives each tier card id="tier-<slug>" and highlights the card whose
 * slug (or alias) matches location.hash.
 *
 * Real tier keys in pricingCatalog.ts: FREE (Starter), TIER1 (Builder),
 * TIER2 (Pro), TIER3 (Business).
 */

export interface TierLike {
  key: string;
  name?: string;
}

/** Canonical anchor slug for a tier key, e.g. 'FREE' -> 'free'. */
export function tierAnchorSlug(key: string): string {
  return key.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** DOM id for a tier card, e.g. 'tier-free'. */
export function tierAnchorId(key: string): string {
  return 'tier-' + tierAnchorSlug(key);
}

/** Landing CTA target for a signed-out plan card. */
export function tierDeepLink(key: string): string {
  return '/pricing#' + tierAnchorId(key);
}

function slugifyName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Resolve a location.hash (e.g. '#tier-pro') to a tier key, or null.
 * Accepts the canonical key slug, the tier's display-name slug, and the
 * legacy 'plan-<KEY>' anchors used by the plan estimator.
 */
export function matchTierHash(hash: string | null | undefined, tiers: readonly TierLike[]): string | null {
  if (!hash) return null;
  let raw = hash.startsWith('#') ? hash.slice(1) : hash;
  try {
    raw = decodeURIComponent(raw);
  } catch {
    /* keep raw */
  }
  raw = raw.trim().toLowerCase();
  if (!raw) return null;
  const legacy = raw.startsWith('plan-') ? raw.slice(5) : null;
  const slug = raw.startsWith('tier-') ? raw.slice(5) : legacy;
  if (!slug) return null;
  for (const tier of tiers) {
    if (tierAnchorSlug(tier.key) === slug) return tier.key;
    if (tier.name && slugifyName(tier.name) === slug) return tier.key;
  }
  // Spec aliases that do not match a current key or name.
  if (slug === 'starter') {
    const free = tiers.find((t) => t.key === 'FREE');
    if (free) return free.key;
  }
  if (slug === 'studio') {
    const top = tiers.find((t) => t.key === 'TIER3');
    if (top) return top.key;
  }
  return null;
}
