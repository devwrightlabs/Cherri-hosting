import { Router, Request, Response } from 'express';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';

export const pegpayRouter = Router();

const PEGPAY_DEFAULT_URL = 'https://pi-gateway-app.pages.dev';
const PEGPAY_FALLBACK_RATE = 0.5;
const PEGPAY_CACHE_TTL_MS = 15 * 60 * 1000;
const PEGPAY_TIMEOUT_MS = 4500;

const PLAN_CATALOG = [
  { key: 'FREE', label: 'Starter', usdCents: 0 },
  { key: 'BUILDER', label: 'Builder', usdCents: 3500 },
  { key: 'PRO', label: 'Pro', usdCents: 14300 },
  { key: 'TIER4', label: 'Business', usdCents: 35000 },
];

let cachedRate: { rate: number; observedAt: string; cachedAt: number } | null = null;

async function getPegPayRate(): Promise<{ rate: number; observedAt: string; source: 'pegpay-http' | 'fallback-cache'; isEstimate: boolean }> {
  const base = (process.env.PEGPAY_API_URL || PEGPAY_DEFAULT_URL).trim().replace(/\/+$/, '');
  try {
    const res = await fetch(base + '/v1/dashboard/price', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(PEGPAY_TIMEOUT_MS),
    });
    if (res.ok) {
      const body = (await res.json()) as Record<string, unknown>;
      const raw = body.piUsdRate ?? body.priceUsd ?? body.piUsd;
      const rate = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : NaN;
      if (Number.isFinite(rate) && rate > 0) {
        const observedAt = typeof body.observedAt === 'string' ? body.observedAt : new Date().toISOString();
        cachedRate = { rate, observedAt, cachedAt: Date.now() };
        return { rate, observedAt, source: 'pegpay-http', isEstimate: false };
      }
    }
  } catch {
    // Fall through to 15m cache / graceful fallback
  }
  if (cachedRate && Date.now() - cachedRate.cachedAt <= PEGPAY_CACHE_TTL_MS) {
    return { rate: cachedRate.rate, observedAt: cachedRate.observedAt, source: 'fallback-cache', isEstimate: true };
  }
  return {
    rate: cachedRate ? cachedRate.rate : PEGPAY_FALLBACK_RATE,
    observedAt: new Date().toISOString(),
    source: 'fallback-cache',
    isEstimate: true,
  };
}

function roundPi(v: number): number {
  return Math.round(v * 100) / 100;
}

pegpayRouter.get('/quote', async (req: Request, res: Response): Promise<void> => {
  const rawPlan = String(req.query.plan || 'PRO').toUpperCase();
  const months = Number(req.query.months || 1) === 12 ? 12 : 1;
  const plan = PLAN_CATALOG.find((x) => x.key === rawPlan);
  if (!plan) {
    res.status(404).json({ error: 'Unknown plan' });
    return;
  }
  const rateInfo = await getPegPayRate();
  const multiplier = months === 12 ? 10 : 1;
  const quotedPiAmount = plan.usdCents === 0 ? 0 : roundPi(((plan.usdCents * multiplier) / 100) / rateInfo.rate);
  res.json({
    plan: plan.key,
    label: plan.label,
    months,
    quotedPiAmount,
    piUsdRate: rateInfo.rate,
    source: rateInfo.source,
    isEstimate: rateInfo.isEstimate,
    observedAt: rateInfo.observedAt,
    attribution: 'Powered by PegPay',
    custody: 'non-custodial',
  });
});

pegpayRouter.post('/checkout', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const hasLiveKeys = Boolean(process.env.PI_API_KEY?.trim() || process.env.PEGPAY_API_KEY?.trim());
  if (!hasLiveKeys) {
    res.status(503).json({
      error: 'Live Pi billing rail is not configured in this environment. Nothing was charged.',
      code: 'BILLING_RAIL_UNAVAILABLE',
      attribution: 'Powered by PegPay',
      custody: 'non-custodial',
    });
    return;
  }
  const rawPlan = String(req.body?.plan || 'PRO').toUpperCase();
  const months = Number(req.body?.months || 1) === 12 ? 12 : 1;
  const plan = PLAN_CATALOG.find((x) => x.key === rawPlan && x.usdCents > 0);
  if (!plan) {
    res.status(400).json({ error: 'Valid paid plan is required' });
    return;
  }
  const rateInfo = await getPegPayRate();
  const multiplier = months === 12 ? 10 : 1;
  const quotedPiAmount = roundPi(((plan.usdCents * multiplier) / 100) / rateInfo.rate);
  res.json({
    orderId: 'pp-' + Math.random().toString(36).slice(2, 10),
    plan: plan.key,
    label: plan.label,
    months,
    quotedPiAmount,
    piUsdRate: rateInfo.rate,
    source: rateInfo.source,
    isEstimate: rateInfo.isEstimate,
    status: 'ready_for_pi_wallet',
    payerUid: req.user!.piUserId,
    attribution: 'Powered by PegPay',
    custody: 'non-custodial',
  });
});
