/**
 * Public (proxy-key authenticated) managed Pi payment endpoints.
 *
 * POST /api/proxy/pi/:projectId/payments/approve
 * POST /api/proxy/pi/:projectId/payments/complete
 *
 * These routes are called by hosted Pi apps, not by the Cherri dashboard
 * session. Auth is the per-project proxy key. The Pi API key stays on the server.
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';
import {
  approveProjectPayment,
  completeProjectPayment,
  PaymentProxyError,
} from '../services/piProxy/paymentProxy';
import { createLivePaymentProxyDeps } from '../services/piProxy/liveDeps';
import { recordOrganicEvent } from '../services/pinet/organicUsage';

export const piPaymentProxyRouter = Router();

function readProxyKey(req: Request): string {
  const header = req.header('x-cherri-proxy-key') ?? req.header('x-pi-proxy-key') ?? '';
  if (header.trim()) return header.trim();
  const auth = req.header('authorization') ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const bodyKey = (req.body as { proxyKey?: unknown } | undefined)?.proxyKey;
  return typeof bodyKey === 'string' ? bodyKey.trim() : '';
}

piPaymentProxyRouter.post(
  '/:projectId/payments/approve',
  async (req: Request, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.projectId);
    const parsed = z.object({ paymentId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'paymentId is required' });
      return;
    }
    try {
      const result = await approveProjectPayment(createLivePaymentProxyDeps(), {
        projectId,
        proxyKey: readProxyKey(req),
        paymentId: parsed.data.paymentId,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof PaymentProxyError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Pi payment proxy approve failed', { projectId, error: err });
      res.status(502).json({ error: 'Pi Platform approve request failed.' });
    }
  },
);

piPaymentProxyRouter.post(
  '/:projectId/payments/complete',
  async (req: Request, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.projectId);
    const parsed = z
      .object({ paymentId: z.string().min(1), txid: z.string().min(1) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'paymentId and txid are required' });
      return;
    }
    try {
      const result = await completeProjectPayment(createLivePaymentProxyDeps(), {
        projectId,
        proxyKey: readProxyKey(req),
        paymentId: parsed.data.paymentId,
        txid: parsed.data.txid,
      });
      if (!result.idempotent) {
        await recordOrganicEvent(projectId, 'TRANSACTION', 'PAYMENT_PROXY').catch((recordErr) => {
          logger.warn('Failed to record organic transaction event', { projectId, error: recordErr });
        });
      }
      res.json(result);
    } catch (err) {
      if (err instanceof PaymentProxyError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Pi payment proxy complete failed', { projectId, error: err });
      res.status(502).json({ error: 'Pi Platform complete request failed.' });
    }
  },
);
