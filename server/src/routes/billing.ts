import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { logger } from '../utils/logger';
import { IntegrationUnavailableError } from '../utils/integrations';
import { normalizePiEnv } from '../utils/piEnv';
import { mainnetBlockedFor } from '../utils/piMainnet';
import {
  PAID_PLAN_KEYS,
  PLAN_CATALOG,
  BILLING_BUFFER_BPS,
} from '../utils/pricingCatalog';
import { computePiOwed } from '../utils/piPricing';
import { getDisplayPiUsdPrice } from '../services/piPriceService';
import { createQuote, UnknownPlanError } from '../services/quoteService';
import {
  listSerializedCreditPacks,
  bindTopUpPayment,
  applyVerifiedCreditTopUp,
  paymentAmountToMicroPi,
  CreditTopUpError,
} from '../services/billing/usageMetering';
import { getCreditPack } from '../config/creditPacks';
import {
  getPayment,
  approvePayment,
  completePayment,
  verifyPayment,
} from '../services/piPaymentService';
import { prisma } from '../utils/prismaClient';
import { createPiPegCheckout, isPiPegConfigured } from '../services/billing/pipegAdapter';
import { parseRefundReason, requestRefund } from '../services/refundRequestService';
import {
  SupportTicketLimitError,
  SupportTicketValidationError,
} from '../services/supportTicketService';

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
 * POST /api/billing/refund-requests — open an in-app refund review.
 *
 * Does not move Pi and does not change the plan. Cancellation is
 * POST /api/subscriptions/cancel. The signed-in user can follow the ticket
 * from Support.
 */
billingRouter.post('/refund-requests', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  let reason: string;
  try {
    reason = parseRefundReason((req.body as { reason?: unknown } | undefined)?.reason);
  } catch (err) {
    if (err instanceof SupportTicketValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    throw err;
  }
  try {
    const { ticket } = await requestRefund(req.user!.id, reason);
    res.status(201).json({
      ticket: { id: ticket.id, subject: ticket.subject, status: ticket.status },
    });
  } catch (err) {
    if (err instanceof SupportTicketValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof SupportTicketLimitError) {
      res.status(429).json({ error: err.message });
      return;
    }
    logger.error('Failed to open refund request', { error: err });
    res.status(500).json({ error: 'Failed to open refund request' });
  }
});

/**
 * GET /api/billing/credit-packs — Pi credit top-up catalog (190 Pi featured).
 */
billingRouter.get('/credit-packs', (_req: AuthenticatedRequest, res: Response): void => {
  res.json({ packs: listSerializedCreditPacks() });
});

/**
 * POST /api/billing/credits/payments/approve
 * Bind a Pi payment to a server-created top-up intent and approve it.
 * Amount is verified against the catalog pack stored on the intent.
 */
billingRouter.post(
  '/credits/payments/approve',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const schema = z.object({
      paymentId: z.string().min(1),
      env: z.enum(['testnet', 'mainnet']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'paymentId is required' });
      return;
    }
    try {
      const env = normalizePiEnv(parsed.data.env);
      const payment = await getPayment(parsed.data.paymentId, env);
      if (payment.user_uid !== req.user!.piUserId) {
        res.status(403).json({ error: 'This payment belongs to a different account.' });
        return;
      }
      const intentId = typeof payment.metadata?.topUpIntentId === 'string' ? payment.metadata.topUpIntentId : null;
      if (!intentId) {
        res.status(400).json({ error: 'Payment is not a credit top-up.' });
        return;
      }
      const intent = await prisma.creditTopUpIntent.findUnique({ where: { id: intentId } });
      if (!intent || intent.userId !== req.user!.id) {
        res.status(404).json({ error: 'Top-up intent not found.' });
        return;
      }
      if (intent.env !== env) {
        res.status(400).json({ error: 'Payment environment does not match this top-up.' });
        return;
      }
      if (intent.status !== 'PENDING') {
        res.status(409).json({ error: 'This top-up is no longer payable.' });
        return;
      }
      if (intent.expiresAt.getTime() <= Date.now()) {
        await prisma.creditTopUpIntent.update({
          where: { id: intent.id },
          data: { status: 'EXPIRED' },
        });
        res.status(400).json({ error: 'This top-up expired. Start a new one.' });
        return;
      }
      const pack = getCreditPack(intent.packKey);
      if (!pack) {
        res.status(400).json({ error: 'Unknown credit pack.' });
        return;
      }
      const paidMicroPi = paymentAmountToMicroPi(payment.amount);
      if (paidMicroPi !== pack.priceMicroPi) {
        res.status(400).json({ error: 'Payment amount does not match the catalog pack price.' });
        return;
      }
      await bindTopUpPayment(intent.id, req.user!.id, parsed.data.paymentId);
      if (!payment.status.developer_approved) {
        await approvePayment(parsed.data.paymentId, env);
      }
      res.json({ success: true, intentId: intent.id, pricePi: pack.pricePi });
    } catch (err) {
      if (err instanceof IntegrationUnavailableError) {
        res.status(503).json({ error: err.message, integration: err.integration });
        return;
      }
      if (err instanceof CreditTopUpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to approve credit top-up payment', { error: err });
      res.status(500).json({ error: 'Failed to approve credit top-up payment' });
    }
  },
);

/**
 * POST /api/billing/credits/payments/complete
 * Complete a Pi payment and credit the project from the catalog pack.
 * Idempotent on txid. Client-supplied amounts are ignored.
 */
billingRouter.post(
  '/credits/payments/complete',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const schema = z.object({
      paymentId: z.string().min(1),
      txid: z.string().min(1),
      env: z.enum(['testnet', 'mainnet']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'paymentId and txid are required' });
      return;
    }
    try {
      const env = normalizePiEnv(parsed.data.env);
      const existing = await prisma.creditTopUpIntent.findUnique({
        where: { txid: parsed.data.txid },
      });
      if (existing) {
        if (existing.userId !== req.user!.id) {
          res.status(403).json({ error: 'This payment belongs to a different account.' });
          return;
        }
        const cap = await prisma.projectSpendCap.findUnique({
          where: { projectId: existing.projectId },
        });
        const balance = existing.env === 'mainnet' ? cap?.creditBalancePi : cap?.creditBalanceTestnetPi;
        res.json({
          success: true,
          credited: false,
          creditBalanceMicroPi: (balance ?? 0n).toString(),
        });
        return;
      }

      const pre = await getPayment(parsed.data.paymentId, env);
      if (pre.user_uid !== req.user!.piUserId) {
        res.status(403).json({ error: 'This payment belongs to a different account.' });
        return;
      }
      const intentId = typeof pre.metadata?.topUpIntentId === 'string' ? pre.metadata.topUpIntentId : null;
      if (!intentId) {
        res.status(400).json({ error: 'Payment is not a credit top-up.' });
        return;
      }
      const intent = await prisma.creditTopUpIntent.findUnique({ where: { id: intentId } });
      if (!intent || intent.userId !== req.user!.id) {
        res.status(404).json({ error: 'Top-up intent not found.' });
        return;
      }
      if (intent.env !== env) {
        res.status(400).json({ error: 'Payment environment does not match this top-up.' });
        return;
      }
      if (intent.status !== 'PENDING' && intent.status !== 'PAID') {
        res.status(409).json({ error: 'This top-up is no longer payable.' });
        return;
      }
      if (
        intent.status === 'PENDING' &&
        intent.expiresAt.getTime() <= Date.now() &&
        !pre.status.developer_approved
      ) {
        await prisma.creditTopUpIntent.update({
          where: { id: intent.id },
          data: { status: 'EXPIRED' },
        });
        res.status(400).json({ error: 'This top-up expired. Start a new one.' });
        return;
      }
      const pack = getCreditPack(intent.packKey);
      if (!pack) {
        res.status(400).json({ error: 'Unknown credit pack.' });
        return;
      }
      if (paymentAmountToMicroPi(pre.amount) !== pack.priceMicroPi) {
        res.status(400).json({ error: 'Payment amount does not match the catalog pack price.' });
        return;
      }

      const completed = await completePayment(parsed.data.paymentId, parsed.data.txid, env);
      const verified = await verifyPayment(parsed.data.paymentId, env);
      if (!verified) {
        res.status(400).json({ error: 'Payment could not be verified on-chain' });
        return;
      }
      if (completed.user_uid !== req.user!.piUserId) {
        res.status(403).json({ error: 'This payment belongs to a different account.' });
        return;
      }
      const paidMicroPi = paymentAmountToMicroPi(completed.amount);
      const result = await applyVerifiedCreditTopUp({
        intentId: intent.id,
        userId: req.user!.id,
        payerPiUserId: req.user!.piUserId,
        paidMicroPi,
        paymentId: parsed.data.paymentId,
        txid: parsed.data.txid,
        ignoreExpiry: true,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      if (err instanceof IntegrationUnavailableError) {
        res.status(503).json({ error: err.message, integration: err.integration });
        return;
      }
      if (err instanceof CreditTopUpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to complete credit top-up payment', { error: err });
      res.status(500).json({ error: 'Failed to complete credit top-up payment' });
    }
  },
);

/**
 * GET /api/billing/catalog — the dollar pricing catalog (display only).
 */
billingRouter.get('/catalog', (_req: AuthenticatedRequest, res: Response): void => {
  res.json({ currency: 'USD', plans: Object.values(PLAN_CATALOG) });
});

/**
 * GET /api/billing/checkout-provider — which checkout path is active.
 * PiPeg is used only when both PIPEG_API_URL and PIPEG_API_KEY are set.
 */
billingRouter.get('/checkout-provider', (_req: AuthenticatedRequest, res: Response): void => {
  const pipeg = isPiPegConfigured();
  res.json({
    provider: pipeg ? 'pipeg' : 'pi-wallet',
    fallback: !pipeg,
  });
});

/**
 * POST /api/billing/checkout — start PiPeg checkout for an existing quote,
 * or return the Pi Wallet fallback when PiPeg is not configured.
 */
billingRouter.post('/checkout', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const schema = z.object({
    quoteId: z.string().min(1),
    env: z.enum(['testnet', 'mainnet']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'quoteId is required' });
    return;
  }

  if (!isPiPegConfigured()) {
    res.json({
      provider: 'pi-wallet',
      fallback: true,
    });
    return;
  }

  try {
    const quote = await prisma.paymentQuote.findUnique({ where: { id: parsed.data.quoteId } });
    if (!quote || quote.userId !== req.user!.id) {
      res.status(404).json({ error: 'Quote not found' });
      return;
    }
    const env = normalizePiEnv(parsed.data.env ?? quote.env);
    const session = await createPiPegCheckout({
      quoteId: quote.id,
      plan: quote.plan,
      amountPi: quote.quotedPiAmount.toString(),
      env,
      userId: req.user!.id,
    });
    res.json(session);
  } catch (err) {
    logger.error('Failed to start PiPeg checkout', { error: err });
    res.status(502).json({ error: 'PiPeg checkout is unavailable. Use Pi Wallet instead.', fallback: true, provider: 'pi-wallet' });
  }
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
    const blocked = mainnetBlockedFor(env);
    if (blocked) {
      res.status(503).json({
        error: `Mainnet payments are not enabled. ${blocked.blockedReasons.join(' ')}`,
        integration: 'pi',
        piMainnet: blocked,
      });
      return;
    }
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
