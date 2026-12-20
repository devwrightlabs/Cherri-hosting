import { Router, Response } from 'express';
import { Readable } from 'stream';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { getRouteParam } from '../utils/routeParams';
import { TIER_DOMAIN_LIMITS } from '../utils/constants';
import { IntegrationUnavailableError } from '../utils/integrations';
import {
  getSiteExportInfo,
  fetchSiteArchive,
  getDbExport,
  ExportError,
} from '../services/exportService';
import { deleteProjectFully, DeletionError } from '../services/deletionService';
import { withLiveUrl } from '../utils/gateway';
import { presentOwnerDeployment } from '../services/safety/contentReviewPolicy';
import { allocateTenantIsolation } from '../services/isolation/tenantIsolation';
import { projectQuotaMiddleware } from '../middleware/projectQuota';
import { accessibleProjectsWhere, resolveProjectAccess } from '../services/projectAccess';
import { assertProjectRole } from '../middleware/requireProjectRole';
import { requireProjectRole } from '../middleware/requireProjectRole';
import { projectAnalyticsHandler } from './analytics';
import { membersRouter } from './members';
import { projectBackupsRouter } from './projectBackups';
import {
  getProjectUsageSnapshot,
  updateProjectSpendCap,
  createCreditTopUpIntent,
  UsageMeteringError,
  CreditTopUpError,
} from '../services/billing/usageMetering';
import { normalizePiEnv } from '../utils/piEnv';
import { toPublicProject } from '../utils/publicProject';
import {
  listDeploymentHistory,
  rollbackDeployment,
  DeploymentVersionError,
} from '../services/deploymentVersionService';

export const projectsRouter = Router();
projectsRouter.use(piAuthMiddleware);

projectsRouter.use('/:id/members', membersRouter);
projectsRouter.use('/:id/backups', projectBackupsRouter);
projectsRouter.get('/:id/analytics', requireProjectRole('VIEWER'), projectAnalyticsHandler);

const createProjectSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  customDomain: z.string().max(255).optional(),
  ipfsAddonEnabled: z.boolean().optional(),
});

/**
 * GET /api/projects — list all projects for the authenticated user.
 */
projectsRouter.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const projects = await prisma.project.findMany({
      where: accessibleProjectsWhere(req.user!.id),
      orderBy: { updatedAt: 'desc' },
      include: {
        activeDeployment: {
          select: {
            id: true,
            cid: true,
            gateway: true,
            entryPath: true,
            liveCheckStatus: true,
            status: true,
            contentReviewStatus: true,
            rejectionReason: true,
            createdAt: true,
            size: true,
            version: true,
          },
        },
        deployments: {
          orderBy: [{ isCurrent: 'desc' }, { createdAt: 'desc' }],
          take: 1,
          select: {
            id: true,
            projectId: true,
            cid: true,
            gateway: true,
            previewUrl: true,
            hostingTarget: true,
            versionNumber: true,
            isCurrent: true,
            ipfsPinned: true,
            ipfsAddonMessage: true,
            entryPath: true,
            liveCheckStatus: true,
            status: true,
            contentReviewStatus: true,
            rejectionReason: true,
            createdAt: true,
            size: true,
            version: true,
          },
        },
        _count: { select: { deployments: true } },
      },
    });
    // Live URLs are derived at read time (dedicated gateway when configured),
    // so legacy rows get the working link too. After a rollback the live
    // version is the active pointer, which may not be the newest row.
    res.json({
      projects: projects.map((p) => {
        const live = p.activeDeployment ?? p.deployments[0] ?? null;
        const { activeDeployment: _active, ...rest } = p;
        return toPublicProject({
          ...rest,
          deployments: live ? [presentOwnerDeployment(withLiveUrl(live))] : [],
        });
      }),
    });
  } catch (err) {
    logger.error('Failed to list projects', { error: err });
    res.status(500).json({ error: 'Failed to list projects' });
  }
});

/**
 * POST /api/projects — create a new project.
 */
projectsRouter.post('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const parsed = createProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
    return;
  }
  try {
    const project = await prisma.project.create({
      data: { ...parsed.data, userId: req.user!.id },
    });
    const keys = allocateTenantIsolation(project.id);
    const isolated = await prisma.project.update({
      where: { id: project.id },
      data: {
        d1Namespace: keys.d1Namespace,
        r2Prefix: keys.r2Prefix,
        workerIsolationKey: keys.workerIsolationKey,
      },
    });
    res.status(201).json({ project: toPublicProject(isolated) });
  } catch (err) {
    logger.error('Failed to create project', { error: err });
    res.status(500).json({ error: 'Failed to create project' });
  }
});

function sendMeteringError(res: Response, err: unknown, fallback: string): boolean {
  if (err instanceof UsageMeteringError || err instanceof CreditTopUpError) {
    res.status(err.status).json({ error: err.message });
    return true;
  }
  return false;
}

/**
 * GET /api/projects/:id/usage — current-period usage, allowance %, credits, cap.
 */
projectsRouter.get('/:id/usage', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const projectId = getRouteParam(req.params.id);
    const access = await assertProjectRole(req, res, projectId, 'VIEWER');
    if (!access) return;
    const usage = await getProjectUsageSnapshot(projectId, req.user!.id);
    res.json({ usage });
  } catch (err) {
    if (sendMeteringError(res, err, 'Failed to load usage')) return;
    logger.error('Failed to load project usage', { error: err });
    res.status(500).json({ error: 'Failed to load project usage' });
  }
});

/**
 * PUT /api/projects/:id/spend-cap — owner-only hard-cap thresholds and action.
 */
projectsRouter.put('/:id/spend-cap', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const schema = z.object({
    hardCapEnabled: z.boolean().optional(),
    maxBandwidthBytes: z.union([z.string(), z.number(), z.null()]).optional(),
    maxComputeRequests: z.union([z.string(), z.number(), z.null()]).optional(),
    maxStorageBytes: z.union([z.string(), z.number(), z.null()]).optional(),
    capReachedAction: z.enum(['THROTTLE', 'PAUSE']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid spend cap update.' });
    return;
  }
  try {
    const projectId = getRouteParam(req.params.id);
    const access = await assertProjectRole(req, res, projectId, 'ADMIN');
    if (!access) return;
    const usage = await updateProjectSpendCap(
      projectId,
      req.user!.id,
      parsed.data,
    );
    res.json({ usage });
  } catch (err) {
    if (sendMeteringError(res, err, 'Failed to update spend cap')) return;
    logger.error('Failed to update spend cap', { error: err });
    res.status(500).json({ error: 'Failed to update spend cap' });
  }
});

/**
 * POST /api/projects/:id/credits/top-up — create a catalog-priced top-up intent.
 * Client-supplied price or credit amounts are rejected; the catalog wins.
 */
projectsRouter.post('/:id/credits/top-up', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const schema = z.object({
    packKey: z.string().min(1),
    idempotencyKey: z.string().min(1).max(120).optional(),
    env: z.enum(['testnet', 'mainnet']).optional(),
    pricePi: z.unknown().optional(),
    creditsPi: z.unknown().optional(),
    creditsMicroPi: z.unknown().optional(),
    amount: z.unknown().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'A catalog packKey is required.' });
    return;
  }
  if (
    parsed.data.pricePi !== undefined ||
    parsed.data.creditsPi !== undefined ||
    parsed.data.creditsMicroPi !== undefined ||
    parsed.data.amount !== undefined
  ) {
    res.status(400).json({
      error: 'Do not send a price or credit amount. The catalog pack is the source of truth.',
    });
    return;
  }
  try {
    const projectId = getRouteParam(req.params.id);
    const access = await assertProjectRole(req, res, projectId, 'ADMIN');
    if (!access) return;
    const intent = await createCreditTopUpIntent({
      projectId,
      userId: req.user!.id,
      packKey: parsed.data.packKey,
      idempotencyKey: parsed.data.idempotencyKey,
      env: normalizePiEnv(parsed.data.env),
    });
    res.status(201).json({ intent });
  } catch (err) {
    if (sendMeteringError(res, err, 'Failed to create top-up')) return;
    logger.error('Failed to create credit top-up', { error: err });
    res.status(500).json({ error: 'Failed to create credit top-up' });
  }
});

/**
 * GET /api/projects/:id/deployments/history — ordered versions with live badge.
 */
projectsRouter.get(
  '/:id/deployments/history',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const projectId = getRouteParam(req.params.id);
      const access = await assertProjectRole(req, res, projectId, 'VIEWER');
      if (!access) return;
      const history = await listDeploymentHistory(
        projectId,
        req.user!.id,
      );
      res.json(history);
    } catch (err) {
      if (err instanceof DeploymentVersionError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to list deployment history', { error: err });
      res.status(500).json({ error: 'Failed to load deployment history.' });
    }
  },
);

/**
 * POST /api/projects/:id/deployments/:deploymentId/rollback
 * Instantly restore a prior published version. Pi Auth + owner check on server.
 */
projectsRouter.post(
  '/:id/deployments/:deploymentId/rollback',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const projectId = getRouteParam(req.params.id);
      const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
      if (!access) return;
      const result = await rollbackDeployment({
        projectId,
        deploymentId: getRouteParam(req.params.deploymentId),
        userId: req.user!.id,
      });
      res.json({
        activeDeployment: result.activeDeployment,
        rolledBackFromId: result.rolledBackFromId,
      });
    } catch (err) {
      if (err instanceof DeploymentVersionError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to roll back deployment', { error: err });
      res.status(500).json({ error: 'Failed to roll back this version.' });
    }
  },
);

/**
 * GET /api/projects/:id — get a single project with all deployments.
 */
projectsRouter.get('/:id', projectQuotaMiddleware, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const access = await resolveProjectAccess(getRouteParam(req.params.id), req.user!.id);
    if (!access) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const project = await prisma.project.findFirst({
      where: { id: access.projectId },
      include: {
        deployments: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            cid: true,
            gateway: true,
            previewUrl: true,
            hostingTarget: true,
            versionNumber: true,
            isCurrent: true,
            ipfsPinned: true,
            ipfsAddonMessage: true,
            cloudflareDeploymentId: true,
            entryPath: true,
            liveCheckStatus: true,
            liveCheckDetail: true,
            liveCheckAt: true,
            status: true,
            contentReviewStatus: true,
            rejectionReason: true,
            size: true,
            createdAt: true,
            version: true,
            sourceNote: true,
            durationMs: true,
            rolledBackFromId: true,
            rolledBackAt: true,
          },
        },
        // Operator-safe backup status only — NEVER expose Railway ids/domains.
        backendService: {
          select: {
            status: true,
            lastBackupAt: true,
            lastBackupStatus: true,
            lastBackupFailureReason: true,
          },
        },
      },
    });
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    // Live URLs derived at read time — see gateway.ts.
    res.json({
      project: {
        ...toPublicProject({
          ...project,
          deployments: project.deployments.map((d) => presentOwnerDeployment(withLiveUrl(d))),
        }),
        role: access.role,
        isOwner: access.isOwner,
      },
    });
  } catch (err) {
    logger.error('Failed to get project', { error: err });
    res.status(500).json({ error: 'Failed to get project' });
  }
});

/**
 * PATCH /api/projects/:id — update a project.
 *
 * When `customDomain` is being set (non-empty), enforces the per-tier domain
 * mapping limit before persisting.
 */
projectsRouter.patch('/:id', projectQuotaMiddleware, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const parsed = createProjectSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
    return;
  }

  try {
    const access = await assertProjectRole(
      req,
      res,
      getRouteParam(req.params.id),
      'ADMIN',
    );
    if (!access) return;

    const existing = await prisma.project.findFirst({
      where: { id: access.projectId },
    });
    if (!existing) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    // Domain-mapping limit check: only when setting a non-empty domain.
    if (parsed.data.customDomain && parsed.data.customDomain.trim() !== '') {
      const user = await prisma.user.findUnique({
        where: { id: access.ownerId },
        select: { tier: true },
      });
      const domainLimit = TIER_DOMAIN_LIMITS[user?.tier ?? 'FREE'] ?? 1;

      if (domainLimit !== -1) {
        const alreadyMapped = await prisma.project.count({
          where: {
            userId: access.ownerId,
            customDomain: { not: null },
            id: { not: getRouteParam(req.params.id) },
          },
        });
        if (alreadyMapped >= domainLimit) {
          res.status(403).json({
            error: `Your plan allows mapping ${domainLimit} domain${domainLimit !== 1 ? 's' : ''}. Upgrade to map more domains.`,
            kind: 'domain_limit',
          });
          return;
        }
      }
    }

    const project = await prisma.project.update({
      where: { id: getRouteParam(req.params.id) },
      data: parsed.data,
    });
    res.json({ project: toPublicProject(project) });
  } catch (err) {
    logger.error('Failed to update project', { error: err });
    res.status(500).json({ error: 'Failed to update project' });
  }
});

/**
 * GET /api/projects/:id/export/site — data portability for the site.
 *
 * Always returns the CID + public gateway links (the inherent no-lock-in
 * guarantee). When `?archive=1` it additionally streams a best-effort CAR archive
 * of the content from a public IPFS gateway; if the gateway can't produce one we
 * fall back to an honest JSON payload with the CID/links — never a fake file.
 */
projectsRouter.get(
  '/:id/export/site',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const access = await assertProjectRole(req, res, projectId, 'VIEWER');
      if (!access) return;
      const info = await getSiteExportInfo(projectId, access.ownerId);

      // Default (no archive): hand back the CID + links — this alone is the export.
      if (req.query.archive !== '1' && req.query.archive !== 'true') {
        res.json({ cid: info.cid, gatewayUrls: info.gatewayUrls });
        return;
      }

      const archive = await fetchSiteArchive(info.cid);
      if (!archive.ok) {
        // Honest fallback: no archive, but the user still has the CID + links.
        res.status(200).json({
          cid: info.cid,
          gatewayUrls: info.gatewayUrls,
          archive: null,
          archiveUnavailableReason: archive.reason,
        });
        return;
      }

      res.setHeader('Content-Type', archive.contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${archive.filename}"`,
      );
      Readable.fromWeb(archive.body).pipe(res);
    } catch (err) {
      if (err instanceof ExportError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      logger.error('Site export failed', { projectId, error: (err as Error).message });
      res.status(500).json({ error: 'Failed to export site' });
    }
  },
);

/**
 * GET /api/projects/:id/export/database — stream a pg_dump of the project's live
 * database DIRECTLY to the authenticated owner. Customer DB dumps NEVER touch
 * IPFS. Honest 503 when there is no live database to dump. URI is never logged.
 */
projectsRouter.get(
  '/:id/export/database',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const access = await assertProjectRole(req, res, projectId, 'ADMIN');
      if (!access) return;
      const dump = await getDbExport(projectId, access.ownerId);
      res.setHeader('Content-Type', dump.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${dump.filename}"`);
      res.send(dump.buffer);
    } catch (err) {
      if (err instanceof ExportError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      if (err instanceof IntegrationUnavailableError) {
        res.status(503).json({ error: err.message, integration: err.integration });
        return;
      }
      // Log the real error for diagnostics; never surface connection strings to
      // the client (the generic message is intentional).
      logger.error('Database export failed', { projectId, error: (err as Error).message ?? err });
      res.status(500).json({ error: 'Failed to export database' });
    }
  },
);

/**
 * DELETE /api/projects/:id — fully tear down and delete a project.
 *
 * Delegates to the deletion service, which unpins IPFS, tears down the backend
 * (gated), purges private backups/snapshots, and only then removes the rows. When
 * real resources can't be confirmed gone it returns 202 + DELETING with an honest
 * reason for retry — we NEVER report a fake removal.
 */
projectsRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const projectId = getRouteParam(req.params.id);
  try {
    const access = await assertProjectRole(req, res, projectId, 'ADMIN');
    if (!access) return;
    if (!access.isOwner || access.ownerId !== req.user!.id) {
      res.status(403).json({ error: 'Only the project owner can delete this app.' });
      return;
    }
    const result = await deleteProjectFully(projectId, access.ownerId);
    if (result.status === 'DELETED') {
      res.status(204).send();
      return;
    }
    // Teardown incomplete: the app is being deleted but real resources remain.
    res.status(202).json({
      status: 'DELETING',
      message:
        'Your app is being deleted. Some resources are still being torn down and ' +
        'will be retried automatically.',
      reason: result.reason,
    });
  } catch (err) {
    if (err instanceof DeletionError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    logger.error('Failed to delete project', { projectId, error: (err as Error).message });
    res.status(500).json({ error: 'Failed to delete project' });
  }
});
