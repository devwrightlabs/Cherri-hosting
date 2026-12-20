import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { FREE_STORAGE_LIMIT_BYTES } from '../utils/constants';
import { normalizePiEnv } from '../utils/piEnv';
import { approveServerPayment, completeServerPayment } from '../services/paymentFlow';

export const subscriptionsRouter = Router();
subscriptionsRouter.use(piAuthMiddleware);

/**
 * GET /api/subscriptions/current
 */
subscriptionsRouter.get('/current', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const subscription = await prisma.subscription.findFirst({
      where: { userId: req.user!.id, status: 'active', periodEnd: { gte: new Date() } },
      orderBy: { periodEnd: 'desc' },
    });
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { tier: true, storageUsed: true, storageLimit: true },
    });
    res.json({ subscription, user });
  } catch (err) {
    logger.error('Failed to get subscription', { error: err });
    res.status(500).json({ error: 'Failed to get subscription' });
  }
});

/**
 * POST /api/subscriptions/payments/approve
 * Approve a Pi payment. Idempotent when Pi already reports developer_approved.
 * The granted plan is decided later, at completion, from the Platform amount.
 */
subscriptionsRouter.post(
  '/payments/approve',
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
      const result = await approveServerPayment({
        paymentId: parsed.data.paymentId,
        env: normalizePiEnv(parsed.data.env),
        caller: { id: req.user!.id, piUserId: req.user!.piUserId },
      });
      res.status(result.httpStatus).json(result.body);
    } catch (err) {
      logger.error('Failed to approve payment', { error: err });
      res.status(500).json({ error: 'Failed to approve payment' });
    }
  },
);

/**
 * POST /api/subscriptions/payments/complete
 * Complete a Pi payment and grant the tier. Idempotent for the same txid.
 * `amount` is advisory — a value that disagrees with the Platform payment is
 * rejected, and the txid must be the one Pi reports.
 */
subscriptionsRouter.post(
  '/payments/complete',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const schema = z.object({
      paymentId: z.string().min(1),
      txid: z.string().min(1),
      amount: z.number().positive().optional(),
      env: z.enum(['testnet', 'mainnet']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'paymentId and txid are required' });
      return;
    }
    try {
      const result = await completeServerPayment({
        paymentId: parsed.data.paymentId,
        txid: parsed.data.txid,
        clientAmount: parsed.data.amount,
        env: normalizePiEnv(parsed.data.env),
        caller: { id: req.user!.id, piUserId: req.user!.piUserId },
      });
      res.status(result.httpStatus).json(result.body);
    } catch (err) {
      logger.error('Failed to complete payment', { error: err });
      res.status(500).json({ error: 'Failed to complete payment' });
    }
  },
);

/**
 * POST /api/subscriptions/cancel
 * Local entitlement cancel. Does not move Pi; a chain refund is a separate
 * verified refund flow.
 */
subscriptionsRouter.post('/cancel', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await prisma.subscription.updateMany({
      where: { userId: req.user!.id, status: 'active' },
      data: { status: 'cancelled' },
    });
    await prisma.user.update({
      where: { id: req.user!.id },
      data: { tier: 'FREE', storageLimit: BigInt(FREE_STORAGE_LIMIT_BYTES) },
    });
    res.json({ success: true });
  } catch (err) {
    logger.error('Failed to cancel subscription', { error: err });
    res.status(500).json({ error: 'Failed to cancel subscription' });
  }
});
