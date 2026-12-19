/**
 * Owner-only custom HTTPS hostname routes, mounted at /api/projects.
 *
 *   GET    /api/projects/:id/custom-hostnames
 *   POST   /api/projects/:id/custom-hostnames
 *   POST   /api/projects/:id/custom-hostnames/:hostnameId/refresh
 *   DELETE /api/projects/:id/custom-hostnames/:hostnameId
 */

import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';
import {
  CustomHostnameError,
  detachCustomHostname,
  listCustomHostnames,
  provisionCustomHostname,
  refreshCustomHostnameStatus,
} from '../services/domains/customHostnameService';
import { assertProjectRole } from '../middleware/requireProjectRole';

export const customHostnamesRouter = Router();
customHostnamesRouter.use(piAuthMiddleware);

const createSchema = z.object({
  hostname: z.string().min(1).max(255),
});

function sendError(res: Response, err: unknown, fallback: string): void {
  if (err instanceof CustomHostnameError) {
    res.status(err.status).json({
      error: err.message,
      code: err.code,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }
  logger.error(fallback, { error: (err as Error).message ?? err });
  res.status(500).json({ error: fallback });
}

customHostnamesRouter.get(
  '/:id/custom-hostnames',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const projectId = getRouteParam(req.params.id);
      const access = await assertProjectRole(req, res, projectId, 'VIEWER');
      if (!access) return;
      const result = await listCustomHostnames(projectId, req.user!.id);
      res.json(result);
    } catch (err) {
      sendError(res, err, 'Failed to list custom hostnames');
    }
  },
);

customHostnamesRouter.post(
  '/:id/custom-hostnames',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a domain name, such as app.yourdomain.com.' });
      return;
    }
    try {
      const projectId = getRouteParam(req.params.id);
      const access = await assertProjectRole(req, res, projectId, 'ADMIN');
      if (!access) return;
      const hostname = await provisionCustomHostname(
        projectId,
        req.user!.id,
        parsed.data.hostname,
      );
      res.status(201).json({ hostname });
    } catch (err) {
      sendError(res, err, 'Failed to attach custom hostname');
    }
  },
);

customHostnamesRouter.post(
  '/:id/custom-hostnames/:hostnameId/refresh',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const projectId = getRouteParam(req.params.id);
      const access = await assertProjectRole(req, res, projectId, 'ADMIN');
      if (!access) return;
      const hostname = await refreshCustomHostnameStatus(
        projectId,
        req.user!.id,
        getRouteParam(req.params.hostnameId),
      );
      res.json({ hostname });
    } catch (err) {
      sendError(res, err, 'Failed to refresh custom hostname');
    }
  },
);

customHostnamesRouter.delete(
  '/:id/custom-hostnames/:hostnameId',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const projectId = getRouteParam(req.params.id);
      const access = await assertProjectRole(req, res, projectId, 'ADMIN');
      if (!access) return;
      await detachCustomHostname(
        projectId,
        req.user!.id,
        getRouteParam(req.params.hostnameId),
      );
      res.status(204).send();
    } catch (err) {
      sendError(res, err, 'Failed to remove custom hostname');
    }
  },
);
