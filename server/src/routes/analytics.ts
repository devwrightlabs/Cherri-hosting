/**
 * Analytics routes.
 *
 * GET  /api/analytics/overview?range=24h|7d|30d
 * GET  /api/projects/:id/analytics?range=...   (also mounted from projects)
 * POST /api/analytics/collect                  (token-protected ingest)
 * GET  /api/analytics/pixel.gif                (public 1x1 beacon, rate-limited)
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { requireProjectRole, type ProjectAuthorizedRequest } from '../middleware/requireProjectRole';
import {
  getOverviewAnalytics,
  getProjectAnalytics,
  parseAnalyticsRange,
  recordTrafficEvent,
} from '../services/analyticsService';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { getRouteParam } from '../utils/routeParams';
import { requireAnalyticsIngestAuth } from '../middleware/analyticsIngest';

export const analyticsRouter = Router();

const PIXEL_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  'base64',
);

analyticsRouter.get(
  '/overview',
  piAuthMiddleware,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const range = parseAnalyticsRange(req.query.range);
    if (!range) {
      res.status(400).json({ error: 'range must be 24h, 7d, or 30d' });
      return;
    }
    try {
      const analytics = await getOverviewAnalytics(req.user!.id, range);
      res.json({ analytics });
    } catch (err) {
      logger.error('Failed to load analytics overview', { error: err });
      res.status(500).json({ error: 'Failed to load analytics' });
    }
  },
);

const collectSchema = z.object({
  projectId: z.string().min(1),
  deploymentId: z.string().optional(),
  statusCode: z.number().int().min(100).max(599).default(200),
  bytesTransferred: z.number().int().min(0).max(50_000_000).default(0),
  latencyMs: z.number().int().min(0).max(120_000).default(0),
  path: z.string().max(500).optional(),
});

analyticsRouter.post('/collect', requireAnalyticsIngestAuth, async (req: Request, res: Response): Promise<void> => {
  const parsed = collectSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid analytics event' });
    return;
  }
  try {
    await recordTrafficEvent(parsed.data);
    res.status(204).send();
  } catch (err) {
    logger.error('Failed to record analytics event', { error: err });
    res.status(500).json({ error: 'Failed to record event' });
  }
});

analyticsRouter.get('/pixel.gif', async (req: Request, res: Response): Promise<void> => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  const started = Date.now();
  if (projectId) {
    const project = await prisma.project.findFirst({
      where: { id: projectId, lifecycleStatus: 'ACTIVE' },
      select: {
        id: true,
        deployments: {
          where: { status: 'ACTIVE' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true },
        },
      },
    }).catch(() => null);
    if (project) {
      await recordTrafficEvent({
        projectId: project.id,
        deploymentId: project.deployments[0]?.id ?? null,
        statusCode: 200,
        bytesTransferred: PIXEL_GIF.length,
        latencyMs: Date.now() - started,
        path: '/pixel.gif',
      }).catch(() => undefined);
    }
  }
  res.setHeader('Content-Type', 'image/gif');
  res.setHeader('Cache-Control', 'no-store');
  res.send(PIXEL_GIF);
});

/** Nested handler used by GET /api/projects/:id/analytics */
export async function projectAnalyticsHandler(
  req: ProjectAuthorizedRequest,
  res: Response,
): Promise<void> {
  const range = parseAnalyticsRange(req.query.range);
  if (!range) {
    res.status(400).json({ error: 'range must be 24h, 7d, or 30d' });
    return;
  }
  const projectId = getRouteParam(req.params.id);
  try {
    const analytics = await getProjectAnalytics(
      projectId,
      req.projectAccess!.ownerId,
      range,
    );
    res.json({ analytics });
  } catch (err) {
    logger.error('Failed to load project analytics', { error: err, projectId });
    res.status(500).json({ error: 'Failed to load analytics' });
  }
}

export { requireProjectRole };
