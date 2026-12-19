import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { assertProjectRole } from '../middleware/requireProjectRole';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';
import {
  checkDomainStatus,
  DomainStatusError,
  getDomainStatus,
} from '../services/dns/domainStatusChecker';

export const projectDomainsRouter = Router();
projectDomainsRouter.use(piAuthMiddleware);

const hostnameQuery = z.object({
  hostname: z.string().min(1).max(253).optional(),
});

function handleDomainError(err: unknown, res: Response, fallback: string): void {
  if (err instanceof DomainStatusError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  logger.error(fallback, { error: (err as Error).message });
  res.status(500).json({ error: fallback });
}

/**
 * GET /api/projects/:id/domains/status — last check (or required records if
 * the hostname has never been checked).
 */
projectDomainsRouter.get(
  '/:id/domains/status',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = hostnameQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid hostname' });
      return;
    }
    try {
      const access = await assertProjectRole(req, res, getRouteParam(req.params.id), 'VIEWER');
      if (!access) return;
      const status = await getDomainStatus(
        access.projectId,
        access.ownerId,
        parsed.data.hostname,
      );
      res.json(status);
    } catch (err) {
      handleDomainError(err, res, 'Failed to load domain status');
    }
  },
);

/**
 * POST /api/projects/:id/domains/check — live DoH + TLS check.
 */
projectDomainsRouter.post(
  '/:id/domains/check',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = hostnameQuery.safeParse({
      hostname: (req.body as { hostname?: unknown } | undefined)?.hostname,
    });
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid hostname' });
      return;
    }
    try {
      const access = await assertProjectRole(req, res, getRouteParam(req.params.id), 'ADMIN');
      if (!access) return;
      const status = await checkDomainStatus(
        access.projectId,
        access.ownerId,
        parsed.data.hostname,
      );
      res.json(status);
    } catch (err) {
      handleDomainError(err, res, 'Failed to check domain status');
    }
  },
);
