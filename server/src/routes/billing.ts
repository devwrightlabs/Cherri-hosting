import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { logger } from '../utils/logger';
import { IntegrationUnavailableError } from '../utils/integrations';
import { normalizePiEnv } from '../utils/piEnv';
import {
  PAID_PLAN_KEYS,
  PLAN_CATALOG,
  BILLING_BUFFER_BPS,
} from '../utils/pricingCatalog';
import { computePiOwed } from '../utils/piPricing';
import { getDisplayPiUsdPrice } from '../services/piPriceService';
import { createQuote, UnknownPlanError } from '../services/quoteService';

export const billingRouter = Router();

/**
 * GET /api/billing/pricing — PUBLIC live display pricing (no auth, no persistence).
 *
 * Feeds the pre-auth pricing page so it can show each plan's Pi amount alongside
 * its dollar anchor, floating off the live Pi/USD rate. This is display-only: it
 * grants nothing and binds nothing. When the live feed is unreachable or the
 * process is in preview/sandbox mode, it still returns HTTP 200 with a
 * deterministic or cached Pi rate flagged `isEstimate: true` so the UI can
 * label the figure instead of hanging on "Pi price updating".
 *
 * Registered BEFORE piAuthMiddleware so it stays reachable without a Pi session;
 * every route declared after the `billingRouter.use(piAuthMiddleware)` line below
 * still requires authentication.
 */
billingRouter.get('/pricing', async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { piUsd, observedAt, source, isEstimate } = await getDisplayPiUsdPrice();
    const plans = PAID_PLAN_KEYS.map((key) => {
      const def = PLAN_CATALOG[key];
      return {
        key,
        label: def.label,
        usdCents: def.usdCents,
        quotedPiAmount: computePiOwed({
          usdCents: def.usdCents,
          piUsd,
          bufferBps: BILLING_BUFFER_BPS,
        }),
      };
    });
    res.json({
      currency: 'USD',
      bufferBps: BILLING_BUFFER_BPS,
      piUsd,
      source,
      observedAt,
      isEstimate,
      plans,
    });
  } catch (err) {
    logger.error('Failed to build public pricing', { error: err });
    res.status(500).json({ error: 'Failed to build pricing' });
  }
});

billingRouter.use(piAuthMiddleware);

/**
 * GET /api/billing/catalog — the dollar pricing catalog (display only).
 */
billingRouter.get('/catalog', (_req: AuthenticatedRequest, res: Response): void => {
  res.json({ currency: 'USD', plans: Object.values(PLAN_CATALOG) });
});

/**
 * POST /api/billing/quote — create a short-lived dollar-pegged Pi quote.
 *
 * When the live Pi/USD feed is unavailable, quotes use the same flagged
 * fallback rate as GET /pricing so preview checkout can still open. This
 * endpoint ONLY produces a priced offer — it does not approve, complete, or
 * grant any entitlement.
 */
billingRouter.post('/quote', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const schema = z.object({
    plan: z.enum(PAID_PLAN_KEYS as unknown as [string, ...string[]]),
    env: z.enum(['testnet', 'mainnet']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'A valid paid plan is required.' });
    return;
  }
  try {
    const env = normalizePiEnv(parsed.data.env);
    const quote = await createQuote({ userId: req.user!.id, plan: parsed.data.plan, env });
    res.json({
      quote: {
        id: quote.id,
        plan: quote.plan,
        dollarCents: quote.dollarCents,
        overageCents: quote.overageCents,
        piUsdRate: quote.piUsdRate,
        quotedPiAmount: quote.quotedPiAmount,
        source: quote.source,
        isEstimate: quote.source === 'fallback' || quote.source === 'preview' || quote.source === 'cached',
        env: quote.env,
        expiresAt: quote.expiresAt,
      },
    });
  } catch (err) {
    if (err instanceof IntegrationUnavailableError) {
      res.status(503).json({ error: err.message, integration: err.integration });
      return;
    }
    if (err instanceof UnknownPlanError) {
      res.status(400).json({ error: err.message });
      return;
    }
    logger.error('Failed to create billing quote', { error: err });
    res.status(500).json({ error: 'Failed to create billing quote' });
  }
});
