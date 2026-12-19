import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { assertProjectRole } from '../middleware/requireProjectRole';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';
import {
  deleteProjectEnvVar,
  EnvEncryptionConfigError,
  listProjectEnvVars,
  ProjectEnvError,
  revealProjectEnvVar,
  upsertProjectEnvVar,
} from '../services/projectEnvService';

export const projectEnvRouter = Router();
projectEnvRouter.use(piAuthMiddleware);

const upsertSchema = z.object({
  key: z.string(),
  value: z.string(),
  isSecret: z.boolean().optional(),
  scope: z.enum(['production', 'preview', 'all']).optional(),
});

function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

function handleEnvError(err: unknown, res: Response, fallback: string): void {
  if (err instanceof ProjectEnvError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof EnvEncryptionConfigError) {
    res.status(503).json({ error: err.message });
    return;
  }
  logger.error(fallback, { error: (err as Error).message });
  res.status(500).json({ error: fallback });
}

/**
 * GET /api/projects/:id/env — list variables. Secret values are masked.
 */
projectEnvRouter.get('/:id/env', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  noStore(res);
  try {
    const access = await assertProjectRole(req, res, getRouteParam(req.params.id), 'ADMIN');
    if (!access) return;
    const vars = await listProjectEnvVars(access.projectId, access.ownerId);
    res.json({ vars });
  } catch (err) {
    handleEnvError(err, res, 'Failed to list environment variables');
  }
});

/**
 * POST /api/projects/:id/env — create or update a variable.
 */
projectEnvRouter.post('/:id/env', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  noStore(res);
  const parsed = upsertSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
    return;
  }
  try {
    const access = await assertProjectRole(req, res, getRouteParam(req.params.id), 'ADMIN');
    if (!access) return;
    const variable = await upsertProjectEnvVar(
      access.projectId,
      access.ownerId,
      parsed.data,
    );
    res.status(200).json({ variable });
  } catch (err) {
    handleEnvError(err, res, 'Failed to save environment variable');
  }
});

/**
 * POST /api/projects/:id/env/:varId/reveal — return one secret to the owner.
 * Audited. Never cached.
 */
projectEnvRouter.post(
  '/:id/env/:varId/reveal',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    noStore(res);
    try {
      const access = await assertProjectRole(req, res, getRouteParam(req.params.id), 'ADMIN');
      if (!access) return;
      const revealed = await revealProjectEnvVar(
        access.projectId,
        access.ownerId,
        getRouteParam(req.params.varId),
      );
      res.json({ variable: revealed });
    } catch (err) {
      handleEnvError(err, res, 'Failed to reveal environment variable');
    }
  },
);

/**
 * DELETE /api/projects/:id/env/:varId
 */
projectEnvRouter.delete(
  '/:id/env/:varId',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    noStore(res);
    try {
      const access = await assertProjectRole(req, res, getRouteParam(req.params.id), 'ADMIN');
      if (!access) return;
      await deleteProjectEnvVar(
        access.projectId,
        access.ownerId,
        getRouteParam(req.params.varId),
      );
      res.status(204).send();
    } catch (err) {
      handleEnvError(err, res, 'Failed to delete environment variable');
    }
  },
);
