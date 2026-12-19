/**
 * Per-project Pi Portal routes (authenticated owner).
 *
 * PUT/GET /api/projects/:id/pi-validation-key
 * GET     /api/projects/:id/pinet-manifest
 */

import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';
import { parseValidationKey } from '../services/piValidationKey';
import {
  hostedManifestUrl,
  hostedSiteUrl,
  hostedValidationKeyUrl,
  publicBaseUrl,
  DEVELOP_PI_URL,
} from '../services/hostedUrls';
import { buildPinetManifest } from '../services/pinetManifest';
import { liveUrlForCid } from '../utils/gateway';
import { assertProjectRole } from '../middleware/requireProjectRole';

export const piPortalRouter = Router();
piPortalRouter.use(piAuthMiddleware);

const putKeySchema = z.object({
  key: z.string().optional(),
  validationKey: z.string().optional(),
});

function requestBase(req: AuthenticatedRequest): string {
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? req.protocol;
  return publicBaseUrl(req.get('host') ?? undefined, proto);
}

async function loadAccessibleProject(projectId: string) {
  return prisma.project.findFirst({
    where: { id: projectId, lifecycleStatus: { not: 'DELETED' } },
    include: {
      deployments: {
        where: { status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });
}

piPortalRouter.put(
  '/:id/pi-validation-key',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsedBody = putKeySchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }
    const parsedKey = parseValidationKey(parsedBody.data.key ?? parsedBody.data.validationKey);
    if (!parsedKey.ok) {
      res.status(400).json({ error: parsedKey.error });
      return;
    }

    const projectId = getRouteParam(req.params.id);
    try {
      const access = await assertProjectRole(req, res, projectId, 'ADMIN');
      if (!access) return;
      const existing = await loadAccessibleProject(projectId);
      if (!existing) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const project = await prisma.project.update({
        where: { id: existing.id },
        data: {
          piValidationKey: parsedKey.key,
          piValidationKeyUpdatedAt: new Date(),
        },
      });
      const base = requestBase(req);
      res.json({
        key: project.piValidationKey,
        set: true,
        updatedAt: project.piValidationKeyUpdatedAt,
        hostedUrl: hostedSiteUrl(project.id, base),
        validationKeyUrl: hostedValidationKeyUrl(project.id, base),
        developPiUrl: DEVELOP_PI_URL,
      });
    } catch (err) {
      logger.error('Failed to store Pi validation key', { error: err, projectId });
      res.status(500).json({ error: 'Failed to store validation key' });
    }
  },
);

piPortalRouter.get(
  '/:id/pi-validation-key',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const access = await assertProjectRole(req, res, projectId, 'ADMIN');
      if (!access) return;
      const project = await loadAccessibleProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const base = requestBase(req);
      res.json({
        key: project.piValidationKey,
        set: Boolean(project.piValidationKey),
        updatedAt: project.piValidationKeyUpdatedAt,
        hostedUrl: hostedSiteUrl(project.id, base),
        validationKeyUrl: hostedValidationKeyUrl(project.id, base),
        developPiUrl: DEVELOP_PI_URL,
      });
    } catch (err) {
      logger.error('Failed to read Pi validation key', { error: err, projectId });
      res.status(500).json({ error: 'Failed to read validation key' });
    }
  },
);

piPortalRouter.get(
  '/:id/pinet-manifest',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const access = await assertProjectRole(req, res, projectId, 'VIEWER');
      if (!access) return;
      const project = await loadAccessibleProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const base = requestBase(req);
      const active = project.deployments[0];
      const liveUrl = active?.cid ? liveUrlForCid(active.cid, active.entryPath) : hostedSiteUrl(project.id, base);
      const manifest = buildPinetManifest({
        id: project.id,
        title: project.name,
        description: project.description,
        iconUrl: null,
        previewUrl: hostedSiteUrl(project.id, base),
        liveUrl,
        hostedUrl: hostedSiteUrl(project.id, base),
        validationKeyUrl: hostedValidationKeyUrl(project.id, base),
        validationKeySet: Boolean(project.piValidationKey),
      });
      res.json({
        manifest,
        wellKnownUrl: hostedManifestUrl(project.id, base),
      });
    } catch (err) {
      logger.error('Failed to build PiNet manifest', { error: err, projectId });
      res.status(500).json({ error: 'Failed to build PiNet manifest' });
    }
  },
);
