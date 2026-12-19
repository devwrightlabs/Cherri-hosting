/**
 * Custom HTTPS hostname routes, mounted at /api/projects.
 * VIEWER collaborators can read. ADMIN (including the owner) can mutate.
 *
 *   GET    /api/projects/:id/custom-hostnames
 *   POST   /api/projects/:id/custom-hostnames
 *   POST   /api/projects/:id/custom-hostnames/:hostnameId/refresh
 *   DELETE /api/projects/:id/custom-hostnames/:hostnameId
 */

import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware } from '../middleware/piAuth';
import { requireProjectRole, type ProjectAuthorizedRequest } from '../middleware/requireProjectRole';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';
import {
  CustomHostnameError,
  detachCustomHostname,
  listCustomHostnames,
  provisionCustomHostname,
  refreshCustomHostnameStatus,
} from '../services/domains/customHostnameService';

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
  requireProjectRole('VIEWER'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    try {
      const result = await listCustomHostnames(
        getRouteParam(req.params.id),
        req.projectAccess!.ownerId,
      );
      res.json(result);
    } catch (err) {
      sendError(res, err, 'Failed to list custom hostnames');
    }
  },
);

customHostnamesRouter.post(
  '/:id/custom-hostnames',
  requireProjectRole('ADMIN'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a domain name, such as app.yourdomain.com.' });
      return;
    }
    try {
      const hostname = await provisionCustomHostname(
        getRouteParam(req.params.id),
        req.projectAccess!.ownerId,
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
  requireProjectRole('ADMIN'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    try {
      const hostname = await refreshCustomHostnameStatus(
        getRouteParam(req.params.id),
        req.projectAccess!.ownerId,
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
  requireProjectRole('ADMIN'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    try {
      await detachCustomHostname(
        getRouteParam(req.params.id),
        req.projectAccess!.ownerId,
        getRouteParam(req.params.hostnameId),
      );
      res.status(204).send();
    } catch (err) {
      sendError(res, err, 'Failed to remove custom hostname');
    }
  },
);
