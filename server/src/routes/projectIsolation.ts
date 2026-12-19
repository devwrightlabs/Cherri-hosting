import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { projectQuotaMiddleware } from '../middleware/projectQuota';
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
import { assertProjectRole } from '../middleware/requireProjectRole';

export const projectIsolationRouter = Router();
projectIsolationRouter.use(piAuthMiddleware);

async function loadAccessibleProject(projectId: string) {
  return prisma.project.findFirst({
    where: { id: projectId },
    select: { id: true, name: true },
  });
}

/**
 * GET /api/projects/:id/isolation — tenant keys + live quota usage.
 */
projectIsolationRouter.get(
  '/:id/isolation',
  projectQuotaMiddleware,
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
  projectQuotaMiddleware,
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
  projectQuotaMiddleware,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
      if (!access) return;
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

      const stage = parsed.data.stageId
        ? getStage(parsed.data.stageId)
        : findLatestStageForProject(projectId, req.user!.id);

      if (!stage || stage.projectId !== projectId || stage.userId !== req.user!.id) {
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
