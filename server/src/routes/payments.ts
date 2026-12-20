import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { requireOperator } from '../middleware/requireOperator';
import { logger } from '../utils/logger';
import { normalizePiEnv } from '../utils/piEnv';
import {
  cancelServerPayment,
  confirmRefund,
  recoverIncompletePayment,
  requestRefund,
} from '../services/paymentFlow';

export const paymentsRouter = Router();

paymentsRouter.use(piAuthMiddleware);

const idBody = z.object({
  paymentId: z.string().min(1),
  env: z.enum(['testnet', 'mainnet']).optional(),
});

function callerOf(req: AuthenticatedRequest): { id: string; piUserId: string } {
  return { id: req.user!.id, piUserId: req.user!.piUserId };
}

/**
 * POST /api/payments/verify
 * Recover an incomplete Pi payment found by the SDK during authenticate().
 * Idempotent: a payment Pi already completed is reconciled locally once.
 */
paymentsRouter.post('/verify', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const parsed = idBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'paymentId is required' });
    return;
  }
  try {
    const result = await recoverIncompletePayment({
      paymentId: parsed.data.paymentId,
      env: normalizePiEnv(parsed.data.env),
      caller: callerOf(req),
    });
    res.status(result.httpStatus).json(result.body);
  } catch (err) {
    logger.error('Failed to verify payment', { paymentId: parsed.data.paymentId, error: err });
    res.status(500).json({ error: 'Failed to verify payment' });
  }
});

/**
 * POST /api/payments/cancel
 * Cancel a payment that has not reached the blockchain. Idempotent.
 * A payment that already has a txid is marked REFUND_REQUIRED instead.
 */
paymentsRouter.post('/cancel', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const parsed = idBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'paymentId is required' });
    return;
  }
  try {
    const result = await cancelServerPayment({
      paymentId: parsed.data.paymentId,
      env: normalizePiEnv(parsed.data.env),
      caller: callerOf(req),
    });
    res.status(result.httpStatus).json(result.body);
  } catch (err) {
    logger.error('Failed to cancel payment', { paymentId: parsed.data.paymentId, error: err });
    res.status(500).json({ error: 'Failed to cancel payment' });
  }
});

/**
 * POST /api/payments/refunds/request
 * Mark a verified completed payment as needing a refund. Sends no Pi.
 */
paymentsRouter.post('/refunds/request', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const parsed = idBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'paymentId is required' });
    return;
  }
  try {
    const result = await requestRefund({
      paymentId: parsed.data.paymentId,
      env: normalizePiEnv(parsed.data.env),
      caller: callerOf(req),
    });
    res.status(result.httpStatus).json(result.body);
  } catch (err) {
    logger.error('Failed to request refund', { paymentId: parsed.data.paymentId, error: err });
    res.status(500).json({ error: 'Failed to request refund' });
  }
});

/**
 * POST /api/payments/refunds/confirm
 * Operator-only. Verifies an already-submitted app-to-user refund against the
 * Pi API and revokes the local entitlement. Does not broadcast a transaction.
 */
paymentsRouter.post(
  '/refunds/confirm',
  requireOperator,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const schema = z.object({
      originalPaymentId: z.string().min(1),
      refundPaymentId: z.string().min(1),
      env: z.enum(['testnet', 'mainnet']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'originalPaymentId and refundPaymentId are required' });
      return;
    }
    try {
      const result = await confirmRefund({
        originalPaymentId: parsed.data.originalPaymentId,
        refundPaymentId: parsed.data.refundPaymentId,
        env: normalizePiEnv(parsed.data.env),
      });
      res.status(result.httpStatus).json(result.body);
    } catch (err) {
      logger.error('Failed to confirm refund', { error: err });
      res.status(500).json({ error: 'Failed to confirm refund' });
    }
  },
);
