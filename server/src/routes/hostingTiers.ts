import { Router, Request, Response } from 'express';
import { listHostingTiers } from '../config/hostingTiers';

export const hostingTiersRouter = Router();

/** GET /api/hosting/tiers — public capability catalog for Free vs Paid Full-Stack. */
hostingTiersRouter.get('/tiers', (_req: Request, res: Response) => {
  res.json({ tiers: listHostingTiers() });
});
