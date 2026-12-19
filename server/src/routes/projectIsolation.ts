import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware } from '../middleware/piAuth';
import { projectQuotaMiddleware } from '../middleware/projectQuota';
import { requireProjectRole, type ProjectAuthorizedRequest } from '../middleware/requireProjectRole';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { getRouteParam } from '../utils/routeParams';
import { getQuotaStatus } from '../services/isolation/projectQuota';
import {
  ensureProjectIsolation,
  listScanReports,
  scanAndPersist,
} from '../services/security/scanReports';
import { getStage, findLatestStageForProject } from '../services/stagingStore';

export const projectIsolationRouter = Router();
projectIsolationRouter.use(piAuthMiddleware);

async function loadAccessibleProject(projectId: string) {
  return prisma.project.findFirst({
    where: { id: projectId, lifecycleStatus: { not: 'DELETED' } },
    select: { id: true, name: true, userId: true },
  });
}

/**
 * GET /api/projects/:id/isolation — tenant keys + live quota usage.
 */
projectIsolationRouter.get(
  '/:id/isolation',
  requireProjectRole('VIEWER'),
  projectQuotaMiddleware,
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const project = await loadAccessibleProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const keys = await ensureProjectIsolation(projectId);
      const quota = getQuotaStatus(projectId, req.user!.tier);
      res.json({
        isolation: {
          isolated: true,
          d1Namespace: keys.d1Namespace,
          r2Prefix: keys.r2Prefix,
          workerIsolationKey: keys.workerIsolationKey,
        },
        quota,
      });
    } catch (err) {
      logger.error('Failed to load project isolation', { projectId, error: err });
      res.status(500).json({ error: 'Failed to load isolation status' });
    }
  },
);

/**
 * GET /api/projects/:id/security/scans — scan history, newest first.
 */
projectIsolationRouter.get(
  '/:id/security/scans',
  requireProjectRole('VIEWER'),
  projectQuotaMiddleware,
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const project = await loadAccessibleProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const scans = await listScanReports(projectId);
      res.json({ scans });
    } catch (err) {
      logger.error('Failed to list scan reports', { projectId, error: err });
      res.status(500).json({ error: 'Failed to list security scans' });
    }
  },
);

const scanBodySchema = z.object({
  stageId: z.string().min(1).optional(),
});

/**
 * POST /api/projects/:id/security/scan — re-scan the current staged bundle.
 */
projectIsolationRouter.post(
  '/:id/security/scan',
  requireProjectRole('ADMIN'),
  projectQuotaMiddleware,
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const project = await loadAccessibleProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const parsed = scanBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid request body' });
        return;
      }

      const ownerId = req.projectAccess!.ownerId;
      const stage = parsed.data.stageId
        ? getStage(parsed.data.stageId)
        : findLatestStageForProject(projectId, ownerId);

      if (!stage || stage.projectId !== projectId || stage.userId !== ownerId) {
        res.status(409).json({
          error: 'Upload a site bundle first so it can be scanned. Staged files expire after a short preview window.',
          kind: 'no_staged_bundle',
        });
        return;
      }

      const { report } = await scanAndPersist({
        projectId,
        files: stage.files,
        trigger: 'MANUAL',
      });
      res.json({ scan: report });
    } catch (err) {
      logger.error('Failed to run security scan', { projectId, error: err });
      res.status(500).json({ error: 'Failed to run security scan' });
    }
  },
);
