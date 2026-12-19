import { useCallback, useEffect, useState } from 'react';
import { billingApi, type PublicPricing } from '../lib/api';

export type PublicPricingState = 'loading' | 'ready' | 'error';

export function usePublicPricing() {
  const [pricing, setPricing] = useState<PublicPricing | null>(null);
  const [state, setState] = useState<PublicPricingState>('loading');

  const load = useCallback(() => {
    setState('loading');
    billingApi
      .pricing()
      .then((res) => {
        setPricing(res.data);
        setState('ready');
      })
      .catch(() => {
        setPricing(null);
        setState('error');
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const livePi: Record<string, number> = {};
  if (pricing) {
    for (const plan of pricing.plans) livePi[plan.key] = plan.quotedPiAmount;
  }

  return {
    pricing,
    livePi: pricing ? livePi : null,
    state,
    isEstimate: Boolean(pricing?.isEstimate),
    source: pricing?.source ?? null,
    reload: load,
  };
}
