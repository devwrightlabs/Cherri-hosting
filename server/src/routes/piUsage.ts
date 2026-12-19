/**
 * Organic usage ingest for hosted Pi apps.
 *
 * POST /api/pi-usage/:projectId          — Pi Browser visit beacon
 * POST /api/pi-usage/:projectId/auth     — verified Pi Auth sign-in
 *
 * Visits are recorded only when the User-Agent looks like Pi Browser.
 * Auth events are recorded only after App Studio confirms the access token.
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/prismaClient';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';
import {
  isPiBrowserUserAgent,
  recordOrganicEvent,
  verifyPiAccessToken,
} from '../services/pinet/organicUsage';

export const piUsageRouter = Router();

async function projectExists(projectId: string): Promise<boolean> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, lifecycleStatus: 'ACTIVE' },
    select: { id: true },
  });
  return Boolean(project);
}

piUsageRouter.post('/:projectId', async (req: Request, res: Response): Promise<void> => {
  const projectId = getRouteParam(req.params.projectId);
  try {
    if (!(await projectExists(projectId))) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    if (!isPiBrowserUserAgent(req.header('user-agent'))) {
      res.status(202).json({ recorded: false, reason: 'Visit ignored: not a Pi Browser user agent.' });
      return;
    }
    await recordOrganicEvent(projectId, 'VISIT', 'PI_BROWSER_BEACON');
    res.json({ recorded: true, kind: 'VISIT' });
  } catch (err) {
    logger.error('Failed to record Pi Browser visit', { projectId, error: err });
    res.status(500).json({ error: 'Failed to record visit' });
  }
});

piUsageRouter.post('/:projectId/auth', async (req: Request, res: Response): Promise<void> => {
  const projectId = getRouteParam(req.params.projectId);
  const parsed = z.object({ accessToken: z.string().min(8) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'accessToken is required' });
    return;
  }
  try {
    if (!(await projectExists(projectId))) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const verified = await verifyPiAccessToken(parsed.data.accessToken);
    if (!verified) {
      res.status(401).json({ error: 'Pi Auth could not be verified.', recorded: false });
      return;
    }
    await recordOrganicEvent(projectId, 'AUTH', 'APP_STUDIO_AUTH');
    res.json({ recorded: true, kind: 'AUTH' });
  } catch (err) {
    logger.error('Failed to record verified Pi Auth', { projectId, error: err });
    res.status(500).json({ error: 'Failed to record auth event' });
  }
});
