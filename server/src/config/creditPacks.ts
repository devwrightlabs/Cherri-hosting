/**
 * Pi credit top-up pack catalog.
 *
 * Packs are priced in whole Pi. Credit grants and overage equivalents are
 * integers (micro-Pi, bytes, request counts). The 190 Pi pack is the featured
 * default. Clients may send a pack key only — price and credit amounts always
 * come from this catalog.
 */

export const MICRO_PI_PER_PI = 1_000_000n;
export const BYTES_PER_GB = 1024n * 1024n * 1024n;

/** 0.5 Pi per extra GB of bandwidth. */
export const BANDWIDTH_MICROP_I_PER_GB = 500_000n;
/** 25 microPi per extra compute request (25 Pi per million). */
export const COMPUTE_MICROP_I_PER_REQUEST = 25n;
/** 5 Pi per extra GB of storage. */
export const STORAGE_MICROP_I_PER_GB = 5_000_000n;

export type CreditPackKey = 'TOPUP_50' | 'TOPUP_190' | 'TOPUP_500';

export interface CreditPackGrants {
  bandwidthBytes: bigint;
  computeRequests: bigint;
  storageBytes: bigint;
}

export interface CreditPack {
  key: CreditPackKey;
  label: string;
  featured: boolean;
  pricePi: number;
  priceMicroPi: bigint;
  creditsMicroPi: bigint;
  grants: CreditPackGrants;
  summary: string;
}

function pack(
  key: CreditPackKey,
  label: string,
  pricePi: number,
  featured: boolean,
  grants: CreditPackGrants,
  summary: string,
): CreditPack {
  const creditsMicroPi = BigInt(pricePi) * MICRO_PI_PER_PI;
  return {
    key,
    label,
    featured,
    pricePi,
    priceMicroPi: creditsMicroPi,
    creditsMicroPi,
    grants,
    summary,
  };
}

export const FEATURED_PACK_KEY: CreditPackKey = 'TOPUP_190';

export const CREDIT_PACK_CATALOG: Record<CreditPackKey, CreditPack> = {
  TOPUP_50: pack(
    'TOPUP_50',
    'Starter 50 Pi',
    50,
    false,
    {
      bandwidthBytes: 100n * BYTES_PER_GB,
      computeRequests: 2_000_000n,
      storageBytes: 10n * BYTES_PER_GB,
    },
    'Adds 50 Pi of overage credit: up to 100 GB bandwidth, 2 million compute requests, or 10 GB storage.',
  ),
  TOPUP_190: pack(
    'TOPUP_190',
    '190 Pi Top-Up Pack',
    190,
    true,
    {
      bandwidthBytes: 380n * BYTES_PER_GB,
      computeRequests: 7_600_000n,
      storageBytes: 38n * BYTES_PER_GB,
    },
    'Adds 190 Pi of overage credit: up to 380 GB bandwidth, 7.6 million compute requests, or 38 GB storage.',
  ),
  TOPUP_500: pack(
    'TOPUP_500',
    'Scale 500 Pi',
    500,
    false,
    {
      bandwidthBytes: 1_000n * BYTES_PER_GB,
      computeRequests: 20_000_000n,
      storageBytes: 100n * BYTES_PER_GB,
    },
    'Adds 500 Pi of overage credit: up to 1,000 GB bandwidth, 20 million compute requests, or 100 GB storage.',
  ),
};

export const CREDIT_PACKS: readonly CreditPack[] = [
  CREDIT_PACK_CATALOG.TOPUP_50,
  CREDIT_PACK_CATALOG.TOPUP_190,
  CREDIT_PACK_CATALOG.TOPUP_500,
];

export function getCreditPack(key: string): CreditPack | null {
  return Object.prototype.hasOwnProperty.call(CREDIT_PACK_CATALOG, key)
    ? CREDIT_PACK_CATALOG[key as CreditPackKey]
    : null;
}

export function isCreditPackKey(key: string): key is CreditPackKey {
  return getCreditPack(key) !== null;
}

/**
 * Reject any client-supplied price or credit amount that does not match the
 * catalog exactly. Matching values are still ignored — the catalog wins.
 */
export function assertCatalogPrice(
  pack: CreditPack,
  client: { pricePi?: number; creditsMicroPi?: bigint },
): void {
  if (client.pricePi !== undefined && client.pricePi !== pack.pricePi) {
    throw new Error('Price does not match the catalog pack.');
  }
  if (client.creditsMicroPi !== undefined && client.creditsMicroPi !== pack.creditsMicroPi) {
    throw new Error('Credit amount does not match the catalog pack.');
  }
}

/** JSON-safe catalog row for API responses (bigints as decimal strings). */
export function serializeCreditPack(pack: CreditPack) {
  return {
    key: pack.key,
    label: pack.label,
    featured: pack.featured,
    pricePi: pack.pricePi,
    priceMicroPi: pack.priceMicroPi.toString(),
    creditsMicroPi: pack.creditsMicroPi.toString(),
    creditsPi: pack.pricePi,
    grants: {
      bandwidthBytes: pack.grants.bandwidthBytes.toString(),
      computeRequests: pack.grants.computeRequests.toString(),
      storageBytes: pack.grants.storageBytes.toString(),
    },
    summary: pack.summary,
  };
}
