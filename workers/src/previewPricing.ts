/**
 * Preview/sandbox display pricing for the Worker API adapter.
 * Always flagged as an estimate so checkout UIs never hang on a missing feed.
 */

const FALLBACK_PI_USD = 0.5;
const BUFFER_BPS = 400;
const PI_SCALE = 10_000_000;

const PAID_PLANS = [
  { key: 'BUILDER', label: 'Builder', usdCents: 3500 },
  { key: 'PRO', label: 'Pro', usdCents: 14300 },
  { key: 'TIER4', label: 'Tier 4', usdCents: 35000 },
] as const;

function computePiOwed(usdCents: number, piUsd: number): number {
  if (usdCents === 0) return 0;
  const numerator = usdCents * (10000 + BUFFER_BPS) * 10;
  return Math.ceil(numerator / piUsd) / PI_SCALE;
}

export function previewPricingPayload() {
  const piUsd = FALLBACK_PI_USD;
  return {
    currency: 'USD',
    bufferBps: BUFFER_BPS,
    piUsd,
    source: 'preview',
    observedAt: new Date().toISOString(),
    isEstimate: true,
    plans: PAID_PLANS.map((plan) => ({
      key: plan.key,
      label: plan.label,
      usdCents: plan.usdCents,
      quotedPiAmount: computePiOwed(plan.usdCents, piUsd),
    })),
  };
}
